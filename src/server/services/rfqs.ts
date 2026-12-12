import { z } from "zod";
import { Prisma, type RfqStatus } from "@/generated/prisma/client";
import { tenantDb } from "../db/tenant";
import { requireRole } from "../auth/permissions";
import type { AuthContext } from "../auth/sessions";
import { UserFacingError } from "./errors";
import { dateField, decimalField, optionalText } from "./validation";
import { withNextNumber } from "./numbering";
import { FIRST_PO_NUMBER, poNumberLabel } from "./purchasing";
import { assertUsableRevision, partLabel } from "./parts";
import { allocInclude, buyQuantity, orderedOf } from "./requirements";
import { jobNumberLabel } from "./jobs";
import { roundQty } from "./inventory-math";
import { formatQty } from "@/lib/quantity";
import { getDraftLine, quoteNumberLabel, updateOutsideService } from "./quotes";
import { updateQuoteMaterial } from "./quote-materials";

/**
 * Requests for quote (owner 2026-12-11, piece E; one supplier each since 2026-12-12). An RFQ (RFQ-1001) asks **one
 * supplier** for prices on its lines (parts in their buy unit, typed-in items, and jobs' requirements, one line per part
 * like a PO). Asking several suppliers makes an RFQ for each, linked as one **request** (same lines), compared side by
 * side. The supplier's price and lead time are typed on each line as they reply. **Accept** one RFQ: its priced lines
 * become a draft purchase order (with the jobs' portions), it is marked Accepted and the request's other open RFQs Not
 * chosen (for win/loss reporting). Lines asked while estimating never become PO lines; accepting puts their prices on the
 * quote. Admin and Office.
 */

type Ctx = Pick<AuthContext, "companyId" | "userId" | "role"> & { userName?: string };
type Tx = Parameters<Parameters<ReturnType<typeof tenantDb>["$transaction"]>[0]>[0];
const CAN_USE = ["ADMIN", "OFFICE"] as const;
const WORKABLE = ["OPEN", "IN_PROGRESS", "COMPLETE"] as const;
const OPEN: RfqStatus[] = ["DRAFT", "SENT"];
const FIRST_RFQ_NUMBER = 1001;
const ZERO = new Prisma.Decimal(0);

export const rfqNumberLabel = (n: number) => `RFQ-${n}`;
export const RFQ_STATUS_LABELS: Record<RfqStatus, string> = {
  DRAFT: "Draft", SENT: "Sent", ACCEPTED: "Accepted", NOT_CHOSEN: "Not chosen", CLOSED: "Closed", CANCELLED: "Cancelled",
};

const blank = (v: unknown) => (typeof v === "string" && v.trim() ? v : undefined);
const optionalDate = (label: string) => z.string().optional().transform(blank).pipe(dateField(label).optional());
const positive = (label: string, places: number) =>
  decimalField(label, { places, max: 99_999_999 }).refine((v) => Number(v) > 0, { error: "Must be more than 0." });
const money = (v: Prisma.Decimal) => v.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

// ---------- the RFQ ----------

export const rfqSchema = z.object({
  supplierId: z.string({ error: "Choose the supplier to ask." }).trim().min(1, { error: "Choose the supplier to ask." }),
  respondBy: optionalDate("respond-by date"),
  notes: optionalText(2000),
});

async function nextRfqNumber(ctx: Ctx) {
  return (await tenantDb(ctx.companyId).rfq.findFirst({ orderBy: { number: "desc" }, select: { number: true } }))?.number;
}

/** A new RFQ to one supplier, starting a request of its own. */
export async function createRfq(ctx: Ctx, input: z.input<typeof rfqSchema>) {
  requireRole(ctx, ...CAN_USE);
  const data = rfqSchema.parse(input);
  await activeSupplier(ctx, data.supplierId);
  const db = tenantDb(ctx.companyId);
  return withNextNumber(() => nextRfqNumber(ctx), FIRST_RFQ_NUMBER, (number) =>
    db.$transaction(async (tx) => {
      const request = await tx.rfqRequest.create({ data: { companyId: ctx.companyId } });
      return tx.rfq.create({
        data: {
          companyId: ctx.companyId, number, requestId: request.id, supplierId: data.supplierId, respondBy: data.respondBy, notes: data.notes,
          createdByName: ctx.userName,
        },
      });
    }),
  );
}

async function activeSupplier(ctx: Ctx, supplierId: string) {
  const s = await tenantDb(ctx.companyId).supplier.findFirst({ where: { id: supplierId } });
  if (!s) throw new UserFacingError("Supplier not found.");
  if (!s.active) throw new UserFacingError("That supplier is archived.");
  return s;
}

async function findRfq(ctx: Ctx, id: string, allowed?: RfqStatus[]) {
  requireRole(ctx, ...CAN_USE);
  const rfq = await tenantDb(ctx.companyId).rfq.findFirst({ where: { id } });
  if (!rfq) throw new UserFacingError("RFQ not found.");
  if (allowed && !allowed.includes(rfq.status)) {
    throw new UserFacingError(
      allowed.length === 1 && allowed[0] === "DRAFT" && rfq.status === "SENT"
        ? "Only a draft RFQ can be changed. Use “Back to draft” first."
        : `This RFQ is ${RFQ_STATUS_LABELS[rfq.status].toLowerCase()}.`,
    );
  }
  return rfq;
}

/** A supplier that already has a live (not cancelled) RFQ in the request. */
async function alreadyAsked(ctx: Ctx, requestId: string, supplierId: string, except?: string) {
  const other = await tenantDb(ctx.companyId).rfq.findFirst({
    where: { requestId, supplierId, status: { not: "CANCELLED" }, ...(except ? { id: { not: except } } : {}) },
    include: { supplier: { select: { name: true } } },
  });
  if (other) throw new UserFacingError(`${other.supplier?.name ?? "That supplier"} is already asked on ${rfqNumberLabel(other.number)} in this request.`);
}

export const rfqDetailsSchema = z.object({
  respondBy: optionalDate("respond-by date"),
  notes: optionalText(2000),
  /** Draft only; left out or blank = unchanged. */
  supplierId: z.string().optional().transform(blank),
});

