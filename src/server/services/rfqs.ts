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
 * Requests for quote (owner 2026-12-11, piece E). An RFQ (RFQ-1001) lists what is wanted (parts in their buy unit,
 * typed-in items, and jobs' requirements, combined one line per part like a PO) and the suppliers asked. Draft: lines
 * and suppliers are edited, each supplier gets a printed copy. Sent: each supplier's prices and lead times are typed in
 * as they reply; each line goes to the supplier chosen for it (the lowest price unless one is picked); "Create purchase
 * orders" makes one draft PO per chosen supplier at the quoted prices, with the jobs' portions. Admin and Office.
 */

type Ctx = Pick<AuthContext, "companyId" | "userId" | "role"> & { userName?: string };
const CAN_USE = ["ADMIN", "OFFICE"] as const;
const WORKABLE = ["OPEN", "IN_PROGRESS", "COMPLETE"] as const;
const FIRST_RFQ_NUMBER = 1001;
const ZERO = new Prisma.Decimal(0);

export const rfqNumberLabel = (n: number) => `RFQ-${n}`;
export const RFQ_STATUS_LABELS: Record<RfqStatus, string> = { DRAFT: "Draft", SENT: "Sent", CLOSED: "Closed", CANCELLED: "Cancelled" };

const blank = (v: unknown) => (typeof v === "string" && v.trim() ? v : undefined);
const optionalDate = (label: string) => z.string().optional().transform(blank).pipe(dateField(label).optional());
const positive = (label: string, places: number) =>
  decimalField(label, { places, max: 99_999_999 }).refine((v) => Number(v) > 0, { error: "Must be more than 0." });

// ---------- the RFQ ----------

export const rfqSchema = z.object({
  supplierId: optionalText(100),
  respondBy: optionalDate("respond-by date"),
  notes: optionalText(2000),
});

export async function createRfq(ctx: Ctx, input: z.input<typeof rfqSchema> = {}) {
  requireRole(ctx, ...CAN_USE);
  const data = rfqSchema.parse(input);
  const db = tenantDb(ctx.companyId);
  if (data.supplierId) await activeSupplier(ctx, data.supplierId);
  return withNextNumber(
    async () => (await db.rfq.findFirst({ orderBy: { number: "desc" }, select: { number: true } }))?.number,
    FIRST_RFQ_NUMBER,
    (number) =>
      db.$transaction(async (tx) => {
        const rfq = await tx.rfq.create({
          data: { companyId: ctx.companyId, number, respondBy: data.respondBy, notes: data.notes, createdByName: ctx.userName },
        });
        if (data.supplierId) await tx.rfqSupplier.create({ data: { companyId: ctx.companyId, rfqId: rfq.id, supplierId: data.supplierId } });
        return rfq;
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
      allowed.length === 1 && allowed[0] === "DRAFT"
        ? "Only a draft RFQ can be changed. Use “Back to draft” first."
        : allowed.length === 1 && allowed[0] === "SENT"
          ? rfq.status === "DRAFT" ? "Mark the RFQ as sent first." : "This RFQ is finished."
          : "This RFQ is finished.",
    );
  }
  return rfq;
}

export const rfqDetailsSchema = z.object({ respondBy: optionalDate("respond-by date"), notes: optionalText(2000) });

export async function updateRfq(ctx: Ctx, id: string, input: z.input<typeof rfqDetailsSchema>) {
  const data = rfqDetailsSchema.parse(input);
  await findRfq(ctx, id, ["DRAFT", "SENT"]);
  await tenantDb(ctx.companyId).rfq.update({ where: { id }, data });
}

export async function setRfqStatus(ctx: Ctx, id: string, to: "SENT" | "DRAFT" | "CANCELLED" | "CLOSED") {
  const rfq = await findRfq(ctx, id);
  const db = tenantDb(ctx.companyId);
  if (to === "CLOSED") {
    // By hand: e.g. an RFQ asked only for estimating prices, once the replies are in.
    if (rfq.status !== "SENT") throw new UserFacingError("Only a sent RFQ can be closed.");
    await db.rfq.update({ where: { id }, data: { status: "CLOSED" } });
  } else if (to === "SENT" && rfq.status === "CLOSED") {
    await db.rfq.update({ where: { id }, data: { status: "SENT" } });
  } else if (to === "SENT") {
    if (rfq.status !== "DRAFT") throw new UserFacingError("Only a draft RFQ can be sent.");
    const [lines, suppliers] = await Promise.all([db.rfqLine.count({ where: { rfqId: id } }), db.rfqSupplier.count({ where: { rfqId: id } })]);
    if (lines === 0) throw new UserFacingError("Add at least one line first.");
    if (suppliers === 0) throw new UserFacingError("Add at least one supplier to ask first.");
    await db.rfq.update({ where: { id }, data: { status: "SENT", sentAt: new Date() } });
  } else if (to === "DRAFT") {
    if (rfq.status !== "SENT") throw new UserFacingError("Only a sent RFQ can go back to draft.");
    const priced = await db.rfqQuote.count({ where: { line: { rfqId: id }, unitPrice: { not: null } } });
    if (priced > 0) throw new UserFacingError("Prices have been entered; clear them first or keep it sent.");
    await db.rfq.update({ where: { id }, data: { status: "DRAFT" } });
  } else {
    if (rfq.status !== "DRAFT" && rfq.status !== "SENT") throw new UserFacingError("This RFQ is finished.");
    await db.rfq.update({ where: { id }, data: { status: "CANCELLED" } });
  }
}

// ---------- suppliers asked ----------

export async function addRfqSupplier(ctx: Ctx, id: string, supplierId: string) {
  await findRfq(ctx, id, ["DRAFT", "SENT"]);
  if (!supplierId) throw new UserFacingError("Choose a supplier.");
  await activeSupplier(ctx, supplierId);
  const db = tenantDb(ctx.companyId);
  if (await db.rfqSupplier.findFirst({ where: { rfqId: id, supplierId } })) throw new UserFacingError("That supplier is already on this RFQ.");
  return db.rfqSupplier.create({ data: { companyId: ctx.companyId, rfqId: id, supplierId } });
}

export async function removeRfqSupplier(ctx: Ctx, id: string, rfqSupplierId: string) {
  await findRfq(ctx, id, ["DRAFT", "SENT"]);
  const db = tenantDb(ctx.companyId);
  const rs = await db.rfqSupplier.findFirst({ where: { id: rfqSupplierId, rfqId: id } });
  if (!rs) throw new UserFacingError("Supplier not found on this RFQ.");
  await db.$transaction(async (tx) => {
    await tx.rfqLine.updateMany({ where: { companyId: ctx.companyId, rfqId: id, awardedSupplierId: rs.id }, data: { awardedSupplierId: null } });
    await tx.rfqQuote.deleteMany({ where: { companyId: ctx.companyId, rfqSupplierId: rs.id } });
    await tx.rfqSupplier.delete({ where: { id: rs.id } });
  });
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

async function draftLine(ctx: Ctx, lineId: string) {
  requireRole(ctx, ...CAN_USE);
  const line = await tenantDb(ctx.companyId).rfqLine.findFirst({ where: { id: lineId }, include: { rfq: true } });
  if (!line) throw new UserFacingError("Line not found.");
  if (line.rfq.status !== "DRAFT") throw new UserFacingError("Only a draft RFQ can be changed. Use “Back to draft” first.");
  return line;
}

export const rfqLineUpdateSchema = z.object({ quantity: positive("quantity", 4), note: optionalText(300) });

export async function updateRfqLine(ctx: Ctx, lineId: string, input: z.input<typeof rfqLineUpdateSchema>) {
  const data = rfqLineUpdateSchema.parse(input);
  await draftLine(ctx, lineId);
  await tenantDb(ctx.companyId).rfqLine.update({ where: { id: lineId }, data });
}

export async function removeRfqLine(ctx: Ctx, lineId: string) {
  const line = await draftLine(ctx, lineId);
  await tenantDb(ctx.companyId).rfqLine.delete({ where: { id: lineId } });
  return line.rfqId;
}

// ---------- replies ----------

const priceRow = z.object({
  lineId: z.string(),
  unitPrice: z.string().optional().transform(blank).pipe(decimalField("price", { places: 4, max: 99_999_999 }).optional()),
  leadDays: z
    .string()
    .optional()
    .transform(blank)
    .pipe(z.string().regex(/^\d{1,3}$/, { error: "Lead time: whole days, 0 to 999." }).optional()),
  note: optionalText(200),
});

/** A supplier's reply: price per the line's unit (blank = no quote), lead time in days, a note. */
export async function saveSupplierPrices(ctx: Ctx, id: string, rfqSupplierId: string, rows: z.input<typeof priceRow>[]) {
  await findRfq(ctx, id, ["SENT"]);
  const db = tenantDb(ctx.companyId);
  const rs = await db.rfqSupplier.findFirst({ where: { id: rfqSupplierId, rfqId: id } });
  if (!rs) throw new UserFacingError("Supplier not found on this RFQ.");
  const parsed = rows.map((r) => priceRow.parse(r));
  const lines = await db.rfqLine.findMany({ where: { rfqId: id }, select: { id: true } });
  const ids = new Set(lines.map((l) => l.id));
  if (parsed.some((r) => !ids.has(r.lineId))) throw new UserFacingError("Line not found.");
  await db.$transaction(async (tx) => {
    for (const r of parsed) {
      const data = { unitPrice: r.unitPrice ?? null, leadDays: r.leadDays ? Number(r.leadDays) : null, note: r.note };
      const existing = await tx.rfqQuote.findFirst({ where: { companyId: ctx.companyId, rfqLineId: r.lineId, rfqSupplierId } });
      if (existing) await tx.rfqQuote.update({ where: { id: existing.id }, data });
      else if (data.unitPrice !== null || data.leadDays !== null || data.note) {
        await tx.rfqQuote.create({ data: { companyId: ctx.companyId, rfqLineId: r.lineId, rfqSupplierId, ...data } });
      }
    }
  });
}

/** Chooses the supplier for a line ("" = the lowest price). */
export async function awardRfqLine(ctx: Ctx, lineId: string, rfqSupplierId: string) {
  requireRole(ctx, ...CAN_USE);
  const db = tenantDb(ctx.companyId);
  const line = await db.rfqLine.findFirst({ where: { id: lineId }, include: { rfq: true } });
  if (!line) throw new UserFacingError("Line not found.");
  if (line.rfq.status !== "SENT") throw new UserFacingError("Choose suppliers once the RFQ is sent.");
  if (rfqSupplierId) {
    const q = await db.rfqQuote.findFirst({ where: { rfqLineId: lineId, rfqSupplierId, unitPrice: { not: null } } });
    if (!q) throw new UserFacingError("That supplier hasn't given a price for this line.");
  }
  await db.rfqLine.update({ where: { id: lineId }, data: { awardedSupplierId: rfqSupplierId || null } });
}

type QuoteLike = { rfqSupplierId: string; unitPrice: Prisma.Decimal | null; leadDays: number | null };

/** The quote a line goes to: the one chosen, else the lowest price (then the shortest lead time, then the first asked). */
function chosenQuote<T extends QuoteLike>(awardedSupplierId: string | null, quotes: T[], order: string[]) {
  const priced = quotes.filter((q) => q.unitPrice !== null);
  if (awardedSupplierId) return priced.find((q) => q.rfqSupplierId === awardedSupplierId) ?? null;
  return (
    [...priced].sort(
      (a, b) =>
        a.unitPrice!.cmp(b.unitPrice!) ||
        (a.leadDays ?? 9999) - (b.leadDays ?? 9999) ||
        order.indexOf(a.rfqSupplierId) - order.indexOf(b.rfqSupplierId),
    )[0] ?? null
  );
}

const liveOnPo = (l: { poLine: { purchaseOrder: { status: string } } | null }) => !!l.poLine && l.poLine.purchaseOrder.status !== "CANCELLED";

/**
 * Makes draft purchase orders from the replies: each line not yet on a PO goes to its chosen supplier at the quoted
 * price; one PO per supplier. Lines with no price are left. The jobs' portions come along (as much as each job still
 * needs bought). Once every line is on a PO the RFQ is closed. Returns the new POs.
 */
export async function createPosFromRfq(ctx: Ctx, id: string) {
  const rfq = await findRfq(ctx, id, ["SENT"]);
  const db = tenantDb(ctx.companyId);
  const [suppliers, lines] = await Promise.all([
    db.rfqSupplier.findMany({ where: { rfqId: id }, include: { supplier: true }, orderBy: { createdAt: "asc" } }),
    db.rfqLine.findMany({
      where: { rfqId: id },
      include: { quotes: true, poLine: { include: { purchaseOrder: { select: { status: true } } } }, requirements: true },
      orderBy: { sequence: "asc" },
    }),
  ]);
  const order = suppliers.map((s) => s.id);
  const bySupplier = new Map<string, { line: (typeof lines)[number]; price: Prisma.Decimal }[]>();
  for (const line of lines) {
    if (line.quoteId || liveOnPo(line)) continue;
    const q = chosenQuote(line.awardedSupplierId, line.quotes, order);
    if (!q) continue;
    bySupplier.set(q.rfqSupplierId, [...(bySupplier.get(q.rfqSupplierId) ?? []), { line, price: q.unitPrice! }]);
  }
  if (lines.every((l) => l.quoteId)) {
    throw new UserFacingError("Every line on this RFQ is a price for a quote; those aren't ordered from here. Use “Close RFQ” when you're done.");
  }
  if (bySupplier.size === 0) throw new UserFacingError("No line has a price yet: enter the suppliers' prices first.");
  for (const rsId of bySupplier.keys()) {
    const s = suppliers.find((x) => x.id === rsId)!.supplier;
    if (!s.active) throw new UserFacingError(`${s.name} is archived.`);
  }
  const made: { id: string; label: string; supplier: string }[] = [];
  for (const [rsId, items] of bySupplier) {
    const supplier = suppliers.find((x) => x.id === rsId)!.supplier;
    const po = await withNextNumber(
      async () => (await db.purchaseOrder.findFirst({ orderBy: { number: "desc" }, select: { number: true } }))?.number,
      FIRST_PO_NUMBER,
      (number) =>
        db.$transaction(async (tx) => {
          const po = await tx.purchaseOrder.create({
            data: { companyId: ctx.companyId, number, supplierId: supplier.id, notes: `From ${rfqNumberLabel(rfq.number)}` },
          });
          let sequence = 0;
          for (const { line, price } of items) {
            sequence += 10;
            const poLine = await tx.purchaseOrderLine.create({
              data: {
                companyId: ctx.companyId, purchaseOrderId: po.id, sequence, partId: line.partId, description: line.description,
                quantity: line.quantity, unit: line.unit, stockFactor: line.stockFactor, unitPrice: price,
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
          return po;
        }),
    );
    made.push({ id: po.id, label: poNumberLabel(po.number), supplier: supplier.name });
  }
  const left = await db.rfqLine.findMany({ where: { rfqId: id }, include: { poLine: { include: { purchaseOrder: { select: { status: true } } } } } });
  if (left.filter((l) => !l.quoteId).every(liveOnPo)) await db.rfq.update({ where: { id }, data: { status: "CLOSED" } });
  return made;
}

// ---------- reading ----------

export async function listRfqs(ctx: Ctx, opts: { status?: RfqStatus | "OPEN"; supplierId?: string; search?: string } = {}) {
  requireRole(ctx, ...CAN_USE);
  const rows = await tenantDb(ctx.companyId).rfq.findMany({
    where: {
      ...(opts.status === "OPEN" ? { status: { in: ["DRAFT", "SENT"] as RfqStatus[] } } : opts.status ? { status: opts.status } : {}),
      ...(opts.supplierId ? { suppliers: { some: { supplierId: opts.supplierId } } } : {}),
    },
    include: { suppliers: { include: { supplier: { select: { name: true } } }, orderBy: { createdAt: "asc" } }, lines: { select: { description: true } } },
    orderBy: { number: "desc" },
    take: 500,
  });
  const words = (opts.search ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  return rows
    .map((r) => ({
      id: r.id,
      label: rfqNumberLabel(r.number),
      status: r.status,
      respondBy: r.respondBy,
      sentAt: r.sentAt,
      suppliers: r.suppliers.map((s) => s.supplier.name),
      lines: r.lines.length,
      items: r.lines.map((l) => l.description),
    }))
    .filter((r) => {
      const text = [r.label, ...r.suppliers, ...r.items].join(" ").toLowerCase();
      return words.every((w) => text.includes(w));
    });
}

export async function getRfq(ctx: Ctx, id: string) {
  requireRole(ctx, ...CAN_USE);
  const r = await tenantDb(ctx.companyId).rfq.findFirst({
    where: { id },
    include: {
      suppliers: {
        orderBy: { createdAt: "asc" },
        include: { supplier: { include: { contacts: { where: { isPrimary: true }, select: { name: true, email: true, phone: true } } } } },
      },
      lines: {
        orderBy: { sequence: "asc" },
        include: {
          part: { select: { id: true, stockUnit: true } },
          quotes: true,
          poLine: { include: { purchaseOrder: { select: { id: true, number: true, status: true, supplier: { select: { name: true } } } } } },
          requirements: { include: { requirement: { include: { job: { select: { id: true, number: true, subNumber: true, dueDate: true } } } } } },
          quote: { select: { id: true, number: true, status: true } },
        },
      },
    },
  });
  if (!r) throw new UserFacingError("RFQ not found.");
  const order = r.suppliers.map((s) => s.id);
  return {
    id: r.id,
    number: r.number,
    label: rfqNumberLabel(r.number),
    status: r.status,
    respondBy: r.respondBy,
    notes: r.notes,
    sentAt: r.sentAt,
    createdByName: r.createdByName,
    createdAt: r.createdAt,
    suppliers: r.suppliers.map((s) => ({
      id: s.id,
      supplierId: s.supplierId,
      name: s.supplier.name,
      contact: s.supplier.contacts[0] ?? null,
      email: s.supplier.contacts[0]?.email ?? s.supplier.email,
      phone: s.supplier.contacts[0]?.phone ?? s.supplier.phone,
      address: [s.supplier.addressLine1, s.supplier.addressLine2, [s.supplier.city, s.supplier.state, s.supplier.postalCode].filter(Boolean).join(" ")].filter(Boolean),
    })),
    lines: r.lines.map((l) => {
      const chosen = chosenQuote(l.awardedSupplierId, l.quotes, order);
      const prices = l.quotes.filter((q) => q.unitPrice !== null).map((q) => q.unitPrice!);
      const lowest = prices.length ? prices.reduce((a, b) => (b.lt(a) ? b : a)) : null;
      return {
        id: l.id,
        sequence: l.sequence,
        partId: l.partId,
        description: l.description,
        quantity: formatQty(l.quantity),
        unit: l.unit,
        stockPerUnit: l.part && !l.stockFactor.eq(1) ? `${formatQty(l.stockFactor)} ${l.part.stockUnit}` : null,
        note: l.note,
        awardedSupplierId: l.awardedSupplierId,
        chosenSupplierId: chosen?.rfqSupplierId ?? null,
        forJobs: l.requirements.map((x) => ({
          jobId: x.requirement.job.id,
          label: jobNumberLabel(x.requirement.job.number, x.requirement.job.subNumber),
          dueDate: x.requirement.job.dueDate,
          quantity: formatQty(roundQty(x.quantity.div(l.stockFactor))),
        })),
        quotes: Object.fromEntries(
          l.quotes.map((q) => [
            q.rfqSupplierId,
            {
              unitPrice: q.unitPrice ? formatQty(q.unitPrice) : "",
              leadDays: q.leadDays === null ? "" : String(q.leadDays),
              note: q.note ?? "",
              total: q.unitPrice ? q.unitPrice.mul(l.quantity).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP).toFixed(2) : null,
              lowest: !!q.unitPrice && !!lowest && q.unitPrice.eq(lowest),
            },
          ]),
        ) as Record<string, { unitPrice: string; leadDays: string; note: string; total: string | null; lowest: boolean }>,
        forQuote: l.quote
          ? { id: l.quote.id, label: quoteNumberLabel(l.quote.number), draft: l.quote.status === "DRAFT", what: l.quoteMaterialId ? "material" : "outside service" }
          : null,
        po: liveOnPo(l) ? { id: l.poLine!.purchaseOrder.id, label: poNumberLabel(l.poLine!.purchaseOrder.number), supplier: l.poLine!.purchaseOrder.supplier.name } : null,
      };
    }),
  };
}

export type RfqView = Awaited<ReturnType<typeof getRfq>>;

/** Open RFQs a requirement is on (for the requirements list and search). */
export async function rfqsForRequirements(ctx: Ctx) {
  requireRole(ctx, ...CAN_USE);
  const links = await tenantDb(ctx.companyId).rfqLineRequirement.findMany({
    where: { line: { rfq: { status: { in: ["DRAFT", "SENT"] } } } },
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
  /** An existing draft RFQ to add to; blank = start a new one. */
  rfqId: optionalText(100),
  supplierIds: z.array(z.string().min(1)).default([]),
  quantity: positive("quantity", 4),
  respondBy: optionalDate("respond-by date"),
  note: optionalText(300),
});

/**
 * "Ask for prices" on a draft quote's material or outside service: adds a line for it to a new RFQ (or a draft one),
 * with the suppliers ticked. The line keeps its link to the quote row so the chosen price can be brought back.
 */
export async function askSuppliersFromQuote(ctx: Ctx, kind: QuoteRowKind, rowId: string, input: z.input<typeof askFromQuoteSchema>) {
  const data = askFromQuoteSchema.parse(input);
  const row = await quoteRowForRfq(ctx, kind, rowId);
  const supplierIds = [...new Set(data.supplierIds)];
  for (const sid of supplierIds) await activeSupplier(ctx, sid);
  const db = tenantDb(ctx.companyId);
  let rfqId: string;
  if (data.rfqId) {
    rfqId = (await findRfq(ctx, data.rfqId, ["DRAFT"])).id;
  } else {
    if (supplierIds.length === 0) throw new UserFacingError("Tick at least one supplier to ask.");
    rfqId = (await createRfq(ctx, { respondBy: data.respondBy ? data.respondBy.toISOString().slice(0, 10) : undefined })).id;
  }
  const sequence = await nextSequence(ctx, rfqId);
  await db.$transaction(async (tx) => {
    const asked = new Set((await tx.rfqSupplier.findMany({ where: { companyId: ctx.companyId, rfqId }, select: { supplierId: true } })).map((s) => s.supplierId));
    for (const sid of supplierIds) {
      if (!asked.has(sid)) await tx.rfqSupplier.create({ data: { companyId: ctx.companyId, rfqId, supplierId: sid } });
    }
    await tx.rfqLine.create({
      data: {
        companyId: ctx.companyId, rfqId, sequence, partId: row.partId, description: row.description, quantity: data.quantity,
        unit: row.unit, stockFactor: row.stockFactor, note: data.note ?? row.note, quoteId: row.quoteId,
        quoteMaterialId: kind === "material" ? rowId : null, quoteOutsideId: kind === "outside" ? rowId : null,
      },
    });
  });
  const rfq = await db.rfq.findFirst({ where: { id: rfqId }, select: { id: true, number: true } });
  return { id: rfq!.id, label: rfqNumberLabel(rfq!.number) };
}

/** Draft RFQs a quote row can be added to. */
export async function draftRfqs(ctx: Ctx) {
  requireRole(ctx, ...CAN_USE);
  const rows = await tenantDb(ctx.companyId).rfq.findMany({
    where: { status: "DRAFT" },
    include: { suppliers: { include: { supplier: { select: { name: true } } }, orderBy: { createdAt: "asc" } } },
    orderBy: { number: "desc" },
    take: 50,
  });
  return rows.map((r) => ({ id: r.id, label: rfqNumberLabel(r.number), suppliers: r.suppliers.map((s) => s.supplier.name) }));
}

export type QuoteRowRfq = {
  rfqId: string;
  rfqLineId: string;
  label: string;
  status: RfqStatus;
  asked: number;
  priced: number;
  /** The chosen (or lowest) price, converted to the quote row's unit (stock unit for parts; per piece for services). */
  best: { supplier: string; price: string; perQuoteUnit: string; unit: string; leadDays: number | null } | null;
};

/** The RFQs asked from a quote's rows (cancelled ones left out), keyed by the material or outside-service id. */
export async function rfqsForQuote(ctx: Ctx, quoteId: string) {
  requireRole(ctx, ...CAN_USE);
  const lines = await tenantDb(ctx.companyId).rfqLine.findMany({
    where: { quoteId, rfq: { status: { not: "CANCELLED" } } },
    include: { quotes: true, rfq: { include: { suppliers: { include: { supplier: { select: { name: true } } }, orderBy: { createdAt: "asc" } } } } },
    orderBy: { createdAt: "asc" },
  });
  const out = new Map<string, QuoteRowRfq[]>();
  for (const l of lines) {
    const key = l.quoteMaterialId ?? l.quoteOutsideId;
    if (!key) continue;
    const order = l.rfq.suppliers.map((s) => s.id);
    const chosen = chosenQuote(l.awardedSupplierId, l.quotes, order);
    const name = (rsId: string) => l.rfq.suppliers.find((s) => s.id === rsId)?.supplier.name ?? "";
    out.set(key, [
      ...(out.get(key) ?? []),
      {
        rfqId: l.rfqId,
        rfqLineId: l.id,
        label: rfqNumberLabel(l.rfq.number),
        status: l.rfq.status,
        asked: l.rfq.suppliers.length,
        priced: l.quotes.filter((q) => q.unitPrice !== null).length,
        best: chosen
          ? {
              supplier: name(chosen.rfqSupplierId),
              price: formatQty(chosen.unitPrice!),
              perQuoteUnit: formatQty(perQuoteUnit(chosen.unitPrice!, l.stockFactor)),
              unit: l.unit,
              leadDays: chosen.leadDays,
            }
          : null,
      },
    ]);
  }
  return out;
}

const perQuoteUnit = (price: Prisma.Decimal, stockFactor: Prisma.Decimal) =>
  price.div(stockFactor).toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP);

/**
 * Brings an RFQ line's chosen price (the supplier picked, else the lowest) back onto its draft quote: a material's unit
 * cost (per stock unit: price ÷ stock units per buy unit) or an outside service's cost per piece, with the supplier as
 * its vendor. Returns what was set.
 */
export async function usePriceOnQuote(ctx: Ctx, rfqLineId: string) {
  requireRole(ctx, ...CAN_USE);
  const db = tenantDb(ctx.companyId);
  const line = await db.rfqLine.findFirst({
    where: { id: rfqLineId },
    include: { quotes: true, rfq: { include: { suppliers: { include: { supplier: { select: { name: true } } }, orderBy: { createdAt: "asc" } } } } },
  });
  if (!line) throw new UserFacingError("Line not found.");
  if (!line.quoteId || (!line.quoteMaterialId && !line.quoteOutsideId)) throw new UserFacingError("This line wasn't asked for a quote.");
  if (line.rfq.status === "CANCELLED") throw new UserFacingError("This RFQ is cancelled.");
  const chosen = chosenQuote(line.awardedSupplierId, line.quotes, line.rfq.suppliers.map((s) => s.id));
  if (!chosen) throw new UserFacingError("No supplier has given a price for this line yet.");
  const supplier = line.rfq.suppliers.find((s) => s.id === chosen.rfqSupplierId)!.supplier.name;
  const price = perQuoteUnit(chosen.unitPrice!, line.stockFactor);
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
