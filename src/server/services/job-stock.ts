import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { tenantDb } from "../db/tenant";
import { requireRole } from "../auth/permissions";
import type { AuthContext } from "../auth/sessions";
import { UserFacingError } from "./errors";
import { decimalField, optionalText } from "./validation";
import { getValuation, putBackInTx, takeInTx, type Tx } from "./inventory";
import { assertFreeForJobInTx, availableInTx, releaseReservationInTx } from "./job-reserve";
import { roundQty, type Valuation } from "./inventory-math";
import { formatQty } from "@/lib/quantity";

/**
 * Material out of stock and onto jobs. Issued by hand (anyone, from the job page), or backflushed:
 * when the step a material is tied to is completed, the job takes quantity per piece × good
 * pieces from stock automatically (oldest lots first). Undoing the step puts it back.
 * Material comes from lots, so every job records which lot/heat number it used.
 */

type Ctx = Pick<AuthContext, "companyId" | "userId" | "role"> & { userName?: string };
const CAN_WORK = ["ADMIN", "OFFICE", "SHOP_FLOOR"] as const;
const WORKABLE = ["OPEN", "IN_PROGRESS", "COMPLETE"];

const qtyField = decimalField("quantity", { places: 4, max: 99_999_999 }).refine((v) => Number(v) > 0, { error: "Quantity must be more than 0." });

export const issueSchema = z.object({ quantity: qtyField, lotId: optionalText(100) });

async function stockedMaterial(ctx: Ctx, jobMaterialId: string) {
  requireRole(ctx, ...CAN_WORK);
  const m = await tenantDb(ctx.companyId).jobMaterial.findFirst({
    where: { id: jobMaterialId },
    include: { job: { select: { id: true, status: true } } },
  });
  if (!m) throw new UserFacingError("Material not found.");
  if (!WORKABLE.includes(m.job.status)) throw new UserFacingError("This job is closed.");
  if (!m.partId) throw new UserFacingError("Typed-in materials aren't kept in stock, so they can't be issued.");
  return { ...m, partId: m.partId };
}

/** Pulls material from stock for a job line (from a chosen lot, or oldest first). */
export async function issueToJob(ctx: Ctx, jobMaterialId: string, input: z.input<typeof issueSchema>) {
  const data = issueSchema.parse(input);
  const m = await stockedMaterial(ctx, jobMaterialId);
  const method = await getValuation(ctx.companyId);
  const quantity = new Prisma.Decimal(data.quantity);
  await tenantDb(ctx.companyId).$transaction(async (tx) => {
    // Stock held for other jobs stays on the shelf for them.
    await assertFreeForJobInTx(tx, ctx.companyId, m.partId, m.id, quantity, m.unit);
    await takeInTx(tx, ctx, method, m.partId, quantity, {
      kind: "ISSUE",
      lotId: data.lotId,
      jobId: m.jobId,
      jobMaterialId: m.id,
    });
    await releaseReservationInTx(tx, ctx.companyId, m.id, quantity);
  });
  return m.jobId;
}

/** Per lot: how much of this job line is still out (issued minus returned), and the cost it went at. */
async function outByLot(tx: Tx, companyId: string, jobMaterialId: string) {
  const moves = await tx.stockMove.findMany({
    where: { companyId, jobMaterialId, lotId: { not: null } },
    orderBy: { createdAt: "asc" },
  });
  const lots = new Map<string, { out: Prisma.Decimal; unitCost: Prisma.Decimal; last: Date }>();
  for (const mv of moves) {
    const cur = lots.get(mv.lotId!) ?? { out: new Prisma.Decimal(0), unitCost: mv.unitCost, last: mv.createdAt };
    cur.out = cur.out.sub(mv.quantity); // issues are negative
    if (mv.kind === "ISSUE") {
      cur.unitCost = mv.unitCost;
      cur.last = mv.createdAt;
    }
    lots.set(mv.lotId!, cur);
  }
  // Most recently issued first: returns undo the latest issues.
  return [...lots.entries()]
    .filter(([, v]) => v.out.gt(0))
    .sort((a, b) => b[1].last.getTime() - a[1].last.getTime())
    .map(([lotId, v]) => ({ lotId, ...v }));
}

