import { z } from "zod";
import { Prisma, type StockMoveKind } from "@/generated/prisma/client";
import { db as platformDb } from "../db/client";
import { tenantDb } from "../db/tenant";
import { hasRole, requireRole } from "../auth/permissions";
import type { AuthContext } from "../auth/sessions";
import { UserFacingError } from "./errors";
import { decimalField, optionalText } from "./validation";
import { formatQty } from "@/lib/quantity";
import {
  currentUnitCost, receiptBooking, roundCost, roundQty, roundValue, stockValue, takeFromLots,
  type PartCosts, type Portion, type Valuation,
} from "./inventory-math";

/**
 * Stock on hand, kept as lots (each receipt, with its lot/heat number and price) and a ledger of
 * moves that is never edited. How stock is valued is the company's choice (inventory-math.ts).
 */

type Ctx = Pick<AuthContext, "companyId" | "userId" | "role"> & { userName?: string };
/** A transaction on the company-limited client (from `tenantDb(...).$transaction`). */
export type Tx = Parameters<Parameters<ReturnType<typeof tenantDb>["$transaction"]>[0]>[0];

const CAN_MANAGE = ["ADMIN", "OFFICE"] as const;
const CAN_VIEW = ["ADMIN", "OFFICE", "SHOP_FLOOR"] as const;

export const VALUATION_LABELS: Record<Valuation, string> = {
  AVERAGE: "Average cost",
  FIFO: "FIFO (first in, first out)",
  STANDARD: "Standard cost",
};

export async function getValuation(companyId: string): Promise<Valuation> {
  const c = await platformDb.company.findUniqueOrThrow({ where: { id: companyId }, select: { inventoryValuation: true } });
  return c.inventoryValuation;
}

/** Admin: choose how stock is valued. Only before any stock has moved (changing later would revalue history). */
export async function setValuation(ctx: Ctx, method: Valuation) {
  requireRole(ctx, "ADMIN");
  if (!["AVERAGE", "FIFO", "STANDARD"].includes(method)) throw new UserFacingError("Choose a valuation method.");
  const current = await getValuation(ctx.companyId);
  if (current === method) return;
  const moved = await tenantDb(ctx.companyId).stockMove.count();
  if (moved > 0) {
    throw new UserFacingError("Stock has already been received or used, so the valuation method can't be changed now.");
  }
  await platformDb.company.update({ where: { id: ctx.companyId }, data: { inventoryValuation: method } });
}

/** True once any stock has moved (the valuation method is then fixed). */
export async function valuationLocked(ctx: Ctx) {
  return (await tenantDb(ctx.companyId).stockMove.count()) > 0;
}

/** Locks the part's row for the rest of the transaction, so two stock changes can't interleave. */
async function lockPart(tx: Tx, companyId: string, partId: string) {
  await tx.part.updateMany({ where: { id: partId, companyId }, data: { onHand: { increment: 0 } } });
  const part = await tx.part.findFirst({ where: { id: partId, companyId } });
  if (!part) throw new UserFacingError("Part not found.");
  return part;
}

const openLots = (tx: Tx, companyId: string, partId: string) =>
  tx.inventoryLot.findMany({
    where: { companyId, partId, quantityRemaining: { gt: 0 } },
    orderBy: [{ receivedAt: "asc" }, { createdAt: "asc" }],
  });

const positiveQty = (label: string) =>
  decimalField(label, { places: 4, max: 99_999_999 }).refine((v) => Number(v) > 0, { error: `${label[0].toUpperCase()}${label.slice(1)} must be more than 0.` });

// ---------- receiving ----------

export const receiptSchema = z.object({
  quantity: positiveQty("quantity"),
  /** "buy": quantity and price are per buy unit (e.g. bars); otherwise per stock unit. */
  per: z.enum(["stock", "buy"]).default("stock"),
  unitCost: decimalField("cost", { places: 6, max: 99_999_999, allowBlankAsZero: true }),
  lotNumber: optionalText(60),
  certNote: optionalText(200),
  location: optionalText(60),
  note: optionalText(200),
  receivedAt: z.date().optional(),
});