export async function updateRfq(ctx: Ctx, id: string, input: z.input<typeof rfqDetailsSchema>) {
  const data = rfqDetailsSchema.parse(input);
  const rfq = await findRfq(ctx, id, OPEN);
  if (data.supplierId !== undefined && data.supplierId !== rfq.supplierId) {
    if (rfq.status !== "DRAFT") throw new UserFacingError("The supplier can only be changed on a draft RFQ.");
    await activeSupplier(ctx, data.supplierId);
    await alreadyAsked(ctx, rfq.requestId, data.supplierId, rfq.id);
  }
  await tenantDb(ctx.companyId).rfq.update({ where: { id }, data });
}

/**
 * Draft → SENT (needs a supplier and a line); SENT → DRAFT; SENT → CLOSED by hand (e.g. prices asked only for a quote);
 * CLOSED, NOT_CHOSEN or ACCEPTED (with nothing on a live PO) → SENT again ("Reopen"); DRAFT or SENT → CANCELLED.
 */
export async function setRfqStatus(ctx: Ctx, id: string, to: "SENT" | "DRAFT" | "CANCELLED" | "CLOSED") {
  const rfq = await findRfq(ctx, id);
  const db = tenantDb(ctx.companyId);
  if (to === "SENT" && rfq.status !== "DRAFT") {
    if (!["CLOSED", "NOT_CHOSEN", "ACCEPTED"].includes(rfq.status)) throw new UserFacingError(`This RFQ is ${RFQ_STATUS_LABELS[rfq.status].toLowerCase()}.`);
    if (rfq.status === "ACCEPTED") {
      const onPo = await db.rfqLine.findFirst({
        where: { rfqId: id, poLine: { purchaseOrder: { status: { not: "CANCELLED" } } } },
        include: { poLine: { select: { purchaseOrder: { select: { number: true } } } } },
      });
      if (onPo) throw new UserFacingError(`Its lines are on ${poNumberLabel(onPo.poLine!.purchaseOrder.number)}; cancel that PO or take them off it first.`);
    }
    await db.rfq.update({ where: { id }, data: { status: "SENT", decidedAt: null, decidedByName: null } });
  } else if (to === "SENT") {
    if (!rfq.supplierId) throw new UserFacingError("Choose the supplier first.");
    if ((await db.rfqLine.count({ where: { rfqId: id } })) === 0) throw new UserFacingError("Add at least one line first.");
    await db.rfq.update({ where: { id }, data: { status: "SENT", sentAt: new Date() } });
  } else if (to === "DRAFT") {
    if (rfq.status !== "SENT") throw new UserFacingError("Only a sent RFQ can go back to draft.");
    await db.rfq.update({ where: { id }, data: { status: "DRAFT" } });
  } else if (to === "CLOSED") {
    if (rfq.status !== "SENT") throw new UserFacingError("Only a sent RFQ can be closed.");
    await db.rfq.update({ where: { id }, data: { status: "CLOSED" } });
  } else {
    if (!OPEN.includes(rfq.status)) throw new UserFacingError(`This RFQ is ${RFQ_STATUS_LABELS[rfq.status].toLowerCase()}.`);
    await db.rfq.update({ where: { id }, data: { status: "CANCELLED" } });
  }
}

/** Copies lines (what is asked, and the jobs' portions; not the reply) onto another RFQ. */
async function copyLines(tx: Tx, ctx: Ctx, fromRfqId: string, toRfqId: string) {
  const lines = await tx.rfqLine.findMany({ where: { companyId: ctx.companyId, rfqId: fromRfqId }, include: { requirements: true }, orderBy: { sequence: "asc" } });
  for (const l of lines) {
    const copy = await tx.rfqLine.create({
      data: {
        companyId: ctx.companyId, rfqId: toRfqId, sequence: l.sequence, partId: l.partId, description: l.description, quantity: l.quantity,
        unit: l.unit, stockFactor: l.stockFactor, note: l.note, quoteId: l.quoteId, quoteMaterialId: l.quoteMaterialId, quoteOutsideId: l.quoteOutsideId,
      },
    });
    for (const r of l.requirements) {
      await tx.rfqLineRequirement.create({ data: { companyId: ctx.companyId, rfqLineId: copy.id, requirementId: r.requirementId, quantity: r.quantity } });
    }
  }
}

/**
 * "Ask another supplier": a new draft RFQ in the same request, with this RFQ's lines (without its prices), respond-by date
 * and notes. A supplier already asked in the request isn't asked twice.
 */
export async function askAnotherSupplier(ctx: Ctx, id: string, supplierId: string) {
  const rfq = await findRfq(ctx, id);
  if (!supplierId) throw new UserFacingError("Choose a supplier.");
  await activeSupplier(ctx, supplierId);
  await alreadyAsked(ctx, rfq.requestId, supplierId);
  const db = tenantDb(ctx.companyId);
  const made = await withNextNumber(() => nextRfqNumber(ctx), FIRST_RFQ_NUMBER, (number) =>
    db.$transaction(async (tx) => {
      const copy = await tx.rfq.create({
        data: {
          companyId: ctx.companyId, number, requestId: rfq.requestId, supplierId, respondBy: rfq.respondBy, notes: rfq.notes, createdByName: ctx.userName,
        },
      });
      await copyLines(tx, ctx, rfq.id, copy.id);
      return copy;
    }),
  );
  return { id: made.id, label: rfqNumberLabel(made.number) };
}

// ---------- lines ----------

async function nextSequence(ctx: Ctx, rfqId: string) {
  const last = await tenantDb(ctx.companyId).rfqLine.findFirst({ where: { rfqId }, orderBy: { sequence: "desc" }, select: { sequence: true } });
  return (last?.sequence ?? 0) + 10;
}

export const rfqPartLineSchema = z.object({ partId: z.string().min(1, { error: "Choose a part." }), quantity: positive("quantity", 4), note: optionalText(300) });

