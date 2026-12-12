import { z } from "zod";
import { Prisma, type PurchaseOrderStatus } from "@/generated/prisma/client";
import { tenantDb } from "../db/tenant";
import { requireRole } from "../auth/permissions";
import type { AuthContext } from "../auth/sessions";
import { UserFacingError } from "./errors";
import { dateField, decimalField, optionalText } from "./validation";
import { withNextNumber } from "./numbering";
import { getValuation, receiveInTx, takeInTx, type Tx } from "./inventory";
import { roundCost, roundQty } from "./inventory-math";
import { assertUsableRevision, createPart, partLabel } from "./parts";
import { ZodError } from "zod";
import { UNITS } from "@/lib/units";
import { jobNumberLabel } from "./jobs";
import { formatQty } from "@/lib/quantity";
import { todayIn } from "@/lib/dates";

/**
 * Purchase orders (PO-1001, ...): Draft → Ordered → Partly received → Received, or closed short /
 * cancelled. Lines are parts (received into stock as a lot with its lot/heat number) or anything
 * typed in. A line can be split between jobs (received straight onto them) and stock. Admin and Office.
 */

type Ctx = Pick<AuthContext, "companyId" | "userId" | "role"> & { userName?: string; timeZone?: string };
const CAN_USE = ["ADMIN", "OFFICE"] as const;
export const FIRST_PO_NUMBER = 1001;

export const poNumberLabel = (n: number) => `PO-${n}`;

export const PO_STATUS_LABELS: Record<PurchaseOrderStatus, string> = {
  DRAFT: "Draft",
  ORDERED: "Ordered",
  PARTIAL: "Partly received",
  RECEIVED: "Received",
  CLOSED: "Closed short",
  CANCELLED: "Cancelled",
};

const optionalDate = (label: string) =>
  z
    .string()
    .optional()
    .transform((v) => (v && v.trim() ? v : undefined))
    .pipe(dateField(label).optional());

const cents = (d: Prisma.Decimal) => d.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

// ---------- the order ----------

export const poSchema = z.object({
  supplierId: z.string({ error: "Choose a supplier." }).min(1, { error: "Choose a supplier." }),
  dueDate: optionalDate("due date"),
  notes: optionalText(2000),
});

export async function createPurchaseOrder(ctx: Ctx, input: z.input<typeof poSchema>) {
  requireRole(ctx, ...CAN_USE);
  const data = poSchema.parse(input);
  const db = tenantDb(ctx.companyId);
  const supplier = await db.supplier.findFirst({ where: { id: data.supplierId } });
  if (!supplier) throw new UserFacingError("Supplier not found.");
  if (!supplier.active) throw new UserFacingError("That supplier is archived.");
  return withNextNumber(
    async () => (await db.purchaseOrder.findFirst({ orderBy: { number: "desc" }, select: { number: true } }))?.number,
    FIRST_PO_NUMBER,
    (number) => db.purchaseOrder.create({ data: { ...data, number, companyId: ctx.companyId } }),
  );
}

async function findPo(ctx: Ctx, id: string) {
  requireRole(ctx, ...CAN_USE);
  const po = await tenantDb(ctx.companyId).purchaseOrder.findFirst({ where: { id } });
  if (!po) throw new UserFacingError("Purchase order not found.");
  return po;
}

async function draftPo(ctx: Ctx, id: string) {
  const po = await findPo(ctx, id);
  if (po.status !== "DRAFT") throw new UserFacingError("Only draft purchase orders can be changed.");
  return po;
}

export const poDetailsSchema = z.object({ dueDate: optionalDate("due date"), notes: optionalText(2000) });

export async function updatePurchaseOrder(ctx: Ctx, id: string, input: z.input<typeof poDetailsSchema>) {
  const data = poDetailsSchema.parse(input);
  const po = await findPo(ctx, id);
  if (po.status === "CANCELLED" || po.status === "CLOSED" || po.status === "RECEIVED") {
    throw new UserFacingError("This purchase order is finished.");
  }
  await tenantDb(ctx.companyId).purchaseOrder.update({ where: { id }, data: { dueDate: data.dueDate ?? null, notes: data.notes } });
}

/** Draft → Ordered (it has been sent to the supplier). */
export async function markOrdered(ctx: Ctx, id: string) {
  await draftPo(ctx, id);
  const db = tenantDb(ctx.companyId);
  if ((await db.purchaseOrderLine.count({ where: { purchaseOrderId: id } })) === 0) {
    throw new UserFacingError("Add at least one line first.");
  }
  await db.purchaseOrder.update({ where: { id }, data: { status: "ORDERED", orderedAt: new Date() } });
}

