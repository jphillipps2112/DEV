import { Prisma } from "@/generated/prisma/client";
import { tenantDb } from "../db/tenant";
import { requireRole } from "../auth/permissions";
import type { AuthContext } from "../auth/sessions";
import { UserFacingError } from "./errors";
import { availableInTx, planJobStockInTx } from "./job-reserve";
import { coverageInTx } from "./job-pull";
import { orderedOf } from "./requirements";
import { poNumberLabel } from "./purchasing";
import { formatQty } from "@/lib/quantity";

/**
 * Where each of a job's materials stands (owner 2026-12-12: "clearly understand which material line items
 * have been put on allocation, which are still open job requirements that need to be purchased, which have
 * been purchased and which have been purchased and received"), and the one button that covers what isn't:
 * reserve free stock, ask Purchasing for the rest.
 */

type Ctx = Pick<AuthContext, "companyId" | "userId" | "role"> & { userName?: string };
const CAN_MANAGE = ["ADMIN", "OFFICE"] as const;
const CAN_VIEW = ["ADMIN", "OFFICE", "SHOP_FLOOR"] as const;
const WORKABLE = ["OPEN", "IN_PROGRESS", "COMPLETE"];
const LIVE_PO = ["DRAFT", "ORDERED", "PARTIAL", "RECEIVED", "CLOSED"];
const ZERO = new Prisma.Decimal(0);

/**
 * The headline for a line, most urgent first:
 * NEEDS_ACTION (part of it isn't reserved, requested, on order or issued) → TO_BUY (requested, not on a PO yet)
 * → ON_ORDER (on a PO, not all received) → READY (reserved on the shelf or received, waiting to be issued)
 * → ISSUED (everything needed is on the job).
 */
export type MaterialState = "NEEDS_ACTION" | "TO_BUY" | "ON_ORDER" | "READY" | "ISSUED";

export const MATERIAL_STATE_LABELS: Record<MaterialState, string> = {
  NEEDS_ACTION: "Needs action",
  TO_BUY: "To buy",
  ON_ORDER: "On order",
  READY: "Ready to issue",
  ISSUED: "All issued",
};

export type MaterialStatus = {
  state: MaterialState;
  needed: string;
  /** Held on the shelf for this job (not yet issued). */
  reserved: string;
  /** Requested from Purchasing, not yet on a PO. */
  toBuy: string;
  /** On a PO, not yet received. */
  onOrder: string;
  /** Bought on a PO for this job and received (it went straight onto the job). */
  received: string;
  /** Taken out of stock onto the job, net of returns (stocked parts; includes what was received for the job). */
  issued: string;
  /** Not covered by any of the above: press "Reserve stock & request the rest". */
  notCovered: string;
  pos: { id: string; label: string }[];
  receivedPos: { id: string; label: string }[];
};

/** Status per bought-in material line (made-in-house lines are left out: they come from sub-jobs). */
export async function jobMaterialStatus(ctx: Ctx, jobId: string) {
  requireRole(ctx, ...CAN_VIEW);
  const db = tenantDb(ctx.companyId);
  const { materials, coverage } = await db.$transaction((tx) => coverageInTx(tx, ctx.companyId, jobId));
  const [reqs, allocs] = await Promise.all([
    db.jobRequirement.findMany({
      where: { jobId, status: "OPEN", jobMaterialId: { not: null } },
      include: { allocations: { select: { quantity: true, quantityReceived: true, line: { select: { purchaseOrder: { select: { status: true } } } } } } },
    }),
    db.poLineAllocation.findMany({
      where: { jobId, jobMaterialId: { not: null } },
      include: { line: { select: { purchaseOrder: { select: { id: true, number: true, status: true } } } } },
    }),
  ]);
  const out = new Map<string, MaterialStatus>();
  for (const m of materials) {
    const c = coverage.get(m.id);
    if (!c) continue;
    let toBuy = ZERO;
    for (const r of reqs.filter((x) => x.jobMaterialId === m.id)) {
      toBuy = toBuy.add(Prisma.Decimal.max(r.quantity.sub(orderedOf(r.allocations)), 0));
    }
    let onOrder = ZERO;
    let received = ZERO;
    const pos: MaterialStatus["pos"] = [];
    const receivedPos: MaterialStatus["receivedPos"] = [];
    for (const a of allocs.filter((x) => x.jobMaterialId === m.id)) {
      const po = a.line.purchaseOrder;
      if (!LIVE_PO.includes(po.status)) continue;
      const ref = { id: po.id, label: poNumberLabel(po.number) };
      if (a.quantityReceived.gt(0)) {
        received = received.add(a.quantityReceived);
        if (!receivedPos.some((p) => p.id === po.id)) receivedPos.push(ref);
      }
      const waiting = a.quantity.sub(a.quantityReceived);
      if (waiting.gt(0) && ["DRAFT", "ORDERED", "PARTIAL"].includes(po.status)) {
        onOrder = onOrder.add(waiting);
        if (!pos.some((p) => p.id === po.id)) pos.push(ref);
      }
    }
    const done = m.partId ? c.issued : c.received; // typed-in material is "on the job" once received
    const state: MaterialState = c.left.gt(0)
      ? "NEEDS_ACTION"
      : done.gte(c.needed)
        ? "ISSUED"
        : toBuy.gt(0)
          ? "TO_BUY"
          : onOrder.gt(0)
            ? "ON_ORDER"
            : "READY";
    out.set(m.id, {
      state,
      needed: formatQty(c.needed),
      reserved: formatQty(c.held),
      toBuy: formatQty(toBuy),
      onOrder: formatQty(onOrder),
      received: formatQty(received),
      issued: formatQty(c.issued),
      notCovered: formatQty(c.left),
      pos,
      receivedPos,
    });
  }
  return out;
}

