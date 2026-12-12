import { Prisma } from "@/generated/prisma/client";
import type { Tx } from "./inventory";

/**
 * When costs land on a job (owner 2026-12-12: "applying costs to the job at the appropriate times by industry
 * standards"). One place, used by the job page, the job cost summary and the value of pieces finished into stock:
 *
 * - **Reserved material** costs the job nothing: it is still the company's inventory, on the shelf.
 * - **Material** costs the job when it is **issued** to it (by hand, pulled, backflushed, scanned) at its inventory
 *   cost, less returns; material bought for the job costs it when it is **received** (it goes straight onto the job at
 *   the price paid). A purchase order that isn't received yet is a **commitment**, not a cost.
 * - **Outside services** (subcontract) cost the job when the PO line for the step is **received**, at the price paid;
 *   until then the PO is a commitment. (Before this, the planned cost was counted as actual from the start, and a
 *   received service was counted a second time as material.)
 * - **Labor and machine** cost the job when a time entry is **stopped** (hours × rates); a person still clocked on
 *   costs nothing yet.
 *
 * Commitments count only POs that were sent (Ordered or Partly received): drafts are not commitments yet.
 */

const ZERO = new Prisma.Decimal(0);
const COMMITTED = ["ORDERED", "PARTIAL"];

export type JobActuals = {
  /** Issued from stock less returns, plus typed-in material received for the job. */
  material: Prisma.Decimal;
  /** Outside services received on POs, per job step. */
  outsideByStep: Map<string, Prisma.Decimal>;
  outside: Prisma.Decimal;
  /** On sent POs for the job, not yet received (at the PO price). */
  committedMaterial: Prisma.Decimal;
  committedOutsideByStep: Map<string, Prisma.Decimal>;
  committedOutside: Prisma.Decimal;
};

export async function jobActualsInTx(tx: Tx, companyId: string, jobIds: string[]): Promise<JobActuals> {
  const [moves, allocs] = await Promise.all([
    tx.stockMove.aggregate({ where: { companyId, jobId: { in: jobIds } }, _sum: { value: true } }),
    tx.poLineAllocation.findMany({
      where: { companyId, jobId: { in: jobIds } },
      select: {
        quantity: true,
        quantityReceived: true,
        valueReceived: true,
        requirement: { select: { jobOperationId: true } },
        line: { select: { partId: true, unitPrice: true, stockFactor: true, purchaseOrder: { select: { status: true } } } },
      },
    }),
  ]);
  let material = (moves._sum.value ?? ZERO).neg();
  let committedMaterial = ZERO;
  const outsideByStep = new Map<string, Prisma.Decimal>();
  const committedOutsideByStep = new Map<string, Prisma.Decimal>();
  const add = (m: Map<string, Prisma.Decimal>, k: string, v: Prisma.Decimal) => m.set(k, (m.get(k) ?? ZERO).add(v));
  for (const a of allocs) {
    const step = a.requirement?.jobOperationId ?? null;
    // Received: part lines were issued to the job as stock moves (counted above); typed-in lines carry their value here.
    if (!a.line.partId) {
      if (step) add(outsideByStep, step, a.valueReceived);
      else material = material.add(a.valueReceived);
    }
    if (COMMITTED.includes(a.line.purchaseOrder.status)) {
      const open = Prisma.Decimal.max(a.quantity.sub(a.quantityReceived), 0);
      const perStockUnit = a.line.stockFactor.gt(0) ? a.line.unitPrice.div(a.line.stockFactor) : a.line.unitPrice;
      const value = open.mul(perStockUnit);
      if (step) add(committedOutsideByStep, step, value);
      else committedMaterial = committedMaterial.add(value);
    }
  }
  const total = (m: Map<string, Prisma.Decimal>) => [...m.values()].reduce((s, v) => s.add(v), ZERO);
  return {
    material,
    outsideByStep,
    outside: total(outsideByStep),
    committedMaterial,
    committedOutsideByStep,
    committedOutside: total(committedOutsideByStep),
  };
}