/** PART SEARCH: a part, asked for in its buy unit. */
export async function addRfqPartLine(ctx: Ctx, id: string, input: z.input<typeof rfqPartLineSchema>) {
  const data = rfqPartLineSchema.parse(input);
  await findRfq(ctx, id, ["DRAFT"]);
  const db = tenantDb(ctx.companyId);
  const part = await db.part.findFirst({ where: { id: data.partId } });
  if (!part) throw new UserFacingError("Part not found.");
  if (!part.active) throw new UserFacingError("That part is archived.");
  await assertUsableRevision(ctx, part);
  return db.rfqLine.create({
    data: {
      companyId: ctx.companyId,
      rfqId: id,
      sequence: await nextSequence(ctx, id),
      partId: part.id,
      description: `${partLabel(part)} — ${part.description}`,
      quantity: data.quantity,
      unit: part.buyUnit ?? part.stockUnit,
      stockFactor: part.buyUnit ? part.buyToStockFactor : 1,
      note: data.note,
    },
  });
}

export const rfqQuickLineSchema = z.object({
  description: z.string().trim().min(1, { error: "Describe what is wanted." }).max(300),
  quantity: positive("quantity", 4),
  unit: z.string().optional().transform((v) => v?.trim() || "ea").pipe(z.string().max(20)),
  note: optionalText(300),
});

/** QUICK PART: something typed in (tooling, a service, a part not set up yet). */
export async function addRfqQuickLine(ctx: Ctx, id: string, input: z.input<typeof rfqQuickLineSchema>) {
  const data = rfqQuickLineSchema.parse(input);
  await findRfq(ctx, id, ["DRAFT"]);
  return tenantDb(ctx.companyId).rfqLine.create({
    data: { companyId: ctx.companyId, rfqId: id, sequence: await nextSequence(ctx, id), ...data, partId: null, stockFactor: 1 },
  });
}

/**
 * SEARCH JOB REQUIREMENTS: what the jobs still need bought (not yet on a PO), one line per part, rounded up to whole buy
 * units and the minimum order; a part already on the RFQ gets the jobs added to its line. Typed-in requirements and
 * outside services get a line each. A requirement already on this RFQ isn't added twice.
 */
export async function addRfqRequirements(ctx: Ctx, id: string, requirementIds: string[]) {
  await findRfq(ctx, id, ["DRAFT"]);
  if (requirementIds.length === 0) throw new UserFacingError("Tick at least one requirement.");
  const db = tenantDb(ctx.companyId);
  const reqs = await db.jobRequirement.findMany({
    where: { id: { in: requirementIds }, status: "OPEN", job: { status: { in: [...WORKABLE] } } },
    include: { part: true, ...allocInclude, rfqLinks: { where: { line: { rfqId: id } }, select: { id: true } } },
    orderBy: { createdAt: "asc" },
  });
  if (reqs.length !== new Set(requirementIds).size) throw new UserFacingError("Some of those requirements are no longer open; refresh the list.");
  const open = reqs
    .filter((r) => r.rfqLinks.length === 0)
    .map((r) => ({ r, toBuy: r.quantity.sub(orderedOf(r.allocations)) }))
    .filter((x) => x.toBuy.gt(0));
  if (open.length === 0) throw new UserFacingError("Those requirements are already on order or on this RFQ.");
  const groups = new Map<string, typeof open>();
  for (const x of open) {
    const key = x.r.partId ?? `typed:${x.r.id}`;
    groups.set(key, [...(groups.get(key) ?? []), x]);
  }
  let sequence = (await nextSequence(ctx, id)) - 10;
  await db.$transaction(async (tx) => {
    for (const items of groups.values()) {
      const first = items[0].r;
      const need = items.reduce((s, x) => s.add(x.toBuy), ZERO);
      let lineId: string;
      if (first.part) {
        const part = first.part;
        const existing = await tx.rfqLine.findFirst({
          where: { companyId: ctx.companyId, rfqId: id, partId: part.id },
          include: { requirements: { select: { quantity: true } } },
          orderBy: { sequence: "asc" },
        });
        if (existing) {
          const forJobs = existing.requirements.reduce((s, a) => s.add(a.quantity), ZERO).add(need);
          const quantity = Prisma.Decimal.max(existing.quantity, buyQuantity({ ...part, buyToStockFactor: existing.stockFactor }, forJobs));
          await tx.rfqLine.update({ where: { id: existing.id }, data: { quantity } });
          lineId = existing.id;
        } else {
          sequence += 10;
          lineId = (
            await tx.rfqLine.create({
              data: {
                companyId: ctx.companyId, rfqId: id, sequence, partId: part.id, description: `${partLabel(part)} — ${part.description}`,
                quantity: buyQuantity(part, need), unit: part.buyUnit ?? part.stockUnit, stockFactor: part.buyUnit ? part.buyToStockFactor : 1,
              },
            })
          ).id;
        }
      } else {
        sequence += 10;
        lineId = (
          await tx.rfqLine.create({
            data: { companyId: ctx.companyId, rfqId: id, sequence, partId: null, description: first.description, quantity: roundQty(need), unit: first.unit, stockFactor: 1 },
          })
        ).id;
      }
      for (const { r, toBuy } of items) {
        await tx.rfqLineRequirement.create({ data: { companyId: ctx.companyId, rfqLineId: lineId, requirementId: r.id, quantity: roundQty(toBuy) } });
      }
    }
  });
}

async function lineOf(ctx: Ctx, lineId: string) {
  requireRole(ctx, ...CAN_USE);
  const line = await tenantDb(ctx.companyId).rfqLine.findFirst({ where: { id: lineId }, include: { rfq: true } });
  if (!line) throw new UserFacingError("Line not found.");
  return line;
}

const leadDaysField = z
  .string()
  .optional()
  .transform(blank)
  .pipe(z.string().regex(/^\d{1,3}$/, { error: "Lead time: whole days, 0 to 999." }).optional())
  .transform((v) => (v === undefined ? null : Number(v)));
const priceField = z.string().optional().transform(blank).pipe(decimalField("price", { places: 4, max: 99_999_999 }).optional()).transform((v) => v ?? null);

const lineFields = {
  quantity: positive("quantity", 4),
  note: optionalText(300),
  unitPrice: priceField,
  leadDays: leadDaysField,
  replyNote: optionalText(300),
};
type LineInput = Partial<Record<keyof typeof lineFields, string>>;

