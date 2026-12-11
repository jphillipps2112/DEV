import { Prisma } from "@/generated/prisma/client";
import { tenantDb } from "../db/tenant";
import { UserFacingError } from "./errors";
import { getValuation, receiveInTx, takeInTx } from "./inventory";

/**
 * Build to order and to stock. A job's quantity is its make quantity; `stockQuantity` of it is planned for stock and
 * the rest (the order quantity) for the customer. When the job's last step is finished, its good pieces fill the
 * order first and the rest (including any pieces made over the make quantity) go into stock as a lot named after the
 * job, valued at the job's actual cost per good piece so far. Undoing the finish takes them back out, as long as
 * that stock hasn't been used.
 */

type Tx = Parameters<Parameters<ReturnType<typeof tenantDb>["$transaction"]>[0]>[0];
const D = (v: Prisma.Decimal | string | number) => new Prisma.Decimal(v);
const jobNumberLabel = (n: number, sub = 0) => (sub ? `J-${n}-${String(sub).padStart(2, "0")}` : `J-${n}`);

export const orderQuantity = (j: { quantity: number; stockQuantity: number }) => Math.max(j.quantity - j.stockQuantity, 0);

/** Good pieces off the last step, split: the order first, the rest to stock. */
export function splitFinished(good: number, job: { quantity: number; stockQuantity: number }) {
  const forOrder = Math.min(good, orderQuantity(job));
  return { forOrder, toStock: good - forOrder };
}

/**
 * Suggested quantity for stock when making `order` pieces of a part: enough to bring stock (on hand + already being
 * made for stock) back up to the reorder point, then the whole job rounded up to the part's standard make (lot) qty.
 */
export function suggestStock(
  order: number,
  part: { onHand: Prisma.Decimal; reorderPoint: Prisma.Decimal | null; makeLotQty: Prisma.Decimal | null },
  comingForStock: number,
) {
  let make = order;
  const why: string[] = [];
  if (part.reorderPoint) {
    const short = D(part.reorderPoint).sub(part.onHand).sub(comingForStock);
    if (short.gt(0)) {
      make += short.ceil().toNumber();
      why.push(`stock (${part.onHand.toString()} on hand${comingForStock ? ` + ${comingForStock} being made` : ""}) is below the reorder point of ${part.reorderPoint.toString()}`);
    }
  }
  if (part.makeLotQty && D(part.makeLotQty).gt(0)) {
    const lot = D(part.makeLotQty);
    const rounded = D(make).div(lot).ceil().mul(lot).ceil().toNumber();
    if (rounded > make) why.push(`the job is rounded up to the standard make quantity of ${lot.toString()}`);
    make = rounded;
  }
  const quantity = make - order;
  const reason = quantity
    ? `Suggested ${quantity} for stock: ${why.join(", and ")}.`
    : "No extra suggested: stock is at or above the reorder point and the order fills a standard make quantity (or none is set).";
  return { quantity, reason };
}

/** The job's (and its sub-jobs') actual cost so far, worked out inside the transaction. */
async function actualCostInTx(tx: Tx, companyId: string, jobId: string) {
  const jobs = await tx.job.findMany({
    where: { companyId, OR: [{ id: jobId }, { parentJobId: jobId }], status: { not: "CANCELLED" } },
    select: { id: true, quantity: true, operations: { where: { kind: "OUTSIDE" }, select: { outsideCostPerPiece: true, outsideLotCharge: true } } },
  });
  const ids = jobs.map((j) => j.id);
  const [time, moves, bought] = await Promise.all([
    tx.timeEntry.aggregate({ where: { companyId, jobId: { in: ids }, endedAt: { not: null } }, _sum: { laborCost: true, machineCost: true } }),
    tx.stockMove.aggregate({ where: { companyId, jobId: { in: ids } }, _sum: { value: true } }),
    tx.poLineAllocation.aggregate({ where: { companyId, jobId: { in: ids }, line: { partId: null } }, _sum: { valueReceived: true } }),
  ]);
  const outside = jobs.reduce(
    (t, j) => j.operations.reduce((s, o) => s.add(D(o.outsideCostPerPiece ?? 0).mul(j.quantity)).add(D(o.outsideLotCharge ?? 0)), t),
    D(0),
  );
  return D(time._sum.laborCost ?? 0)
    .add(time._sum.machineCost ?? 0)
    .add(D(moves._sum.value ?? 0).neg())
    .add(bought._sum.valueReceived ?? 0)
    .add(outside);
}