export type ReceiptInput = z.input<typeof receiptSchema>;

/** Receives into stock inside a transaction (also used by purchase-order receiving). */
export async function receiveInTx(tx: Tx, ctx: Ctx, method: Valuation, partId: string, input: ReceiptInput) {
  const data = receiptSchema.parse(input);
  const part = await lockPart(tx, ctx.companyId, partId);
  const factor = data.per === "buy" ? part.buyToStockFactor : new Prisma.Decimal(1);
  const quantity = roundQty(new Prisma.Decimal(data.quantity).mul(factor));
  const pricePerStockUnit = new Prisma.Decimal(data.unitCost).div(factor);
  let booking;
  try {
    booking = receiptBooking(method, part, quantity, pricePerStockUnit);
  } catch {
    throw new UserFacingError("Set this part's standard cost before receiving it.");
  }
  const lot = await tx.inventoryLot.create({
    data: {
      companyId: ctx.companyId,
      partId,
      lotNumber: data.lotNumber,
      certNote: data.certNote,
      location: data.location,
      receivedAt: data.receivedAt ?? new Date(),
      quantityReceived: quantity,
      quantityRemaining: quantity,
      unitCost: booking.lotCost,
    },
  });
  await tx.stockMove.create({
    data: {
      companyId: ctx.companyId,
      partId,
      lotId: lot.id,
      kind: "RECEIPT",
      quantity,
      unitCost: booking.unitCost,
      value: booking.value,
      variance: booking.variance,
      note: data.note,
      byName: ctx.userName,
    },
  });
  await tx.part.updateMany({
    where: { id: partId, companyId: ctx.companyId },
    data: { onHand: part.onHand.add(quantity), averageCost: booking.newAverage },
  });
  return lot;
}

/** Receives stock by hand (opening balances, material without a purchase order). */
export async function receiveStock(ctx: Ctx, partId: string, input: ReceiptInput) {
  requireRole(ctx, ...CAN_MANAGE);
  const method = await getValuation(ctx.companyId);
  return tenantDb(ctx.companyId).$transaction((tx) => receiveInTx(tx, ctx, method, partId, input));
}

// ---------- taking out ----------

/**
 * Takes stock out inside a transaction: from the chosen lot, or oldest lots first. Refuses when
 * there isn't enough. Returns the portions taken (lot, quantity, cost) for the caller to record.
 */
export async function takeInTx(
  tx: Tx,
  ctx: Ctx,
  method: Valuation,
  partId: string,
  quantity: Prisma.Decimal,
  opts: {
    kind: StockMoveKind;
    lotId?: string | null;
    note?: string | null;
    jobId?: string | null;
    jobMaterialId?: string | null;
    /** Book at this cost instead of the method's (stock bought for a specific job). */
    atCost?: Prisma.Decimal;
  },
): Promise<Portion[]> {
  const part = await lockPart(tx, ctx.companyId, partId);
  const lots = await openLots(tx, ctx.companyId, partId);
  if (opts.lotId && !lots.some((l) => l.id === opts.lotId)) throw new UserFacingError("That lot has nothing left.");
  const found = takeFromLots(method, part, lots, quantity, opts.lotId);
  const portions = found && opts.atCost
    ? found.map((p) => ({ ...p, unitCost: opts.atCost!, value: roundValue(p.quantity.mul(opts.atCost!)) }))
    : found;
  if (!portions) {
    const have = opts.lotId ? lots.find((l) => l.id === opts.lotId)!.quantityRemaining : part.onHand;
    throw new UserFacingError(`Only ${formatQty(have)} ${part.stockUnit} on hand${opts.lotId ? " in that lot" : ""}.`);
  }
  for (const p of portions) {
    await tx.inventoryLot.updateMany({
      where: { id: p.lotId, companyId: ctx.companyId },
      data: { quantityRemaining: { decrement: p.quantity } },
    });
    await tx.stockMove.create({
      data: {
        companyId: ctx.companyId,
        partId,
        lotId: p.lotId,
        kind: opts.kind,
        quantity: p.quantity.neg(),
        unitCost: p.unitCost,
        value: p.value.neg(),
        note: opts.note,
        byName: ctx.userName,
        jobId: opts.jobId,
        jobMaterialId: opts.jobMaterialId,
      },
    });
  }
  await tx.part.updateMany({ where: { id: partId, companyId: ctx.companyId }, data: { onHand: part.onHand.sub(quantity) } });
  return portions;
}