/**
 * Changes a line; only the fields sent. What is asked (quantity, note for the supplier) on a draft; the supplier's reply
 * (price per unit, blank = no quote; lead time in whole days; their note) on a draft or sent RFQ.
 */
export async function updateRfqLine(ctx: Ctx, lineId: string, input: LineInput) {
  const line = await lineOf(ctx, lineId);
  const keys = (Object.keys(lineFields) as (keyof typeof lineFields)[]).filter((k) => k in input);
  const data = z.object(Object.fromEntries(keys.map((k) => [k, lineFields[k]]))).parse(input) as Prisma.RfqLineUncheckedUpdateInput;
  const asking = keys.some((k) => k === "quantity" || k === "note");
  if (asking && line.rfq.status !== "DRAFT") {
    throw new UserFacingError(line.rfq.status === "SENT" ? "Only a draft RFQ can be changed. Use “Back to draft” first." : `This RFQ is ${RFQ_STATUS_LABELS[line.rfq.status].toLowerCase()}.`);
  }
  if (!OPEN.includes(line.rfq.status)) throw new UserFacingError(`This RFQ is ${RFQ_STATUS_LABELS[line.rfq.status].toLowerCase()}.`);
  if (keys.length) await tenantDb(ctx.companyId).rfqLine.update({ where: { id: lineId }, data });
  return line.rfqId;
}

export async function removeRfqLine(ctx: Ctx, lineId: string) {
  const line = await lineOf(ctx, lineId);
  if (line.rfq.status !== "DRAFT") throw new UserFacingError("Only a draft RFQ can be changed. Use “Back to draft” first.");
  await tenantDb(ctx.companyId).rfqLine.delete({ where: { id: lineId } });
  return line.rfqId;
}

// ---------- accepting ----------

const liveOnPo = (l: { poLine: { purchaseOrder: { status: string } } | null }) => !!l.poLine && l.poLine.purchaseOrder.status !== "CANCELLED";

export type AcceptResult = {
  label: string;
  po: { id: string; label: string } | null;
  quote: { id: string; label: string } | null;
  /** Prices put on the quote, e.g. "Heat treat: $1.75/pc". */
  used: string[];
  /** Lines left out (no price, or the quote couldn't take it), with the reason. */
  leftOut: string[];
};

/**
 * "Accept this RFQ": its priced lines not yet on a PO become one draft purchase order to its supplier at the quoted prices,
 * with the jobs' portions (as much as each job still needs bought); lines asked for a quote put their price on that quote
 * instead (if it is still a draft). The RFQ becomes Accepted and the request's other open RFQs Not chosen. Lines with no
 * price are left out and listed.
 */
export async function acceptRfq(ctx: Ctx, id: string): Promise<AcceptResult> {
  const rfq = await findRfq(ctx, id, OPEN);
  if (!rfq.supplierId) throw new UserFacingError("Choose the supplier first.");
  const db = tenantDb(ctx.companyId);
  const supplier = await db.supplier.findFirst({ where: { id: rfq.supplierId } });
  const lines = await db.rfqLine.findMany({
    where: { rfqId: id },
    include: { poLine: { include: { purchaseOrder: { select: { status: true } } } }, requirements: true },
    orderBy: { sequence: "asc" },
  });
  const toOrder = lines.filter((l) => !l.quoteId && !liveOnPo(l) && l.unitPrice !== null);
  const forQuote = lines.filter((l) => l.quoteId && l.unitPrice !== null);
  if (toOrder.length === 0 && forQuote.length === 0) throw new UserFacingError("No line has a price yet: type in the supplier's prices first.");
  if (toOrder.length > 0 && !supplier!.active) throw new UserFacingError(`${supplier!.name} is archived.`);
  const leftOut = lines.filter((l) => l.unitPrice === null && !liveOnPo(l)).map((l) => `Line ${l.sequence} (${l.description}): no price`);

  const decide = async (tx: Tx) => {
    const decided = { decidedAt: new Date(), decidedByName: ctx.userName ?? null };
    await tx.rfq.update({ where: { id }, data: { status: "ACCEPTED", ...decided } });
    await tx.rfq.updateMany({
      where: { companyId: ctx.companyId, requestId: rfq.requestId, id: { not: id }, status: { in: OPEN } },
      data: { status: "NOT_CHOSEN", ...decided },
    });
  };

  let po: AcceptResult["po"] = null;
  if (toOrder.length > 0) {
    const made = await withNextNumber(
      async () => (await db.purchaseOrder.findFirst({ orderBy: { number: "desc" }, select: { number: true } }))?.number,
      FIRST_PO_NUMBER,
      (number) =>
        db.$transaction(async (tx) => {
          const po = await tx.purchaseOrder.create({
            data: { companyId: ctx.companyId, number, supplierId: supplier!.id, notes: `From ${rfqNumberLabel(rfq.number)}` },
          });
          let sequence = 0;
          for (const line of toOrder) {
            sequence += 10;
            const poLine = await tx.purchaseOrderLine.create({
              data: {
                companyId: ctx.companyId, purchaseOrderId: po.id, sequence, partId: line.partId, description: line.description,
                quantity: line.quantity, unit: line.unit, stockFactor: line.stockFactor, unitPrice: line.unitPrice!,
              },
            });
            // The jobs' portions: what each requirement still needs bought, up to what the RFQ asked for it.
            let room = line.quantity.mul(line.stockFactor);
            for (const link of line.requirements) {
              const req = await tx.jobRequirement.findFirst({
                where: { companyId: ctx.companyId, id: link.requirementId, status: "OPEN", job: { status: { in: [...WORKABLE] } } },
                include: allocInclude,
              });
              if (!req) continue;
              const q = roundQty(Prisma.Decimal.min(link.quantity, req.quantity.sub(orderedOf(req.allocations)), room));
              if (q.lte(0)) continue;
              await tx.poLineAllocation.create({
                data: { companyId: ctx.companyId, poLineId: poLine.id, jobId: req.jobId, jobMaterialId: req.jobMaterialId, requirementId: req.id, quantity: q },
              });
              room = room.sub(q);
            }
            await tx.rfqLine.update({ where: { id: line.id }, data: { poLineId: poLine.id } });
          }
          await decide(tx);
          return po;
        }),
    );
    po = { id: made.id, label: poNumberLabel(made.number) };
  } else {
    await db.$transaction(decide);
  }

  const used: string[] = [];
  let quote: AcceptResult["quote"] = null;
  for (const l of forQuote) {
    try {
      const r = await putPriceOnQuote(ctx, l.id);
      used.push(`${r.what}: $${r.price}/${r.unit}`);
      if (!quote) {
        const q = await db.quote.findFirst({ where: { id: l.quoteId! }, select: { id: true, number: true } });
        if (q) quote = { id: q.id, label: quoteNumberLabel(q.number) };
      }
    } catch (e) {
      if (!(e instanceof UserFacingError)) throw e;
      leftOut.push(`Line ${l.sequence} (${l.description}): ${e.message}`);
    }
  }
  return { label: rfqNumberLabel(rfq.number), po, quote, used, leftOut };
}