/** Called when a job becomes Complete: puts the pieces beyond the order into stock. */
export async function stockFinishedJob(tx: Tx, companyId: string, jobId: string) {
  const job = await tx.job.findFirst({
    where: { id: jobId, companyId },
    include: { operations: { orderBy: { sequence: "asc" } }, part: true },
  });
  if (!job?.part || job.parentJobId || job.part.type !== "MANUFACTURED" || job.operations.length === 0) return;
  // Already in stock from an earlier finish (net of any undo): nothing more to do.
  const already = await tx.stockMove.aggregate({ where: { companyId, producedJobId: jobId }, _sum: { quantity: true } });
  if (D(already._sum.quantity ?? 0).gt(0)) return;
  const good = job.operations[job.operations.length - 1].quantityDone;
  const { toStock } = splitFinished(good, job);
  if (toStock <= 0) return;
  const cost = good > 0 ? (await actualCostInTx(tx, companyId, jobId)).div(good).toDecimalPlaces(6, Prisma.Decimal.ROUND_HALF_UP) : D(0);
  const label = jobNumberLabel(job.number, job.subNumber);
  const ctx = { companyId, userId: "", role: "ADMIN" as const, userName: undefined };
  const method = await getValuation(companyId);
  const lot = await receiveInTx(tx, ctx, method, job.part.id, {
    quantity: String(toStock),
    unitCost: cost.toFixed(6),
    lotNumber: label,
    note: `Made on ${label}`,
  });
  await tx.stockMove.updateMany({ where: { companyId, lotId: lot.id, kind: "RECEIPT" }, data: { kind: "PRODUCED", producedJobId: jobId } });
}

/** Called when a Complete job is reopened (its last step undone): takes its pieces back out of stock. */
export async function unstockFinishedJob(tx: Tx, companyId: string, jobId: string) {
  const moves = await tx.stockMove.findMany({ where: { companyId, producedJobId: jobId }, orderBy: { createdAt: "asc" } });
  if (moves.length === 0) return;
  const byLot = new Map<string, { quantity: Prisma.Decimal; unitCost: Prisma.Decimal; partId: string }>();
  for (const m of moves) {
    if (!m.lotId) continue;
    const cur = byLot.get(m.lotId) ?? { quantity: D(0), unitCost: m.unitCost, partId: m.partId };
    cur.quantity = cur.quantity.add(m.quantity);
    byLot.set(m.lotId, cur);
  }
  const ctx = { companyId, userId: "", role: "ADMIN" as const, userName: undefined };
  const method = await getValuation(companyId);
  for (const [lotId, p] of byLot) {
    if (!p.quantity.gt(0)) continue;
    const lot = await tx.inventoryLot.findFirst({ where: { companyId, id: lotId } });
    if (!lot || lot.quantityRemaining.lt(p.quantity)) {
      throw new UserFacingError(
        `Some of the pieces this job put into stock (lot ${lot?.lotNumber ?? ""}) have already been used, so the job can't be reopened. Adjust the stock first.`,
      );
    }
    await takeInTx(tx, ctx, method, p.partId, p.quantity, { kind: "PRODUCED", lotId, note: "Job reopened: taken back out of stock", atCost: p.unitCost });
    await tx.stockMove.updateMany({ where: { companyId, lotId, kind: "PRODUCED", producedJobId: null }, data: { producedJobId: jobId } });
  }
}

/** What a job has put into stock (net), for its page and cost summary. */
export async function producedForJob(companyId: string, jobId: string) {
  const agg = await tenantDb(companyId).stockMove.aggregate({ where: { producedJobId: jobId }, _sum: { quantity: true, value: true } });
  return { quantity: D(agg._sum.quantity ?? 0), value: D(agg._sum.value ?? 0) };
}