/**
 * "Reserve stock & request the rest": for each bought-in material, first moves any request that isn't on a
 * PO or an RFQ yet onto free stock (stock may have come in since), then reserves free stock for what is
 * still uncovered and asks Purchasing for the rest (typed-in material and outside services included).
 * Safe to press again: it only deals with what isn't covered.
 */
export async function reserveAndRequest(ctx: Ctx, jobId: string) {
  requireRole(ctx, ...CAN_MANAGE);
  const db = tenantDb(ctx.companyId);
  const job = await db.job.findFirst({ where: { id: jobId } });
  if (!job) throw new UserFacingError("Job not found.");
  if (!WORKABLE.includes(job.status)) throw new UserFacingError("Only open, in-progress or complete jobs hold stock.");
  return db.$transaction(async (tx) => {
    let fromRequests = 0;
    const waiting = await tx.jobRequirement.findMany({
      where: {
        companyId: ctx.companyId,
        jobId,
        status: "OPEN",
        partId: { not: null },
        jobMaterialId: { not: null },
        allocations: { none: {} },
        rfqLinks: { none: {} },
      },
      orderBy: { createdAt: "asc" },
    });
    for (const r of waiting) {
      const m = await tx.jobMaterial.findFirst({ where: { id: r.jobMaterialId!, companyId: ctx.companyId } });
      if (!m) continue;
      const { available } = await availableInTx(tx, ctx.companyId, r.partId!, m.id);
      const free = Prisma.Decimal.max(available.sub(m.reserved), 0);
      const hold = Prisma.Decimal.min(free, r.quantity);
      if (hold.lte(0)) continue;
      await tx.jobMaterial.updateMany({ where: { id: m.id, companyId: ctx.companyId }, data: { reserved: m.reserved.add(hold) } });
      const rest = r.quantity.sub(hold);
      await tx.jobRequirement.updateMany({
        where: { id: r.id, companyId: ctx.companyId },
        data: rest.gt(0) ? { quantity: rest } : { status: "CANCELLED" },
      });
      fromRequests++;
    }
    const planned = await planJobStockInTx(tx, ctx, jobId);
    return { reserved: planned.reserved + fromRequests, requested: planned.requested };
  });
}

/** The message shown after the button. */
export function reserveMessage(r: { reserved: number; requested: number }) {
  if (!r.reserved && !r.requested) return "Nothing to do: every material is already reserved, requested, on order or issued.";
  const parts = [];
  if (r.reserved) parts.push(`reserved stock for ${r.reserved} material${r.reserved === 1 ? "" : "s"}`);
  if (r.requested) parts.push(`asked Purchasing to buy ${r.requested} item${r.requested === 1 ? "" : "s"}`);
  const s = parts.join(" and ");
  return `${s[0].toUpperCase()}${s.slice(1)}.`;
}
