import { z } from "zod";
import { Prisma, type PurchaseOrderStatus } from "@/generated/prisma/client";
import { tenantDb } from "../db/tenant";
import { requireRole } from "../auth/permissions";
import type { AuthContext } from "../auth/sessions";
import { UserFacingError } from "./errors";
import { dateField, decimalField, optionalText } from "./validation";
import { withNextNumber } from "./numbering";
import { getValuation, receiveInTx, takeInTx } from "./inventory";
import { roundCost, roundQty } from "./inventory-math";
import { partLabel } from "./parts";
import { jobNumberLabel } from "./jobs";
import { formatQty } from "@/lib/quantity";

/**
 * Purchase orders (PO-1001, ...): Draft → Ordered → Partly received → Received, or closed short /
 * cancelled. Lines are parts (received into stock as a lot with its lot/heat number) or anything
 * typed in. A line can be bought for a job. Admin and Office.
 */

type Ctx = Pick<AuthContext, "companyId" | "userId" | "role"> & { userName?: string };
const CAN_USE = ["ADMIN", "OFFICE"] as const;
const FIRST_PO_NUMBER = 1001;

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
    dueDate: optionalDate("due date"),
  })
  .superRefine((l, ctx) => {
    if (!l.partId && !l.description) ctx.addIssue({ code: "custom", path: ["partId"], message: "Choose a part, or describe what is being bought." });
    if (!l.partId && l.unitPrice === undefined) ctx.addIssue({ code: "custom", path: ["unitPrice"], message: "Enter the price." });
  });

async function checkJob(ctx: Ctx, jobId: string | null) {
  if (!jobId) return null;
  const job = await tenantDb(ctx.companyId).job.findFirst({ where: { id: jobId } });
  if (!job) throw new UserFacingError("Job not found.");
  if (job.status === "CANCELLED" || job.status === "SHIPPED") throw new UserFacingError("That job is closed.");
  return job.id;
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
    fromPart = {
      description: `${partLabel(part)} — ${part.description}`,
      unit: part.buyUnit ?? part.stockUnit,
      stockFactor: part.buyUnit ? part.buyToStockFactor : new Prisma.Decimal(1),
      price: part.unitCost,
    };
  }
  const price = data.unitPrice ?? fromPart?.price?.toString();
  if (price === undefined) throw new UserFacingError("Enter the price; this part has no cost yet.");
  const jobId = await checkJob(ctx, data.jobId);
  const last = await db.purchaseOrderLine.findFirst({ where: { purchaseOrderId: poId }, orderBy: { sequence: "desc" }, select: { sequence: true } });
  return db.purchaseOrderLine.create({
    data: {
      companyId: ctx.companyId,
      purchaseOrderId: poId,
      sequence: (last?.sequence ?? 0) + 10,
      partId: data.partId,
      description: fromPart?.description ?? data.description!,
      quantity: data.quantity,
      unit: fromPart?.unit ?? data.unit ?? "ea",
      stockFactor: fromPart?.stockFactor ?? 1,
      unitPrice: price,
      jobId,
      dueDate: data.dueDate,
    },
  });
}

async function lineOf(ctx: Ctx, lineId: string) {
  requireRole(ctx, ...CAN_USE);
  const line = await tenantDb(ctx.companyId).purchaseOrderLine.findFirst({ where: { id: lineId }, include: { purchaseOrder: true } });
  if (!line) throw new UserFacingError("Line not found.");
  return line;
}

export const poLineUpdateSchema = z.object({ quantity: positive("quantity", 4), unitPrice: decimalField("price", { places: 4, max: 99_999_999 }) });

export async function updatePoLine(ctx: Ctx, lineId: string, input: z.input<typeof poLineUpdateSchema>) {
  const data = poLineUpdateSchema.parse(input);
  const line = await lineOf(ctx, lineId);
  await draftPo(ctx, line.purchaseOrderId);
  await tenantDb(ctx.companyId).purchaseOrderLine.update({ where: { id: lineId }, data });
  return line.purchaseOrderId;
}