async function returnInTx(
  tx: Tx,
  ctx: Ctx,
  method: Valuation,
  m: { id: string; jobId: string; partId: string },
  quantity: Prisma.Decimal,
  lotId?: string | null,
  note?: string,
) {
  const out = (await outByLot(tx, ctx.companyId, m.id)).filter((l) => !lotId || l.lotId === lotId);
  const available = out.reduce((s, l) => s.add(l.out), new Prisma.Decimal(0));
  if (quantity.gt(available)) {
    throw new UserFacingError(`Only ${formatQty(available)} ${lotId ? "from that lot " : ""}was issued to this job.`);
  }
  let left = quantity;
  for (const l of out) {
    if (left.lte(0)) break;
    const q = Prisma.Decimal.min(left, l.out);
    await putBackInTx(tx, ctx, method, m.partId, { lotId: l.lotId, quantity: q, unitCost: l.unitCost }, { note, jobId: m.jobId, jobMaterialId: m.id });
    left = left.sub(q);
  }
}

/** Puts unused material back into stock (into the lots it came from). */
export async function returnFromJob(ctx: Ctx, jobMaterialId: string, input: z.input<typeof issueSchema>) {
  const data = issueSchema.parse(input);
  const m = await stockedMaterial(ctx, jobMaterialId);
  const method = await getValuation(ctx.companyId);
  await tenantDb(ctx.companyId).$transaction((tx) => returnInTx(tx, ctx, method, m, new Prisma.Decimal(data.quantity), data.lotId));
  return m.jobId;
}

/**
 * Brings backflushed materials for one step in line with it: done = quantity per piece × good
 * pieces taken from stock (as much as there is); not done = put back. Runs inside the step change.
 */
export async function syncBackflushInTx(tx: Tx, ctx: Ctx, jobId: string, operationId: string) {
  const op = await tx.jobOperation.findFirst({ where: { id: operationId, companyId: ctx.companyId } });
  if (!op) return;
  const first = await tx.jobOperation.findFirst({ where: { jobId, companyId: ctx.companyId }, orderBy: { sequence: "asc" }, select: { id: true } });
  const materials = await tx.jobMaterial.findMany({
    where: {
      companyId: ctx.companyId,
      jobId,
      issueMethod: "BACKFLUSH",
      partId: { not: null },
      OR: [{ operationId }, ...(first?.id === operationId ? [{ operationId: null }] : [])],
    },
    include: { stockMoves: { select: { quantity: true } } },
  });
  if (materials.length === 0) return;
  const method = await getValuation(ctx.companyId);
  for (const m of materials) {
    const target = op.status === "DONE" ? roundQty(m.quantityPer.mul(op.quantityDone)) : new Prisma.Decimal(0);
    const issued = m.stockMoves.reduce((s, mv) => s.sub(mv.quantity), new Prisma.Decimal(0));
    const note = `Backflush, step ${op.sequence}`;
    if (target.gt(issued)) {
      // Take what there is; any shortfall shows on the job as not yet issued.
      // What this line holds plus whatever other jobs don't hold.
      const { available } = await availableInTx(tx, ctx.companyId, m.partId!, m.id);
      const take = Prisma.Decimal.min(target.sub(issued), available);
      if (take.gt(0)) {
        await takeInTx(tx, ctx, method, m.partId!, take, { kind: "ISSUE", note, jobId, jobMaterialId: m.id });
        await releaseReservationInTx(tx, ctx.companyId, m.id, take);
      }
    } else if (target.lt(issued)) {
      await returnInTx(tx, ctx, method, { id: m.id, jobId, partId: m.partId! }, issued.sub(target), null, `${note} undone`);
    }
  }
}