/** How much of a part is on hand now (for taking what there is). */
export async function onHandInTx(tx: Tx, companyId: string, partId: string) {
  const part = await lockPart(tx, companyId, partId);
  return part.onHand;
}

/**
 * Puts stock back into a lot (material returned from a job) at the cost it went out at.
 * Average cost blends the returned stock back in.
 */
export async function putBackInTx(
  tx: Tx,
  ctx: Ctx,
  method: Valuation,
  partId: string,
  portion: { lotId: string; quantity: Prisma.Decimal; unitCost: Prisma.Decimal },
  opts: { note?: string | null; jobId?: string | null; jobMaterialId?: string | null },
) {
  const part = await lockPart(tx, ctx.companyId, partId);
  await tx.inventoryLot.updateMany({
    where: { id: portion.lotId, companyId: ctx.companyId },
    data: { quantityRemaining: { increment: portion.quantity } },
  });
  await tx.stockMove.create({
    data: {
      companyId: ctx.companyId,
      partId,
      lotId: portion.lotId,
      kind: "RETURN",
      quantity: portion.quantity,
      unitCost: portion.unitCost,
      value: roundValue(portion.quantity.mul(portion.unitCost)),
      note: opts.note,
      byName: ctx.userName,
      jobId: opts.jobId,
      jobMaterialId: opts.jobMaterialId,
    },
  });
  const before = part.onHand.gt(0) ? part.onHand : new Prisma.Decimal(0);
  const averageCost =
    method === "AVERAGE"
      ? roundCost(before.mul(part.averageCost).add(portion.quantity.mul(portion.unitCost)).div(before.add(portion.quantity)))
      : part.averageCost;
  await tx.part.updateMany({
    where: { id: partId, companyId: ctx.companyId },
    data: { onHand: part.onHand.add(portion.quantity), averageCost },
  });
}

// ---------- adjustments ----------

export const adjustSchema = z.object({
  direction: z.enum(["add", "remove"]),
  quantity: positiveQty("quantity"),
  lotId: optionalText(100),
  /** Adding: cost per stock unit; blank = the part's current cost. */
  unitCost: z
    .string()
    .optional()
    .transform((v) => (v && v.trim() ? v : undefined))
    .pipe(decimalField("cost", { places: 4, max: 99_999_999 }).optional()),
  lotNumber: optionalText(60),
  reason: z.string().trim().min(1, { error: "Say why (e.g. count correction, scrap)." }).max(200),
});

/** Count corrections, scrap, found stock. Removing uses lots like an issue; adding makes a new lot. */
export async function adjustStock(ctx: Ctx, partId: string, input: z.input<typeof adjustSchema>) {
  requireRole(ctx, ...CAN_MANAGE);
  const data = adjustSchema.parse(input);
  const method = await getValuation(ctx.companyId);
  const quantity = new Prisma.Decimal(data.quantity);
  await tenantDb(ctx.companyId).$transaction(async (tx) => {
    if (data.direction === "remove") {
      await takeInTx(tx, ctx, method, partId, quantity, { kind: "ADJUST", lotId: data.lotId, note: data.reason });
      return;
    }
    const part = await lockPart(tx, ctx.companyId, partId);
    const lots = await openLots(tx, ctx.companyId, partId);
    const cost = data.unitCost ?? currentUnitCost(method, part, lots)?.toString();
    if (cost === undefined) throw new UserFacingError("Enter the cost per unit for the stock being added.");
    const lot = await receiveInTx(tx, ctx, method, partId, {
      quantity: data.quantity,
      unitCost: cost,
      lotNumber: data.lotNumber ?? undefined,
      note: data.reason,
    });
    // Booked as an adjustment rather than a receipt.
    await tx.stockMove.updateMany({ where: { companyId: ctx.companyId, lotId: lot.id, kind: "RECEIPT" }, data: { kind: "ADJUST" } });
  });
}