// ---------- reading ----------

const supplierInclude = {
  supplier: { include: { contacts: { where: { isPrimary: true }, select: { name: true, email: true, phone: true } } } },
} as const;

export async function listRfqs(ctx: Ctx, opts: { status?: RfqStatus | "OPEN"; supplierId?: string; search?: string } = {}) {
  requireRole(ctx, ...CAN_USE);
  const rows = await tenantDb(ctx.companyId).rfq.findMany({
    where: {
      ...(opts.status === "OPEN" ? { status: { in: OPEN } } : opts.status ? { status: opts.status } : {}),
      ...(opts.supplierId ? { supplierId: opts.supplierId } : {}),
    },
    include: {
      supplier: { select: { name: true } },
      lines: { select: { description: true, quantity: true, unitPrice: true, leadDays: true } },
      request: { select: { rfqs: { select: { id: true }, where: { status: { not: "CANCELLED" } } } } },
    },
    orderBy: { number: "desc" },
    take: 500,
  });
  const words = (opts.search ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  return rows
    .map((r) => {
      const priced = r.lines.filter((l) => l.unitPrice !== null);
      return {
        id: r.id,
        label: rfqNumberLabel(r.number),
        status: r.status,
        supplier: r.supplier?.name ?? null,
        respondBy: r.respondBy,
        sentAt: r.sentAt,
        decidedAt: r.decidedAt,
        lines: r.lines.length,
        priced: priced.length,
        total: money(priced.reduce((s, l) => s.add(l.unitPrice!.mul(l.quantity)), ZERO)).toFixed(2),
        longestLead: priced.reduce<number | null>((m, l) => (l.leadDays === null ? m : Math.max(m ?? 0, l.leadDays)), null),
        inRequest: r.request.rfqs.length,
        items: r.lines.map((l) => l.description),
      };
    })
    .filter((r) => {
      const text = [r.label, r.supplier ?? "", ...r.items].join(" ").toLowerCase();
      return words.every((w) => text.includes(w));
    });
}

export async function getRfq(ctx: Ctx, id: string) {
  requireRole(ctx, ...CAN_USE);
  const r = await tenantDb(ctx.companyId).rfq.findFirst({
    where: { id },
    include: {
      ...supplierInclude,
      request: { include: { rfqs: { orderBy: { number: "asc" }, include: { supplier: { select: { name: true } } } } } },
      lines: {
        orderBy: { sequence: "asc" },
        include: {
          part: { select: { id: true, stockUnit: true } },
          poLine: { include: { purchaseOrder: { select: { id: true, number: true, status: true } } } },
          requirements: { include: { requirement: { include: { job: { select: { id: true, number: true, subNumber: true, dueDate: true } } } } } },
          quote: { select: { id: true, number: true, status: true } },
        },
      },
    },
  });
  if (!r) throw new UserFacingError("RFQ not found.");
  const s = r.supplier;
  const priced = r.lines.filter((l) => l.unitPrice !== null);
  const pos = [...new Map(r.lines.filter(liveOnPo).map((l) => [l.poLine!.purchaseOrder.id, { id: l.poLine!.purchaseOrder.id, label: poNumberLabel(l.poLine!.purchaseOrder.number) }])).values()];
  return {
    id: r.id,
    number: r.number,
    label: rfqNumberLabel(r.number),
    status: r.status,
    requestId: r.requestId,
    respondBy: r.respondBy,
    notes: r.notes,
    sentAt: r.sentAt,
    decidedAt: r.decidedAt,
    decidedByName: r.decidedByName,
    createdByName: r.createdByName,
    createdAt: r.createdAt,
    supplier: s
      ? {
          id: s.id,
          name: s.name,
          active: s.active,
          contact: s.contacts[0] ?? null,
          email: s.contacts[0]?.email ?? s.email,
          phone: s.contacts[0]?.phone ?? s.phone,
          address: [s.addressLine1, s.addressLine2, [s.city, s.state, s.postalCode].filter(Boolean).join(" ")].filter(Boolean),
        }
      : null,
    /** The other RFQs of its request (cancelled ones included, marked). */
    others: r.request.rfqs.filter((o) => o.id !== r.id).map((o) => ({ id: o.id, label: rfqNumberLabel(o.number), supplierId: o.supplierId, supplier: o.supplier?.name ?? null, status: o.status })),
    total: money(priced.reduce((t, l) => t.add(l.unitPrice!.mul(l.quantity)), ZERO)).toFixed(2),
    priced: priced.length,
    longestLead: priced.reduce<number | null>((m, l) => (l.leadDays === null ? m : Math.max(m ?? 0, l.leadDays)), null),
    pos,
    lines: r.lines.map((l) => ({
      id: l.id,
      sequence: l.sequence,
      partId: l.partId,
      description: l.description,
      quantity: formatQty(l.quantity),
      unit: l.unit,
      stockPerUnit: l.part && !l.stockFactor.eq(1) ? `${formatQty(l.stockFactor)} ${l.part.stockUnit}` : null,
      note: l.note,
      unitPrice: l.unitPrice === null ? "" : formatQty(l.unitPrice),
      leadDays: l.leadDays === null ? "" : String(l.leadDays),
      replyNote: l.replyNote,
      total: l.unitPrice === null ? null : money(l.unitPrice.mul(l.quantity)).toFixed(2),
      forJobs: l.requirements.map((x) => ({
        jobId: x.requirement.job.id,
        label: jobNumberLabel(x.requirement.job.number, x.requirement.job.subNumber),
        dueDate: x.requirement.job.dueDate,
        quantity: formatQty(roundQty(x.quantity.div(l.stockFactor))),
      })),
      forQuote: l.quote
        ? { id: l.quote.id, label: quoteNumberLabel(l.quote.number), draft: l.quote.status === "DRAFT", what: l.quoteMaterialId ? "material" : "outside service" }
        : null,
      po: liveOnPo(l) ? { id: l.poLine!.purchaseOrder.id, label: poNumberLabel(l.poLine!.purchaseOrder.number) } : null,
    })),
  };
}

export type RfqView = Awaited<ReturnType<typeof getRfq>>;

/** Which row of the comparison a line belongs to: the quote row it prices, else the part (or typed item) and unit. */
const rowKey = (l: { quoteMaterialId: string | null; quoteOutsideId: string | null; partId: string | null; description: string; unit: string }) =>
  l.quoteMaterialId ? `qm:${l.quoteMaterialId}` : l.quoteOutsideId ? `qo:${l.quoteOutsideId}` : l.partId ? `p:${l.partId}:${l.unit}` : `t:${l.description.trim().toLowerCase()}:${l.unit}`;

export type CompareCell = {
  lineId: string;
  quantity: string;
  unitPrice: string | null;
  leadDays: number | null;
  total: string | null;
  note: string | null;
  lowest: boolean;
  fastest: boolean;
  po: { id: string; label: string } | null;
};

/**
 * The compare screen: the request's RFQs (cancelled ones left out) side by side. One row per item asked (lines matched by
 * the quote row they price, else part or typed description and unit); each RFQ's price, lead time and total, the lowest
 * price and shortest lead time per row marked; per RFQ its total, how many lines are priced and its longest lead time.
 */
export async function compareRequest(ctx: Ctx, rfqId: string) {
  const rfq = await findRfq(ctx, rfqId);
  const rfqs = await tenantDb(ctx.companyId).rfq.findMany({
    where: { requestId: rfq.requestId, status: { not: "CANCELLED" } },
    include: {
      supplier: { select: { id: true, name: true } },
      lines: {
        orderBy: { sequence: "asc" },
        include: { poLine: { include: { purchaseOrder: { select: { id: true, number: true, status: true } } } }, quote: { select: { id: true, number: true, status: true } } },
      },
    },
    orderBy: { number: "asc" },
  });
  type Row = { key: string; description: string; unit: string; partId: string | null; forQuote: { id: string; label: string; draft: boolean } | null; cells: Record<string, CompareCell> };
  const rows: Row[] = [];
  for (const r of rfqs) {
    const seen = new Map<string, number>();
    for (const l of r.lines) {
      const base = rowKey(l);
      const n = (seen.get(base) ?? 0) + 1;
      seen.set(base, n);
      const key = `${base}#${n}`;
      let row = rows.find((x) => x.key === key);
      if (!row) {
        row = {
          key, description: l.description, unit: l.unit, partId: l.partId, cells: {},
          forQuote: l.quote ? { id: l.quote.id, label: quoteNumberLabel(l.quote.number), draft: l.quote.status === "DRAFT" } : null,
        };
        rows.push(row);
      }
      row.cells[r.id] = {
        lineId: l.id,
        quantity: formatQty(l.quantity),
        unitPrice: l.unitPrice === null ? null : formatQty(l.unitPrice),
        leadDays: l.leadDays,
        total: l.unitPrice === null ? null : money(l.unitPrice.mul(l.quantity)).toFixed(2),
        note: l.replyNote,
        lowest: false,
        fastest: false,
        po: liveOnPo(l) ? { id: l.poLine!.purchaseOrder.id, label: poNumberLabel(l.poLine!.purchaseOrder.number) } : null,
      };
    }
  }
  for (const row of rows) {
    const cells = Object.values(row.cells);
    const prices = cells.filter((c) => c.unitPrice !== null).map((c) => new Prisma.Decimal(c.unitPrice!));
    const lowest = prices.length > 1 ? prices.reduce((a, b) => (b.lt(a) ? b : a)) : null;
    const leads = cells.filter((c) => c.leadDays !== null).map((c) => c.leadDays!);
    const fastest = leads.length > 1 ? Math.min(...leads) : null;
    for (const c of cells) {
      c.lowest = lowest !== null && c.unitPrice !== null && lowest.eq(c.unitPrice);
      c.fastest = fastest !== null && c.leadDays === fastest;
    }
  }
  const columns = rfqs.map((r) => {
    const priced = r.lines.filter((l) => l.unitPrice !== null);
    return {
      id: r.id,
      label: rfqNumberLabel(r.number),
      supplier: r.supplier?.name ?? null,
      status: r.status,
      respondBy: r.respondBy,
      lines: r.lines.length,
      priced: priced.length,
      total: money(priced.reduce((t, l) => t.add(l.unitPrice!.mul(l.quantity)), ZERO)).toFixed(2),
      longestLead: priced.reduce<number | null>((m, l) => (l.leadDays === null ? m : Math.max(m ?? 0, l.leadDays)), null),
      lowestTotal: false,
      canAccept: OPEN.includes(r.status) && !!r.supplierId && priced.length > 0,
    };
  });
  // Lowest total among the RFQs that priced every row of the request.
  const complete = columns.filter((c) => c.priced === rows.length && c.priced > 0);
  if (complete.length > 1) {
    const low = complete.reduce((a, b) => (new Prisma.Decimal(b.total).lt(a.total) ? b : a));
    for (const c of complete) c.lowestTotal = new Prisma.Decimal(c.total).eq(low.total);
  }
  return { rfqId: rfq.id, label: rfqNumberLabel(rfq.number), columns, rows };
}

export type RfqComparison = Awaited<ReturnType<typeof compareRequest>>;

/** Open RFQs a requirement is on (for the requirements list and search). */
export async function rfqsForRequirements(ctx: Ctx) {
  requireRole(ctx, ...CAN_USE);
  const links = await tenantDb(ctx.companyId).rfqLineRequirement.findMany({
    where: { line: { rfq: { status: { in: OPEN } } } },
    include: { line: { select: { rfq: { select: { id: true, number: true } } } } },
  });
  const out = new Map<string, { id: string; label: string }[]>();
  for (const l of links) {
    const cur = out.get(l.requirementId) ?? [];
    if (!cur.some((x) => x.id === l.line.rfq.id)) cur.push({ id: l.line.rfq.id, label: rfqNumberLabel(l.line.rfq.number) });
    out.set(l.requirementId, cur);
  }
  return out;
}

// ---------- asked while estimating (quote materials and outside services) ----------

export type QuoteRowKind = "material" | "outside";

/**
 * What a draft quote's material or outside-service row would be asked for: a part in its buy unit (rounded up to whole
 * buy units and the minimum order), a typed material in its own unit, an outside service per piece. The suggested
 * quantity is for the quote's largest quantity break; the note names the quote and its quantities.
 */
export async function quoteRowForRfq(ctx: Ctx, kind: QuoteRowKind, rowId: string) {
  requireRole(ctx, ...CAN_USE);
  const db = tenantDb(ctx.companyId);
  const row =
    kind === "material"
      ? await db.quoteMaterial.findFirst({ where: { id: rowId }, include: { part: true } })
      : await db.quoteOutsideService.findFirst({ where: { id: rowId } });
  if (!row) throw new UserFacingError(kind === "material" ? "Material not found." : "Outside service not found.");
  const line = await getDraftLine(ctx, row.quoteLineId);
  const breaks = await db.quoteQuantity.findMany({ where: { quoteLineId: line.id }, orderBy: { quantity: "asc" }, select: { quantity: true } });
  const pieces = new Prisma.Decimal(breaks.at(-1)?.quantity ?? 1);
  const quoteLabel = quoteNumberLabel(line.quote.number);
  const note = `For quote ${quoteLabel}${breaks.length ? `: ${breaks.map((b) => b.quantity).join(", ")} pcs` : ""}`;
  if (kind === "outside") {
    const o = row as { description: string };
    return { quoteId: line.quoteId, quoteLabel, partId: null, description: o.description, unit: "ea", stockFactor: new Prisma.Decimal(1), quantity: pieces, note };
  }
  const m = row as Prisma.QuoteMaterialGetPayload<{ include: { part: true } }>;
  const need = m.quantityPer.mul(pieces);
  if (m.part) {
    const p = m.part;
    return {
      quoteId: line.quoteId, quoteLabel, partId: p.id, description: `${partLabel(p)} — ${p.description}`,
      unit: p.buyUnit ?? p.stockUnit, stockFactor: p.buyUnit ? p.buyToStockFactor : new Prisma.Decimal(1), quantity: buyQuantity(p, need), note,
    };
  }
  return { quoteId: line.quoteId, quoteLabel, partId: null, description: m.description, unit: m.unit, stockFactor: new Prisma.Decimal(1), quantity: roundQty(need), note };
}

export const askFromQuoteSchema = z.object({
  /** An existing request with draft RFQs to add to; blank = start a new request. */
  requestId: optionalText(100),
  supplierIds: z.array(z.string().min(1)).default([]),
  quantity: positive("quantity", 4),
  respondBy: optionalDate("respond-by date"),
  note: optionalText(300),
});

/**
 * "Ask for prices" on a draft quote's material or outside service. A new request: one RFQ per ticked supplier, each with a
 * line for it. An existing request: the line goes onto each of its draft RFQs, and each newly ticked supplier gets an
 * RFQ in the request with the same lines. The line keeps its link to the quote row so a price can be brought back.
 * Returns the RFQs it went on.
 */
export async function askSuppliersFromQuote(ctx: Ctx, kind: QuoteRowKind, rowId: string, input: z.input<typeof askFromQuoteSchema>) {
  const data = askFromQuoteSchema.parse(input);
  const row = await quoteRowForRfq(ctx, kind, rowId);
  const supplierIds = [...new Set(data.supplierIds)];
  for (const sid of supplierIds) await activeSupplier(ctx, sid);
  const db = tenantDb(ctx.companyId);
  const lineData = (rfqId: string, sequence: number) => ({
    companyId: ctx.companyId, rfqId, sequence, partId: row.partId, description: row.description, quantity: data.quantity,
    unit: row.unit, stockFactor: row.stockFactor, note: data.note ?? row.note, quoteId: row.quoteId,
    quoteMaterialId: kind === "material" ? rowId : null, quoteOutsideId: kind === "outside" ? rowId : null,
  });
  const made: { id: string; number: number }[] = [];

  if (data.requestId) {
    const inRequest = await db.rfq.findMany({ where: { requestId: data.requestId }, orderBy: { number: "asc" } });
    if (inRequest.length === 0) throw new UserFacingError("RFQ not found.");
    const drafts = inRequest.filter((r) => r.status === "DRAFT");
    if (drafts.length === 0) throw new UserFacingError("Those RFQs aren't drafts any more; start a new request.");
    await db.$transaction(async (tx) => {
      for (const r of drafts) {
        await tx.rfqLine.create({ data: lineData(r.id, await nextSequence(ctx, r.id)) });
        made.push(r);
      }
    });
    const asked = new Set(inRequest.filter((r) => r.status !== "CANCELLED").map((r) => r.supplierId));
    for (const sid of supplierIds.filter((s) => !asked.has(s))) {
      const copy = await askAnotherSupplier(ctx, drafts[0].id, sid);
      made.push({ id: copy.id, number: Number(copy.label.slice(4)) });
    }
  } else {
    if (supplierIds.length === 0) throw new UserFacingError("Tick at least one supplier to ask.");
    const respondBy = data.respondBy ? data.respondBy.toISOString().slice(0, 10) : undefined;
    const first = await createRfq(ctx, { supplierId: supplierIds[0], respondBy });
    await db.rfqLine.create({ data: lineData(first.id, 10) });
    made.push(first);
    for (const sid of supplierIds.slice(1)) {
      const copy = await askAnotherSupplier(ctx, first.id, sid);
      made.push({ id: copy.id, number: Number(copy.label.slice(4)) });
    }
  }
  return { id: made[0].id, label: made.map((r) => rfqNumberLabel(r.number)).join(", ") };
}

/** Requests with draft RFQs a quote row can be added to. */
export async function draftRequests(ctx: Ctx) {
  requireRole(ctx, ...CAN_USE);
  const rows = await tenantDb(ctx.companyId).rfqRequest.findMany({
    where: { rfqs: { some: { status: "DRAFT" } } },
    include: { rfqs: { where: { status: "DRAFT" }, include: { supplier: { select: { name: true } } }, orderBy: { number: "asc" } } },
    orderBy: { createdAt: "desc" },
    take: 50,
  });
  return rows.map((q) => ({
    id: q.id,
    label: q.rfqs.map((r) => rfqNumberLabel(r.number)).join(", "),
    suppliers: q.rfqs.map((r) => r.supplier?.name).filter((n): n is string => !!n),
  }));
}

export type QuoteRowRfq = {
  /** The RFQ to open (the one with the best price, else the first); its compare screen shows the whole request. */
  rfqId: string;
  /** The line whose price "Use" brings onto the quote. */
  rfqLineId: string;
  label: string;
  status: RfqStatus;
  asked: number;
  priced: number;
  /** The accepted RFQ's price, else the lowest (then shortest lead time), converted to the quote row's unit. */
  best: { supplier: string; price: string; perQuoteUnit: string; unit: string; leadDays: number | null } | null;
};

const perQuoteUnit = (price: Prisma.Decimal, stockFactor: Prisma.Decimal) =>
  price.div(stockFactor).toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP);