/** Back to draft to change it (only before anything has been received). */
export async function reopenAsDraft(ctx: Ctx, id: string) {
  const po = await findPo(ctx, id);
  if (po.status !== "ORDERED") throw new UserFacingError("Only an ordered purchase order with nothing received can go back to draft.");
  await tenantDb(ctx.companyId).purchaseOrder.update({ where: { id }, data: { status: "DRAFT" } });
}

export async function cancelPurchaseOrder(ctx: Ctx, id: string) {
  const po = await findPo(ctx, id);
  if (po.status !== "DRAFT" && po.status !== "ORDERED") {
    throw new UserFacingError("Something has been received; close it short instead.");
  }
  await tenantDb(ctx.companyId).purchaseOrder.update({ where: { id }, data: { status: "CANCELLED" } });
}

/** The rest isn't coming. */
export async function closeShort(ctx: Ctx, id: string) {
  const po = await findPo(ctx, id);
  if (po.status !== "PARTIAL" && po.status !== "ORDERED") throw new UserFacingError("Only an open order can be closed.");
  await tenantDb(ctx.companyId).purchaseOrder.update({ where: { id }, data: { status: "CLOSED" } });
}

// ---------- lines ----------

const positive = (label: string, places: number) =>
  decimalField(label, { places, max: 99_999_999 }).refine((v) => Number(v) > 0, { error: "Must be more than 0." });

export const poLineSchema = z
  .object({
    partId: optionalText(100),
    description: optionalText(300),
    quantity: positive("quantity", 4),
    unit: optionalText(20),
    /** Blank on a part line = the part's current cost. */
    unitPrice: z
      .string()
      .optional()
      .transform((v) => (v && v.trim() ? v : undefined))
      .pipe(decimalField("price", { places: 4, max: 99_999_999 }).optional()),
    jobId: optionalText(100),
    /** How much of the line is for that job, in the line's unit; blank = all of it. The rest goes to stock. */
    jobQuantity: z
      .string()
      .optional()
      .transform((v) => (v && v.trim() ? v : undefined))
      .pipe(positive("quantity for the job", 4).optional()),
    dueDate: optionalDate("due date"),
  })
  .superRefine((l, ctx) => {
    if (!l.partId && !l.description) ctx.addIssue({ code: "custom", path: ["partId"], message: "Choose a part, or describe what is being bought." });
    if (!l.partId && l.unitPrice === undefined) ctx.addIssue({ code: "custom", path: ["unitPrice"], message: "Enter the price." });
    if (l.jobQuantity !== undefined && !l.jobId) ctx.addIssue({ code: "custom", path: ["jobId"], message: "Choose the job." });
    if (l.jobQuantity !== undefined && Number(l.jobQuantity) > Number(l.quantity)) {
      ctx.addIssue({ code: "custom", path: ["jobQuantity"], message: "More than the line's quantity." });
    }
  });

const WORKABLE_JOB = ["OPEN", "IN_PROGRESS", "COMPLETE"];

async function checkJob(ctx: Ctx, jobId: string) {
  const job = await tenantDb(ctx.companyId).job.findFirst({ where: { id: jobId } });
  if (!job) throw new UserFacingError("Job not found.");
  if (!WORKABLE_JOB.includes(job.status)) throw new UserFacingError("That job is closed.");
  return job;
}

/**
 * Records that part of a line (in stock units) is for a job: against the job's material line for
 * that part and its oldest open requirement for it, when there are ones.
 */
async function allocateInTx(
  tx: Tx,
  companyId: string,
  line: { id: string; partId: string | null },
  jobId: string,
  quantity: Prisma.Decimal,
  link: { jobMaterialId?: string | null; requirementId?: string | null } = {},
) {
  let { jobMaterialId = null, requirementId = null } = link;
  if (line.partId && !jobMaterialId) {
    jobMaterialId =
      (await tx.jobMaterial.findFirst({ where: { companyId, jobId, partId: line.partId }, orderBy: { sequence: "asc" }, select: { id: true } }))?.id ?? null;
  }
  if (line.partId && !requirementId) {
    // The oldest open requirement that isn't fully on order yet.
    const reqs = await tx.jobRequirement.findMany({
      where: { companyId, jobId, partId: line.partId, status: "OPEN" },
      orderBy: { createdAt: "asc" },
      include: { allocations: { include: { line: { select: { purchaseOrder: { select: { status: true } } } } } } },
    });
    requirementId =
      reqs.find((r) => {
        const ordered = r.allocations.reduce((s, a) => {
          const st = a.line.purchaseOrder.status;
          return st === "CANCELLED" ? s : s.add(st === "CLOSED" ? a.quantityReceived : a.quantity);
        }, new Prisma.Decimal(0));
        return ordered.lt(r.quantity);
      })?.id ?? null;
  }
  return tx.poLineAllocation.create({ data: { companyId, poLineId: line.id, jobId, jobMaterialId, requirementId, quantity } });
}