export async function removePoLine(ctx: Ctx, lineId: string) {
  const line = await lineOf(ctx, lineId);
  await draftPo(ctx, line.purchaseOrderId);
  await tenantDb(ctx.companyId).purchaseOrderLine.delete({ where: { id: lineId } });
  return line.purchaseOrderId;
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

/**
 * Receives some or all of a line. Part lines go into stock as a lot (with the lot/heat number)
 * at the price paid, and the part's cost becomes this latest price. Receiving more than ordered
 * is allowed (it happens). The order's status follows.
 */
export async function receivePoLine(ctx: Ctx, lineId: string, input: z.input<typeof poReceiptSchema>) {
  const data = poReceiptSchema.parse(input);
  const line = await lineOf(ctx, lineId);
  const po = line.purchaseOrder;
  if (po.status !== "ORDERED" && po.status !== "PARTIAL") {
    throw new UserFacingError(po.status === "DRAFT" ? "Mark the order as ordered before receiving." : "This purchase order is finished.");
  }
  const method = await getValuation(ctx.companyId);
  const quantity = new Prisma.Decimal(data.quantity);
  const price = data.unitPrice !== undefined ? new Prisma.Decimal(data.unitPrice) : line.unitPrice;
  await tenantDb(ctx.companyId).$transaction(async (tx) => {
    let lotId: string | null = null;
    if (line.partId) {
      const before = await tx.part.findFirst({ where: { id: line.partId, companyId: ctx.companyId }, select: { averageCost: true } });
      const lot = await receiveInTx(tx, ctx, method, line.partId, {
        quantity: roundQty(quantity.mul(line.stockFactor)).toString(),
        unitCost: roundCost(price.div(line.stockFactor)).toString(),
        lotNumber: data.lotNumber ?? undefined,
        certNote: data.certNote ?? undefined,
        location: data.location ?? undefined,
        note: `${poNumberLabel(po.number)}${data.note ? ` · ${data.note}` : ""}`,
      });
      lotId = lot.id;
      // Bought for a job: it goes straight onto that job (against its line for this part, if any).
      if (line.jobId) {
        const job = await tx.job.findFirst({ where: { id: line.jobId, companyId: ctx.companyId } });
        if (job && ["OPEN", "IN_PROGRESS", "COMPLETE"].includes(job.status)) {
          const material = await tx.jobMaterial.findFirst({
            where: { companyId: ctx.companyId, jobId: job.id, partId: line.partId },
            orderBy: { sequence: "asc" },
          });
          // Charged to the job at the price paid (standard cost: at standard, the difference is variance).
          await takeInTx(tx, ctx, method, line.partId, lot.quantityReceived, {
            kind: "ISSUE",
            lotId: lot.id,
            jobId: job.id,
            jobMaterialId: material?.id ?? null,
            note: `${poNumberLabel(po.number)} for ${jobNumberLabel(job.number, job.subNumber)}`,
            atCost: method === "AVERAGE" ? lot.unitCost : undefined,
          });
          // In and straight out: the average cost of the rest of the stock is unchanged.
          if (method === "AVERAGE" && before) {
            await tx.part.updateMany({ where: { id: line.partId, companyId: ctx.companyId }, data: { averageCost: before.averageCost } });
          }
        }
      }
      // Latest price paid becomes the part's cost (used for quoting material).
      const part = await tx.part.findFirst({ where: { id: line.partId, companyId: ctx.companyId } });
      if (part && (part.buyUnit ?? part.stockUnit) === line.unit) {
        await tx.part.updateMany({ where: { id: part.id, companyId: ctx.companyId }, data: { unitCost: price } });
      }
    }
    await tx.poReceipt.create({
      data: { companyId: ctx.companyId, poLineId: lineId, quantity, unitPrice: price, lotId, byName: ctx.userName, note: data.note },
    });
    await tx.purchaseOrderLine.updateMany({ where: { id: lineId, companyId: ctx.companyId }, data: { quantityReceived: { increment: quantity } } });
    const lines = await tx.purchaseOrderLine.findMany({ where: { purchaseOrderId: po.id, companyId: ctx.companyId } });
    const done = lines.every((l) => l.quantityReceived.gte(l.quantity));
    await tx.purchaseOrder.updateMany({ where: { id: po.id, companyId: ctx.companyId }, data: { status: done ? "RECEIVED" : "PARTIAL" } });
  });
  return po.id;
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
      supplier: true,
      lines: {
        orderBy: { sequence: "asc" },
        include: {
          part: { select: { id: true, partNumber: true, revision: true, stockUnit: true } },
          job: { select: { id: true, number: true, subNumber: true } },
          receipts: { orderBy: { receivedAt: "asc" }, include: { lot: { select: { lotNumber: true } } } },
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
      job: l.job ? { id: l.job.id, label: jobNumberLabel(l.job.number, l.job.subNumber) } : null,
      dueDate: l.dueDate,
      receipts: l.receipts.map((r) => ({
        id: r.id,
        receivedAt: r.receivedAt,
        quantity: formatQty(r.quantity),
        unitPrice: formatQty(r.unitPrice),
        lotNumber: r.lot?.lotNumber ?? null,
        byName: r.byName,
        note: r.note,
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