/** The requests asked from a quote's rows (cancelled RFQs left out), keyed by the material or outside-service id. */
export async function rfqsForQuote(ctx: Ctx, quoteId: string) {
  requireRole(ctx, ...CAN_USE);
  const lines = await tenantDb(ctx.companyId).rfqLine.findMany({
    where: { quoteId, rfq: { status: { not: "CANCELLED" } } },
    include: { rfq: { include: { supplier: { select: { name: true } } } } },
    orderBy: [{ rfq: { number: "asc" } }],
  });
  const groups = new Map<string, typeof lines>();
  for (const l of lines) {
    const key = l.quoteMaterialId ?? l.quoteOutsideId;
    if (!key) continue;
    const g = `${key}|${l.rfq.requestId}`;
    groups.set(g, [...(groups.get(g) ?? []), l]);
  }
  const out = new Map<string, QuoteRowRfq[]>();
  for (const [g, ls] of groups) {
    const key = g.split("|")[0];
    const priced = ls.filter((l) => l.unitPrice !== null);
    const best =
      priced.find((l) => l.rfq.status === "ACCEPTED") ??
      [...priced].sort((a, b) => a.unitPrice!.cmp(b.unitPrice!) || (a.leadDays ?? 9999) - (b.leadDays ?? 9999) || a.rfq.number - b.rfq.number)[0];
    const accepted = ls.find((l) => l.rfq.status === "ACCEPTED");
    const shown = best ?? ls[0];
    out.set(key, [
      ...(out.get(key) ?? []),
      {
        rfqId: shown.rfqId,
        rfqLineId: shown.id,
        label: ls.map((l) => rfqNumberLabel(l.rfq.number)).join(", "),
        status: accepted ? "ACCEPTED" : ls[0].rfq.status,
        asked: ls.length,
        priced: priced.length,
        best: best
          ? {
              supplier: best.rfq.supplier?.name ?? "",
              price: formatQty(best.unitPrice!),
              perQuoteUnit: formatQty(perQuoteUnit(best.unitPrice!, best.stockFactor)),
              unit: best.unit,
              leadDays: best.leadDays,
            }
          : null,
      },
    ]);
  }
  return out;
}