/**
 * A one-off item typed onto a PO (tooling, a special fastener). With `addToPartMaster` it also becomes a purchased part
 * (part number required; unit from the unit list; cost = the price) and the line is a stocked part line; without it,
 * it is a typed line that isn't stocked and nothing is added to the part master.
 */
export async function addOneOffPoLine(
  ctx: Ctx,
  poId: string,
  input: z.input<typeof poLineSchema> & { addToPartMaster?: string | boolean; partNumber?: string },
) {
  const { addToPartMaster, partNumber, ...line } = input;
  const data = poLineSchema.parse({ ...line, partId: undefined });
  if (!(addToPartMaster === true || addToPartMaster === "on" || addToPartMaster === "true")) return addPoLine(ctx, poId, { ...line, partId: undefined });
  await draftPo(ctx, poId);
  const issues: z.core.$ZodIssue[] = [];
  const issue = (path: string, message: string) => issues.push({ code: "custom", path: [path], message, input: undefined } as z.core.$ZodIssue);
  if (!partNumber?.trim()) issue("partNumber", "Give it a part number to add it to the part master.");
  if (!data.description) issue("description", "Describe what is being bought.");
  if (data.unitPrice === undefined) issue("unitPrice", "Enter the price; it becomes the part's cost.");
  if (data.unit && !UNITS.some((u) => u.code === data.unit)) issue("unit", "Use a unit from the part master's list (ea, in, ft, lb, …) to add it there.");
  if (issues.length) throw new ZodError(issues);
  const part = await createPart(ctx, {
    type: "PURCHASED",
    partNumber: partNumber!.trim(),
    description: data.description!,
    stockUnit: data.unit || "ea",
    unitCost: data.unitPrice,
  });
  return addPoLine(ctx, poId, { ...line, partId: part.id, description: undefined, unit: undefined });
}

export async function addPoLine(ctx: Ctx, poId: string, input: z.input<typeof poLineSchema>) {
  const data = poLineSchema.parse(input);
  await draftPo(ctx, poId);
  const db = tenantDb(ctx.companyId);
  let fromPart: { description: string; unit: string; stockFactor: Prisma.Decimal; price: Prisma.Decimal | null } | null = null;
  if (data.partId) {
    const part = await db.part.findFirst({ where: { id: data.partId } });
    if (!part) throw new UserFacingError("Part not found.");
    if (!part.active) throw new UserFacingError("That part is archived.");
    await assertUsableRevision(ctx, part);
    fromPart = {
      description: `${partLabel(part)} — ${part.description}`,
      unit: part.buyUnit ?? part.stockUnit,
      stockFactor: part.buyUnit ? part.buyToStockFactor : new Prisma.Decimal(1),
      price: part.unitCost,
    };
  }
  const price = data.unitPrice ?? fromPart?.price?.toString();
  if (price === undefined) throw new UserFacingError("Enter the price; this part has no cost yet.");
  const job = data.jobId ? await checkJob(ctx, data.jobId) : null;
  const stockFactor = fromPart?.stockFactor ?? new Prisma.Decimal(1);
  const last = await db.purchaseOrderLine.findFirst({ where: { purchaseOrderId: poId }, orderBy: { sequence: "desc" }, select: { sequence: true } });
  return db.$transaction(async (tx) => {
    const line = await tx.purchaseOrderLine.create({
      data: {
        companyId: ctx.companyId,
        purchaseOrderId: poId,
        sequence: (last?.sequence ?? 0) + 10,
        partId: data.partId,
        description: fromPart?.description ?? data.description!,
        quantity: data.quantity,
        unit: fromPart?.unit ?? data.unit ?? "ea",
        stockFactor,
        unitPrice: price,
        dueDate: data.dueDate,
      },
    });
    if (job) {
      const forJob = new Prisma.Decimal(data.jobQuantity ?? data.quantity);
      await allocateInTx(tx, ctx.companyId, line, job.id, roundQty(forJob.mul(stockFactor)));
    }
    return line;
  });
}