/** Standard cost per stock unit. With stock on hand, the change in value is recorded as a move. */
export async function setStandardCost(ctx: Ctx, partId: string, input: { standardCost: string }) {
  requireRole(ctx, ...CAN_MANAGE);
  const value = decimalField("standard cost", { places: 6, max: 99_999_999 }).parse(input.standardCost);
  const cost = roundCost(new Prisma.Decimal(value));
  await tenantDb(ctx.companyId).$transaction(async (tx) => {
    const part = await lockPart(tx, ctx.companyId, partId);
    const old = part.standardCost;
    await tx.part.updateMany({ where: { id: partId, companyId: ctx.companyId }, data: { standardCost: cost } });
    if (old !== null && !old.eq(cost) && !part.onHand.eq(0) && (await getValuation(ctx.companyId)) === "STANDARD") {
      await tx.stockMove.create({
        data: {
          companyId: ctx.companyId,
          partId,
          kind: "ADJUST",
          quantity: 0,
          unitCost: cost,
          value: roundValue(part.onHand.mul(cost.sub(old))),
          note: `Standard cost changed from ${formatQty(old)} to ${formatQty(cost)}`,
          byName: ctx.userName,
        },
      });
    }
  });
}

// ---------- reading ----------

/** Lots with stock left for these parts (for "which lot" choices), oldest first. */
export async function openLotsFor(ctx: Ctx, partIds: string[]) {
  requireRole(ctx, ...CAN_VIEW);
  if (partIds.length === 0) return new Map<string, { id: string; label: string }[]>();
  const lots = await tenantDb(ctx.companyId).inventoryLot.findMany({
    where: { partId: { in: partIds }, quantityRemaining: { gt: 0 } },
    orderBy: [{ receivedAt: "asc" }, { createdAt: "asc" }],
  });
  const out = new Map<string, { id: string; label: string }[]>();
  for (const l of lots) {
    out.set(l.partId, [...(out.get(l.partId) ?? []), { id: l.id, label: `${l.lotNumber ?? "No lot no."} · ${formatQty(l.quantityRemaining)} left` }]);
  }
  return out;
}

const costs = (p: { onHand: Prisma.Decimal; averageCost: Prisma.Decimal; standardCost: Prisma.Decimal | null }): PartCosts => p;

/** Stock section of the part page. Costs only for Admin and Office. */
export async function getPartStock(ctx: Ctx, partId: string) {
  requireRole(ctx, ...CAN_VIEW);
  const showCost = hasRole(ctx, ...CAN_MANAGE);
  const db = tenantDb(ctx.companyId);
  const part = await db.part.findFirst({ where: { id: partId } });
  if (!part) throw new UserFacingError("Part not found.");
  const [method, lots, moves] = await Promise.all([
    getValuation(ctx.companyId),
    db.inventoryLot.findMany({ where: { partId, quantityRemaining: { gt: 0 } }, orderBy: [{ receivedAt: "asc" }, { createdAt: "asc" }] }),
    db.stockMove.findMany({ where: { partId }, include: { lot: { select: { lotNumber: true } } }, orderBy: { createdAt: "desc" }, take: 50 }),
  ]);
  const unitCost = currentUnitCost(method, costs(part), lots);
  const held = (await heldForJobs(ctx.companyId, [partId])).get(partId) ?? new Prisma.Decimal(0);
  return {
    method,
    unit: part.stockUnit,
    onHand: formatQty(part.onHand),
    /** Held for open jobs (still on the shelf). */
    reserved: formatQty(held),
    /** On hand less what jobs hold. */
    available: formatQty(freeOf(part.onHand, held)),
    reorderPoint: part.reorderPoint === null ? null : formatQty(part.reorderPoint),
    belowReorder: part.reorderPoint !== null && part.onHand.lte(part.reorderPoint),
    value: showCost ? stockValue(method, costs(part), lots).toFixed(2) : null,
    unitCost: showCost && unitCost !== null ? formatQty(unitCost) : null,
    standardCost: showCost && part.standardCost !== null ? formatQty(part.standardCost) : null,
    lots: lots.map((l) => ({
      id: l.id,
      lotNumber: l.lotNumber,
      certNote: l.certNote,
      location: l.location,
      receivedAt: l.receivedAt,
      quantityReceived: formatQty(l.quantityReceived),
      quantityRemaining: formatQty(l.quantityRemaining),
      unitCost: showCost ? formatQty(l.unitCost) : null,
    })),
    moves: moves.map((m) => ({
      id: m.id,
      kind: m.kind,
      createdAt: m.createdAt,
      quantity: formatQty(m.quantity),
      lotNumber: m.lot?.lotNumber ?? null,
      value: showCost ? m.value.toFixed(2) : null,
      variance: showCost && !m.variance.eq(0) ? m.variance.toFixed(2) : null,
      note: m.note,
      byName: m.byName,
    })),
  };
}