/**
 * Brings an RFQ line's price back onto its draft quote: a material's unit cost (per stock unit: price ÷ stock units per buy
 * unit) or an outside service's cost per piece, with the RFQ's supplier as its vendor. Returns what was set.
 */
export async function putPriceOnQuote(ctx: Ctx, rfqLineId: string) {
  requireRole(ctx, ...CAN_USE);
  const db = tenantDb(ctx.companyId);
  const line = await db.rfqLine.findFirst({ where: { id: rfqLineId }, include: { rfq: { include: { supplier: { select: { name: true } } } } } });
  if (!line) throw new UserFacingError("Line not found.");
  if (!line.quoteId || (!line.quoteMaterialId && !line.quoteOutsideId)) throw new UserFacingError("This line wasn't asked for a quote.");
  if (line.rfq.status === "CANCELLED") throw new UserFacingError("This RFQ is cancelled.");
  if (line.unitPrice === null) throw new UserFacingError("The supplier hasn't given a price for this line yet.");
  const supplier = line.rfq.supplier?.name ?? "";
  const price = perQuoteUnit(line.unitPrice, line.stockFactor);
  if (line.quoteMaterialId) {
    const m = await db.quoteMaterial.findFirst({ where: { id: line.quoteMaterialId } });
    if (!m) throw new UserFacingError("That material has been taken off the quote.");
    await updateQuoteMaterial(ctx, m.id, { quantityPer: m.quantityPer.toString(), unitCost: price.toString() });
    return { supplier, price: price.toString(), unit: m.unit, what: m.description };
  }
  const o = await db.quoteOutsideService.findFirst({ where: { id: line.quoteOutsideId! } });
  if (!o) throw new UserFacingError("That outside service has been taken off the quote.");
  await updateOutsideService(ctx, o.id, { description: o.description, vendor: supplier, costPerPiece: price.toString(), lotCharge: o.lotCharge.toString() });
  return { supplier, price: price.toString(), unit: "pc", what: o.description };
}