async function lineOf(ctx: Ctx, lineId: string) {
  requireRole(ctx, ...CAN_USE);
  const line = await tenantDb(ctx.companyId).purchaseOrderLine.findFirst({
    where: { id: lineId },
    include: { purchaseOrder: true, allocations: true },
  });
  if (!line) throw new UserFacingError("Line not found.");
  return line;
}

const allocated = (allocs: { quantity: Prisma.Decimal }[]) => allocs.reduce((s, a) => s.add(a.quantity), new Prisma.Decimal(0));

export const poLineUpdateSchema = z.object({
  quantity: positive("quantity", 4),
  unitPrice: decimalField("price", { places: 4, max: 99_999_999 }),
  /** Left out = unchanged; blank = no date of its own. */
  dueDate: z
    .string()
    .optional()
    .transform((v) => (v === undefined ? undefined : v.trim()))
    .pipe(z.union([z.undefined(), z.literal("").transform(() => null), dateField("due date")])),
  /** Typed-in lines only; left out = unchanged. */
  description: z.string().trim().min(1, { error: "Describe what is being bought." }).max(300).optional(),
});

export async function updatePoLine(ctx: Ctx, lineId: string, input: z.input<typeof poLineUpdateSchema>) {
  const data = poLineUpdateSchema.parse(input);
  const line = await lineOf(ctx, lineId);
  await draftPo(ctx, line.purchaseOrderId);
  const forJobs = allocated(line.allocations);
  if (new Prisma.Decimal(data.quantity).mul(line.stockFactor).lt(forJobs)) {
    throw new UserFacingError(`${formatQty(roundQty(forJobs.div(line.stockFactor)))} ${line.unit} of this line is for jobs; take a job off the line first.`);
  }
  const { dueDate, description, ...rest } = data;
  if (description !== undefined && line.partId) throw new UserFacingError("A part line's description comes from the part.");
  await tenantDb(ctx.companyId).purchaseOrderLine.update({
    where: { id: lineId },
    data: { ...rest, ...(dueDate !== undefined ? { dueDate } : {}), ...(description !== undefined ? { description } : {}) },
  });
  return line.purchaseOrderId;
}

export async function removePoLine(ctx: Ctx, lineId: string) {
  const line = await lineOf(ctx, lineId);
  await draftPo(ctx, line.purchaseOrderId);
  const db = tenantDb(ctx.companyId);
  await db.$transaction(async (tx) => {
    // An RFQ line that became this PO line can be ordered again.
    const fromRfq = await tx.rfqLine.findMany({ where: { companyId: ctx.companyId, poLineId: lineId }, select: { rfqId: true } });
    await tx.rfqLine.updateMany({ where: { companyId: ctx.companyId, poLineId: lineId }, data: { poLineId: null } });
    await tx.rfq.updateMany({ where: { companyId: ctx.companyId, id: { in: fromRfq.map((r) => r.rfqId) }, status: "CLOSED" }, data: { status: "SENT" } });
    await tx.purchaseOrderLine.delete({ where: { id: lineId } });
  });
  return line.purchaseOrderId;
}

// ---------- jobs on a line ----------

export const allocationSchema = z.object({
  jobId: z.string({ error: "Choose the job." }).min(1, { error: "Choose the job." }),
  /** In the line's unit. */
  quantity: positive("quantity", 4),
});

