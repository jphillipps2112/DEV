import { Prisma } from "@/generated/prisma/client";
import { tenantDb } from "../db/tenant";
import { requireRole } from "../auth/permissions";
import type { AuthContext } from "../auth/sessions";
import { UserFacingError } from "./errors";
import { poNumberLabel, receiverNumberLabel } from "./purchasing";
import { jobNumberLabel } from "./jobs";
import { formatQty } from "@/lib/quantity";

/**
 * The Receiving screen (owner 2026-12-11): purchase orders waiting for deliveries, and the numbered receivers
 * (RCV-1001) booked so far. Booking a receiver is `receiveDelivery` in purchasing.ts. Admin and Office.
 */

type Ctx = Pick<AuthContext, "companyId" | "userId" | "role">;
const CAN_USE = ["ADMIN", "OFFICE"] as const;

const words = (q?: string) => (q ?? "").toLowerCase().split(/\s+/).filter(Boolean);

/** Ordered and partly received POs with something still to come; every word must match the PO, supplier, a line or a job. */
export async function waitingToArrive(ctx: Ctx, search?: string) {
  requireRole(ctx, ...CAN_USE);
  const rows = await tenantDb(ctx.companyId).purchaseOrder.findMany({
    where: { status: { in: ["ORDERED", "PARTIAL"] } },
    include: {
      supplier: { select: { id: true, name: true } },
      lines: {
        orderBy: { sequence: "asc" },
        include: { allocations: { include: { job: { select: { number: true, subNumber: true, dueDate: true } } } } },
      },
    },
    take: 1000,
  });
  const out = rows.map((po) => {
    const open = po.lines.filter((l) => l.quantityReceived.lt(l.quantity));
    const jobs = new Map<string, Date>();
    for (const l of open) for (const a of l.allocations) if (a.quantityReceived.lt(a.quantity)) jobs.set(jobNumberLabel(a.job.number, a.job.subNumber), a.job.dueDate);
    const lineDue = open.map((l) => l.dueDate ?? po.dueDate).filter((d): d is Date => !!d);
    const due = lineDue.length ? new Date(Math.min(...lineDue.map((d) => d.getTime()))) : null;
    const jobDue = jobs.size ? new Date(Math.min(...[...jobs.values()].map((d) => d.getTime()))) : null;
    return {
      id: po.id,
      label: poNumberLabel(po.number),
      number: po.number,
      status: po.status,
      supplier: po.supplier,
      orderedAt: po.orderedAt,
      due,
      jobDue,
      jobs: [...jobs.keys()],
      items: open.map((l) => `${l.description} (${formatQty(l.quantity.sub(l.quantityReceived))} ${l.unit} to come)`),
      text: [poNumberLabel(po.number), po.supplier.name, ...open.map((l) => l.description), ...jobs.keys()].join(" ").toLowerCase(),
    };
  });
  const ws = words(search);
  return out
    .filter((p) => p.items.length > 0 && ws.every((w) => p.text.includes(w)))
    .sort((a, b) => (a.due?.getTime() ?? Infinity) - (b.due?.getTime() ?? Infinity) || a.number - b.number)
    .map(({ text: _t, ...p }) => p);
}

/** Receivers, newest first (optionally one PO's), searchable by receiver, PO, supplier or packing slip. */
export async function listReceivers(ctx: Ctx, opts: { search?: string; purchaseOrderId?: string } = {}) {
  requireRole(ctx, ...CAN_USE);
  const rows = await tenantDb(ctx.companyId).receiver.findMany({
    where: opts.purchaseOrderId ? { purchaseOrderId: opts.purchaseOrderId } : {},
    include: {
      supplier: { select: { id: true, name: true } },
      purchaseOrder: { select: { id: true, number: true } },
      _count: { select: { receipts: true } },
    },
    orderBy: { number: "desc" },
    take: 500,
  });
  const ws = words(opts.search);
  return rows
    .map((r) => ({
      id: r.id,
      label: receiverNumberLabel(r.number),
      receivedAt: r.receivedAt,
      po: { id: r.purchaseOrder.id, label: poNumberLabel(r.purchaseOrder.number) },
      supplier: r.supplier,
      packingSlip: r.packingSlip,
      lines: r._count.receipts,
      byName: r.byName,
    }))
    .filter((r) => {
      const text = [r.label, r.po.label, r.supplier.name, r.packingSlip ?? ""].join(" ").toLowerCase();
      return ws.every((w) => text.includes(w));
    });
}

export async function getReceiver(ctx: Ctx, id: string) {
  requireRole(ctx, ...CAN_USE);
  const r = await tenantDb(ctx.companyId).receiver.findFirst({
    where: { id },
    include: {
      supplier: { select: { id: true, name: true } },
      purchaseOrder: { select: { id: true, number: true } },
      receipts: {
        orderBy: { line: { sequence: "asc" } },
        include: {
          line: { select: { sequence: true, description: true, unit: true, partId: true } },
          lot: { select: { lotNumber: true, location: true, certNote: true } },
        },
      },
    },
  });
  if (!r) throw new UserFacingError("Receiver not found.");
  return {
    id: r.id,
    label: receiverNumberLabel(r.number),
    receivedAt: r.receivedAt,
    po: { id: r.purchaseOrder.id, label: poNumberLabel(r.purchaseOrder.number) },
    supplier: r.supplier,
    packingSlip: r.packingSlip,
    notes: r.notes,
    byName: r.byName,
    lines: r.receipts.map((x) => ({
      id: x.id,
      sequence: x.line.sequence,
      description: x.line.description,
      quantity: formatQty(x.quantity),
      unit: x.line.unit,
      unitPrice: formatQty(x.unitPrice),
      total: x.quantity.mul(x.unitPrice).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP).toFixed(2),
      stocked: x.line.partId !== null,
      lotNumber: x.lot?.lotNumber ?? null,
      location: x.lot?.location ?? null,
      certNote: x.lot?.certNote ?? null,
      distribution: x.distribution,
      note: x.note,
    })),
  };
}
