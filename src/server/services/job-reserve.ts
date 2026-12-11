import { Prisma } from "@/generated/prisma/client";
import type { AuthContext } from "../auth/sessions";
import { UserFacingError } from "./errors";
import { onHandInTx, type Tx } from "./inventory";
import { roundQty } from "./inventory-math";
import { coverageInTx } from "./job-pull";
import { formatQty } from "@/lib/quantity";

/**
 * Holding stock for jobs (owner 2026-12-11: "Reserve it"). When a job is made, each bought-in
 * material it needs is checked against stock: what is free is **reserved** for the job (it stays on
 * the shelf, but other jobs can't take it); what isn't becomes a **job requirement** for Purchasing.
 * Every outside-service step becomes a requirement too, so it can go on an RFQ or a PO.
 * Reservations are used up as the job pulls or issues the material; only open, in-progress and
 * complete jobs hold stock (cancelled, shipped and closed jobs release theirs).
 */

type Ctx = Pick<AuthContext, "companyId" | "userId" | "role"> & { userName?: string };
const WORKABLE = ["OPEN", "IN_PROGRESS", "COMPLETE"] as const;
const ZERO = new Prisma.Decimal(0);

/** Stock of a part held for jobs (other than one material line). */
export async function heldForOthersInTx(tx: Tx, companyId: string, partId: string, exceptMaterialId?: string | null) {
  const held = await tx.jobMaterial.aggregate({
    where: {
      companyId,
      partId,
      reserved: { gt: 0 },
      job: { status: { in: [...WORKABLE] } },
      ...(exceptMaterialId ? { id: { not: exceptMaterialId } } : {}),
    },
    _sum: { reserved: true },
  });
  return held._sum.reserved ?? ZERO;
}

/** On hand, held for other jobs, and what is free to use (never below 0). Locks the part. */
export async function availableInTx(tx: Tx, companyId: string, partId: string, exceptMaterialId?: string | null) {
  const onHand = await onHandInTx(tx, companyId, partId);
  const held = await heldForOthersInTx(tx, companyId, partId, exceptMaterialId);
  return { onHand, held, available: Prisma.Decimal.max(onHand.sub(held), 0) };
}

/** Refuses an issue to a job that would take stock held for other jobs. */
export async function assertFreeForJobInTx(tx: Tx, companyId: string, partId: string, materialId: string, quantity: Prisma.Decimal, unit: string) {
  const a = await availableInTx(tx, companyId, partId, materialId);
  if (quantity.gt(a.available)) {
    throw new UserFacingError(
      a.held.gt(0)
        ? `Only ${formatQty(a.available)} ${unit} is free: ${formatQty(a.held)} of the ${formatQty(a.onHand)} on hand is held for other jobs.`
        : `Only ${formatQty(a.onHand)} ${unit} on hand.`,
    );
  }
}

/** Material went to the job: it no longer needs holding. */
export async function releaseReservationInTx(tx: Tx, companyId: string, materialId: string, quantity: Prisma.Decimal) {
  const m = await tx.jobMaterial.findFirst({ where: { id: materialId, companyId }, select: { reserved: true } });
  if (!m || m.reserved.lte(0)) return;
  await tx.jobMaterial.updateMany({
    where: { id: materialId, companyId },
    data: { reserved: Prisma.Decimal.max(m.reserved.sub(quantity), 0) },
  });
}

/** A job requirement's description for an outside-service step. */
export function outsideRequirementText(op: { sequence: number; description: string | null; vendor: string | null }) {
  return `Step ${op.sequence}: ${op.description || "Outside service"}${op.vendor ? ` (${op.vendor})` : ""}`;
}

/**
 * Checks stock for a job: reserves what is free for each bought-in material still needed, asks
 * Purchasing for the rest (and for typed-in material), and asks for every outside-service step
 * not yet asked for. Safe to run again: it only deals with what isn't covered yet.
 */
export async function planJobStockInTx(tx: Tx, ctx: Ctx, jobId: string) {
  const job = await tx.job.findFirst({ where: { id: jobId, companyId: ctx.companyId } });
  if (!job || !(WORKABLE as readonly string[]).includes(job.status)) return { reserved: 0, requested: 0 };
  const { materials, coverage } = await coverageInTx(tx, ctx.companyId, jobId);
  let reserved = 0;
  let requested = 0;
  const request = (data: { jobMaterialId?: string; jobOperationId?: string; partId: string | null; description: string; unit: string; quantity: Prisma.Decimal; note: string }) =>
    tx.jobRequirement
      .create({
        data: { companyId: ctx.companyId, jobId, neededBy: job.dueDate, createdByName: ctx.userName, ...data, quantity: roundQty(data.quantity) },
      })
      .then(() => requested++);

  for (const m of materials) {
    const left = coverage.get(m.id)?.left;
    if (!left || left.lte(0)) continue;
    if (!m.partId) {
      await request({ jobMaterialId: m.id, partId: null, description: m.description, unit: m.unit, quantity: left, note: "Typed-in material to buy" });
      continue;
    }
    const { available } = await availableInTx(tx, ctx.companyId, m.partId, m.id);
    // This line's own reservation is already counted in `left`; reserve on top of it.
    const hold = Prisma.Decimal.min(left, Prisma.Decimal.max(available.sub(m.reserved), 0));
    if (hold.gt(0)) {
      await tx.jobMaterial.updateMany({ where: { id: m.id, companyId: ctx.companyId }, data: { reserved: m.reserved.add(hold) } });
      reserved++;
    }
    const short = left.sub(hold);
    if (short.gt(0)) {
      await request({ jobMaterialId: m.id, partId: m.partId, description: m.description, unit: m.unit, quantity: short, note: "Not in stock when the job was made" });
    }
  }

  const outside = await tx.jobOperation.findMany({
    where: { companyId: ctx.companyId, jobId, kind: "OUTSIDE", status: { not: "DONE" } },
    include: { requirements: { where: { status: { not: "CANCELLED" } }, select: { id: true } } },
    orderBy: { sequence: "asc" },
  });
  for (const op of outside) {
    if (op.requirements.length) continue;
    await request({ jobOperationId: op.id, partId: null, description: outsideRequirementText(op), unit: "ea", quantity: new Prisma.Decimal(job.quantity), note: "Outside service" });
  }
  return { reserved, requested };
}