/** Puts part of an open line toward a job (the rest of the line stays for stock). */
export async function addAllocation(ctx: Ctx, lineId: string, input: z.input<typeof allocationSchema>) {
  const data = allocationSchema.parse(input);
  const line = await lineOf(ctx, lineId);
  if (!["DRAFT", "ORDERED", "PARTIAL"].includes(line.purchaseOrder.status)) throw new UserFacingError("This purchase order is finished.");
  const job = await checkJob(ctx, data.jobId);
  const quantity = roundQty(new Prisma.Decimal(data.quantity).mul(line.stockFactor));
  // Free = not yet promised to a job, and still to arrive (what has arrived already went somewhere).
  const total = line.quantity.mul(line.stockFactor);
  const promised = allocated(line.allocations);
  const stillOpen = line.allocations.reduce((s, a) => s.add(Prisma.Decimal.max(a.quantity.sub(a.quantityReceived), 0)), new Prisma.Decimal(0));
  const toArrive = Prisma.Decimal.max(line.quantity.sub(line.quantityReceived), 0).mul(line.stockFactor);
  const free = Prisma.Decimal.min(total.sub(promised), toArrive.sub(stillOpen));
  if (quantity.gt(free)) {
    throw new UserFacingError(`Only ${formatQty(roundQty(Prisma.Decimal.max(free, 0).div(line.stockFactor)))} ${line.unit} of this line is still free for a job.`);
  }
  await tenantDb(ctx.companyId).$transaction((tx) => allocateInTx(tx, ctx.companyId, line, job.id, quantity));
  return line.purchaseOrderId;
}

/** Takes a job off a line (before anything for it has arrived); that part goes to stock instead. */
export async function removeAllocation(ctx: Ctx, allocationId: string) {
  requireRole(ctx, ...CAN_USE);
  const db = tenantDb(ctx.companyId);
  const a = await db.poLineAllocation.findFirst({ where: { id: allocationId }, include: { line: { include: { purchaseOrder: true } } } });
  if (!a) throw new UserFacingError("Not found.");
  if (!["DRAFT", "ORDERED", "PARTIAL"].includes(a.line.purchaseOrder.status)) throw new UserFacingError("This purchase order is finished.");
  if (a.quantityReceived.gt(0)) throw new UserFacingError("Some of it has already been received for the job.");
  await db.poLineAllocation.delete({ where: { id: allocationId } });
  return a.line.purchaseOrderId;
}

// ---------- receiving ----------

export const poReceiptSchema = z.object({
  quantity: positive("quantity", 4),
  /** Blank = the PO price (enter the invoice price if it changed). */
  unitPrice: z
    .string()
    .optional()
    .transform((v) => (v && v.trim() ? v : undefined))
    .pipe(decimalField("price", { places: 4, max: 99_999_999 }).optional()),
  lotNumber: optionalText(60),
  certNote: optionalText(200),
  location: optionalText(60),
  note: optionalText(200),
});

export const receiverSchema = z.object({
  /** The day it arrived; blank = today. */
  receivedAt: optionalDate("date received"),
  packingSlip: optionalText(60),
  notes: optionalText(1000),
});

const FIRST_RECEIVER_NUMBER = 1001;
export const receiverNumberLabel = (n: number) => `RCV-${n}`;

type LineInput = z.input<typeof poReceiptSchema> & { lineId: string };

/**
 * Books a delivery on a numbered receiver (RCV-1001): one supplier delivery against one purchase order, any of its
 * open lines, all at once (or nothing, if a line is wrong). Lines left blank (no quantity) aren't received. Each part
 * line becomes a stock lot (lot/heat number, bin, cert note) at the price paid; what the line buys for jobs goes from
 * that lot onto the jobs, **earliest due date first** (owner 2026-12-11), and the rest stays in stock. The part's cost
 * becomes this latest price. Typed-in lines charge their job portions to the jobs. Receiving more than ordered is
 * allowed (the extra goes to stock). The order's status follows.
 */