/** Stock held (reserved) for open jobs, per part, in stock units. */
async function heldForJobs(companyId: string, partIds: string[]) {
  if (partIds.length === 0) return new Map<string, Prisma.Decimal>();
  const rows = await tenantDb(companyId).jobMaterial.groupBy({
    by: ["partId"],
    where: { partId: { in: partIds }, reserved: { gt: 0 }, job: { status: { in: ["OPEN", "IN_PROGRESS", "COMPLETE"] } } },
    _sum: { reserved: true },
  });
  return new Map(rows.map((r) => [r.partId!, r._sum.reserved ?? new Prisma.Decimal(0)]));
}

const freeOf = (onHand: Prisma.Decimal, held: Prisma.Decimal) => Prisma.Decimal.max(onHand.sub(held), 0);

/** The Inventory list: parts with stock, a reorder point, or that have ever moved. */
export async function listStock(ctx: Ctx, opts: { search?: string; low?: boolean } = {}) {
  requireRole(ctx, ...CAN_VIEW);
  const showCost = hasRole(ctx, ...CAN_MANAGE);
  const db = tenantDb(ctx.companyId);
  const q = opts.search?.trim();
  const [method, parts] = await Promise.all([
    getValuation(ctx.companyId),
    db.part.findMany({
      where: {
        active: true,
        OR: [{ onHand: { not: 0 } }, { reorderPoint: { not: null } }, { stockMoves: { some: {} } }],
        ...(q
          ? { AND: [{ OR: [{ partNumber: { contains: q, mode: "insensitive" as const } }, { description: { contains: q, mode: "insensitive" as const } }] }] }
          : {}),
      },
      include: { inventoryLots: { where: { quantityRemaining: { gt: 0 } }, orderBy: [{ receivedAt: "asc" }, { createdAt: "asc" }] } },
      orderBy: [{ partNumber: "asc" }, { revision: "asc" }],
      take: 1000,
    }),
  ]);
  const held = await heldForJobs(ctx.companyId, parts.map((p) => p.id));
  const rows = parts.map((p) => {
    const belowReorder = p.reorderPoint !== null && p.onHand.lte(p.reorderPoint);
    const h = held.get(p.id) ?? new Prisma.Decimal(0);
    return {
      id: p.id,
      partNumber: p.partNumber,
      revision: p.revision,
      description: p.description,
      type: p.type,
      unit: p.stockUnit,
      onHand: formatQty(p.onHand),
      reserved: formatQty(h),
      available: formatQty(freeOf(p.onHand, h)),
      reorderPoint: p.reorderPoint === null ? null : formatQty(p.reorderPoint),
      belowReorder,
      lots: p.inventoryLots.length,
      value: showCost ? stockValue(method, costs(p), p.inventoryLots) : null,
    };
  });
  const shown = opts.low ? rows.filter((r) => r.belowReorder) : rows;
  const total = showCost ? shown.reduce((s, r) => s.add(r.value!), new Prisma.Decimal(0)).toFixed(2) : null;
  return { method, total, rows: shown.map((r) => ({ ...r, value: r.value?.toFixed(2) ?? null })) };
}