export async function receiveDelivery(
  ctx: Ctx,
  poId: string,
  input: z.input<typeof receiverSchema> & { lines: LineInput[] },
) {
  requireRole(ctx, ...CAN_USE);
  const head = receiverSchema.parse(input);
  const po = await findPo(ctx, poId);
  if (po.status !== "ORDERED" && po.status !== "PARTIAL") {
    throw new UserFacingError(po.status === "DRAFT" ? "Mark the order as ordered before receiving." : "This purchase order is finished.");
  }
  const wanted = input.lines.filter((l) => String(l.quantity ?? "").trim() !== "");
  if (wanted.length === 0) throw new UserFacingError("Enter the quantity that came on at least one line.");
  const issues: z.core.$ZodIssue[] = [];
  const parsed = wanted.map((l) => {
    const r = poReceiptSchema.safeParse(l);
    if (!r.success) for (const iss of r.error.issues) issues.push({ ...iss, path: [`${l.lineId}.${String(iss.path[0] ?? "quantity")}`] });
    return { lineId: l.lineId, data: r.success ? r.data : null };
  });
  if (issues.length) throw new ZodError(issues);
  const db = tenantDb(ctx.companyId);
  const lines = await db.purchaseOrderLine.findMany({ where: { purchaseOrderId: po.id, id: { in: parsed.map((p) => p.lineId) } } });
  if (lines.length !== new Set(parsed.map((p) => p.lineId)).size) throw new UserFacingError("Line not found.");
  const today = new Date();
  const todayText = todayIn(ctx.timeZone ?? "UTC", today).toISOString().slice(0, 10); // where the shop is
  if (head.receivedAt && head.receivedAt.toISOString().slice(0, 10) > todayText) throw new UserFacingError("The date received can't be in the future.");
  // Today = now (keeps the order of today's lots); an earlier day = midday that day.
  const receivedAt = !head.receivedAt || head.receivedAt.toISOString().slice(0, 10) === todayText
    ? today
    : new Date(`${head.receivedAt.toISOString().slice(0, 10)}T12:00:00Z`);
  const method = await getValuation(ctx.companyId);

  return withNextNumber(
    async () => (await db.receiver.findFirst({ orderBy: { number: "desc" }, select: { number: true } }))?.number,
    FIRST_RECEIVER_NUMBER,
    (number) =>
      db.$transaction(async (tx) => {
        const receiver = await tx.receiver.create({
          data: {
            companyId: ctx.companyId,
            number,
            purchaseOrderId: po.id,
            supplierId: po.supplierId,
            receivedAt,
            packingSlip: head.packingSlip,
            notes: head.notes,
            byName: ctx.userName,
          },
        });
        for (const { lineId, data } of parsed) {
          const line = lines.find((l) => l.id === lineId)!;
          await receiveLineInTx(tx, ctx, method, { ...line, poNumber: po.number }, data!, receiver.id, receivedAt);
        }
        const all = await tx.purchaseOrderLine.findMany({ where: { purchaseOrderId: po.id, companyId: ctx.companyId } });
        const done = all.every((l) => l.quantityReceived.gte(l.quantity));
        await tx.purchaseOrder.updateMany({ where: { id: po.id, companyId: ctx.companyId }, data: { status: done ? "RECEIVED" : "PARTIAL" } });
        return receiver;
      }),
  );
}

async function receiveLineInTx(
  tx: Tx,
  ctx: Ctx,
  method: Awaited<ReturnType<typeof getValuation>>,
  line: { id: string; partId: string | null; stockFactor: Prisma.Decimal; unitPrice: Prisma.Decimal; unit: string; poNumber: number },
  data: z.output<typeof poReceiptSchema>,
  receiverId: string,
  receivedAt: Date,
) {
  const quantity = new Prisma.Decimal(data.quantity);
  const price = data.unitPrice !== undefined ? new Prisma.Decimal(data.unitPrice) : line.unitPrice;
  const poLabel = poNumberLabel(line.poNumber);
  // The job portions still waiting, earliest due date first; jobs that have closed since get nothing.
  const allocs = await tx.poLineAllocation.findMany({
    where: { companyId: ctx.companyId, poLineId: line.id },
    include: { job: { select: { id: true, number: true, subNumber: true, status: true, dueDate: true } } },
    orderBy: [{ job: { dueDate: "asc" } }, { createdAt: "asc" }],
  });
  const arriving = roundQty(quantity.mul(line.stockFactor)); // stock units
  let left = arriving;
  const fills: { alloc: (typeof allocs)[number]; take: Prisma.Decimal }[] = [];
  for (const a of allocs) {
    const open = a.quantity.sub(a.quantityReceived);
    if (left.lte(0) || open.lte(0) || !WORKABLE_JOB.includes(a.job.status)) continue;
    const take = Prisma.Decimal.min(open, left);
    fills.push({ alloc: a, take });
    left = left.sub(take);
  }

  let lotId: string | null = null;
  let unit = line.unit;
  if (line.partId) {
    const before = await tx.part.findFirst({ where: { id: line.partId, companyId: ctx.companyId }, select: { averageCost: true, onHand: true, stockUnit: true } });
    unit = before?.stockUnit ?? unit;
    const lot = await receiveInTx(tx, ctx, method, line.partId, {
      quantity: arriving.toString(),
      unitCost: roundCost(price.div(line.stockFactor)).toString(),
      lotNumber: data.lotNumber ?? undefined,
      certNote: data.certNote ?? undefined,
      location: data.location ?? undefined,
      note: `${poLabel}${data.note ? ` · ${data.note}` : ""}`,
      receivedAt,
    });
    lotId = lot.id;
    for (const { alloc, take } of fills) {
      const materialId =
        alloc.jobMaterialId ??
        (await tx.jobMaterial.findFirst({ where: { companyId: ctx.companyId, jobId: alloc.jobId, partId: line.partId }, orderBy: { sequence: "asc" }, select: { id: true } }))?.id ??
        null;
      // Charged to the job at the price paid (standard cost: at standard, the difference is variance).
      await takeInTx(tx, ctx, method, line.partId, take, {
        kind: "ISSUE",
        lotId: lot.id,
        jobId: alloc.jobId,
        jobMaterialId: materialId,
        note: `${poLabel} for ${jobNumberLabel(alloc.job.number, alloc.job.subNumber)}`,
        atCost: method === "AVERAGE" ? lot.unitCost : undefined,
      });
      await tx.poLineAllocation.updateMany({
        where: { id: alloc.id, companyId: ctx.companyId },
        data: { quantityReceived: { increment: take }, valueReceived: { increment: roundCost(take.mul(lot.unitCost)) } },
      });
    }
    // Average cost: only what stayed in stock blends into the average (the job portion went
    // straight out at its own price).
    const toJobs = fills.reduce((s, f) => s.add(f.take), new Prisma.Decimal(0));
    if (method === "AVERAGE" && before && toJobs.gt(0)) {
      const had = Prisma.Decimal.max(before.onHand, 0);
      const kept = left;
      const averageCost = had.add(kept).gt(0)
        ? roundCost(had.mul(before.averageCost).add(kept.mul(lot.unitCost)).div(had.add(kept)))
        : before.averageCost;
      await tx.part.updateMany({ where: { id: line.partId, companyId: ctx.companyId }, data: { averageCost } });
    }
    // Latest price paid becomes the part's cost (used for quoting material).
    const part = await tx.part.findFirst({ where: { id: line.partId, companyId: ctx.companyId } });
    if (part && (part.buyUnit ?? part.stockUnit) === line.unit) {
      await tx.part.updateMany({ where: { id: part.id, companyId: ctx.companyId }, data: { unitCost: price } });
    }
  } else {
    // Not stocked: the job portions are charged to the jobs at the price paid.
    for (const { alloc, take } of fills) {
      await tx.poLineAllocation.updateMany({
        where: { id: alloc.id, companyId: ctx.companyId },
        data: { quantityReceived: { increment: take }, valueReceived: { increment: roundCost(take.mul(price)) } },
      });
    }
  }
  const parts = fills.map((f) => `${jobNumberLabel(f.alloc.job.number, f.alloc.job.subNumber)}: ${formatQty(f.take)} ${unit}`);
  if (left.gt(0)) parts.push(`${line.partId ? "Stock" : "Not stocked"}: ${formatQty(left)} ${unit}`);
  await tx.poReceipt.create({
    data: {
      companyId: ctx.companyId, poLineId: line.id, quantity, unitPrice: price, lotId, byName: ctx.userName, note: data.note,
      receiverId, receivedAt, distribution: parts.join(" · "),
    },
  });
  await tx.purchaseOrderLine.updateMany({ where: { id: line.id, companyId: ctx.companyId }, data: { quantityReceived: { increment: quantity } } });
}

/** Receives one line (the PO page and the supplier's Receive material screen): a receiver with that one line. */
export async function receivePoLine(ctx: Ctx, lineId: string, input: z.input<typeof poReceiptSchema>) {
  poReceiptSchema.parse(input); // errors name the form's own fields
  const line = await lineOf(ctx, lineId);
  await receiveDelivery(ctx, line.purchaseOrderId, { lines: [{ ...input, lineId }] });
  return line.purchaseOrderId;
}

// ---------- reading ----------

export async function listPurchaseOrders(ctx: Ctx, opts: { status?: PurchaseOrderStatus | "OPEN"; supplierId?: string; search?: string } = {}) {
  requireRole(ctx, ...CAN_USE);
  const q = opts.search?.trim();
  const asNumber = q ? Number(q.replace(/^po-?/i, "")) : NaN;
  const rows = await tenantDb(ctx.companyId).purchaseOrder.findMany({
    where: {
      ...(opts.status === "OPEN" ? { status: { in: ["DRAFT", "ORDERED", "PARTIAL"] as PurchaseOrderStatus[] } } : opts.status ? { status: opts.status } : {}),
      ...(opts.supplierId ? { supplierId: opts.supplierId } : {}),
      ...(q
        ? {
            OR: [
              { supplier: { name: { contains: q, mode: "insensitive" as const } } },
              { lines: { some: { description: { contains: q, mode: "insensitive" as const } } } },
              ...(Number.isInteger(asNumber) ? [{ number: asNumber }] : []),
            ],
          }
        : {}),
    },
    include: { supplier: { select: { id: true, name: true } }, lines: { select: { quantity: true, unitPrice: true } } },
    orderBy: { number: "desc" },
    take: 500,
  });
  return rows.map((p) => ({
    id: p.id,
    number: p.number,
    supplier: p.supplier,
    status: p.status,
    orderedAt: p.orderedAt,
    dueDate: p.dueDate,
    lines: p.lines.length,
    total: cents(p.lines.reduce((s, l) => s.add(l.quantity.mul(l.unitPrice)), new Prisma.Decimal(0))).toFixed(2),
  }));
}

export async function getPurchaseOrder(ctx: Ctx, id: string) {
  requireRole(ctx, ...CAN_USE);
  const po = await tenantDb(ctx.companyId).purchaseOrder.findFirst({
    where: { id },
    include: {
      supplier: { include: { contacts: { where: { isPrimary: true }, select: { name: true, isPrimary: true } } } },
      lines: {
        orderBy: { sequence: "asc" },
        include: {
          part: { select: { id: true, partNumber: true, revision: true, stockUnit: true } },
          // Shown in the order receiving fills them: earliest due date first.
          allocations: {
            orderBy: [{ job: { dueDate: "asc" } }, { createdAt: "asc" }],
            include: { job: { select: { id: true, number: true, subNumber: true, dueDate: true } } },
          },
          receipts: {
            orderBy: { receivedAt: "asc" },
            include: { lot: { select: { lotNumber: true, location: true } }, receiver: { select: { id: true, number: true } } },
          },
        },
      },
    },
  });
  if (!po) throw new UserFacingError("Purchase order not found.");
  const lines = po.lines.map((l) => {
    const remaining = l.quantity.sub(l.quantityReceived);
    return {
      id: l.id,
      sequence: l.sequence,
      part: l.part,
      description: l.description,
      quantity: formatQty(l.quantity),
      unit: l.unit,
      stockPerUnit: l.part && !l.stockFactor.eq(1) ? `${formatQty(l.stockFactor)} ${l.part.stockUnit}` : null,
      unitPrice: formatQty(l.unitPrice),
      total: cents(l.quantity.mul(l.unitPrice)).toFixed(2),
      received: formatQty(l.quantityReceived),
      remaining: remaining.gt(0) ? formatQty(remaining) : "0",
      /** The parts of the line bought for jobs (in the line's unit); the rest is for stock. */
      forJobs: l.allocations.map((a) => ({
        id: a.id,
        jobId: a.job.id,
        label: jobNumberLabel(a.job.number, a.job.subNumber),
        dueDate: a.job.dueDate,
        quantity: formatQty(roundQty(a.quantity.div(l.stockFactor))),
        received: formatQty(roundQty(a.quantityReceived.div(l.stockFactor))),
      })),
      forStock: (() => {
        const rest = l.quantity.sub(allocated(l.allocations).div(l.stockFactor));
        return rest.gt(0) ? formatQty(roundQty(rest)) : "0";
      })(),
      dueDate: l.dueDate,
      receipts: l.receipts.map((r) => ({
        id: r.id,
        receivedAt: r.receivedAt,
        quantity: formatQty(r.quantity),
        unitPrice: formatQty(r.unitPrice),
        lotNumber: r.lot?.lotNumber ?? null,
        location: r.lot?.location ?? null,
        byName: r.byName,
        note: r.note,
        receiver: r.receiver ? { id: r.receiver.id, label: receiverNumberLabel(r.receiver.number) } : null,
        distribution: r.distribution,
      })),
    };
  });
  return {
    id: po.id,
    number: po.number,
    label: poNumberLabel(po.number),
    status: po.status,
    supplier: po.supplier,
    orderedAt: po.orderedAt,
    dueDate: po.dueDate,
    notes: po.notes,
    createdAt: po.createdAt,
    lines,
    total: cents(po.lines.reduce((s, l) => s.add(l.quantity.mul(l.unitPrice)), new Prisma.Decimal(0))).toFixed(2),
  };
}

export type PurchaseOrderView = Awaited<ReturnType<typeof getPurchaseOrder>>;
