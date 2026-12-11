import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { tenantDb } from "../db/tenant";
import { requireRole } from "../auth/permissions";
import type { AuthContext } from "../auth/sessions";
import { UserFacingError } from "./errors";
import { decimalField } from "./validation";
import { getValuation, takeInTx, type Tx } from "./inventory";
import { availableInTx, releaseReservationInTx } from "./job-reserve";
import { roundQty } from "./inventory-math";
import { jobNumberLabel } from "./jobs";
import { poNumberLabel } from "./purchasing";
import { formatQty } from "@/lib/quantity";

/**
 * Pulling material for a job. The pull screen checks stock for every bought-in material the job
 * still needs and, by default, takes it out of stock onto the job (oldest lots first, so the lot/heat
 * number and bin are recorded). Line by line the user can instead buy it (a job requirement in
 * Purchasing) or leave it (e.g. for backflush). Stock that runs short becomes a requirement too.
 * The pull ticket is the printed list for operators: what went to the job from which lot and bin.
 */

type Ctx = Pick<AuthContext, "companyId" | "userId" | "role"> & { userName?: string };
const CAN_MANAGE = ["ADMIN", "OFFICE"] as const;
const CAN_VIEW = ["ADMIN", "OFFICE", "SHOP_FLOOR"] as const;
const WORKABLE: ("OPEN" | "IN_PROGRESS" | "COMPLETE")[] = ["OPEN", "IN_PROGRESS", "COMPLETE"];
const ZERO = new Prisma.Decimal(0);
const OPEN_PO = ["DRAFT", "ORDERED", "PARTIAL"];

export type PullAction = "TAKE" | "BUY" | "LEAVE";

/**
 * Per job material line: how much is already covered. Issued from stock (net of returns), typed-in
 * material received on POs, requests to buy not yet received, PO portions for the job (without a
 * request) not yet received, and stock held (reserved) for it. What's left = needed − covered.
 */
export async function coverageInTx(tx: Tx, companyId: string, jobId: string) {
  const [materials, reqs, allocs] = await Promise.all([
    tx.jobMaterial.findMany({
      where: { companyId, jobId },
      include: { job: { select: { quantity: true } }, part: { select: { type: true } }, stockMoves: { select: { quantity: true } } },
      orderBy: { sequence: "asc" },
    }),
    tx.jobRequirement.findMany({
      where: { companyId, jobId, status: "OPEN" },
      include: { allocations: { select: { quantityReceived: true } } },
    }),
    tx.poLineAllocation.findMany({
      where: { companyId, jobId },
      include: { line: { select: { partId: true, purchaseOrder: { select: { status: true } } } } },
    }),
  ]);
  const out = new Map<
    string,
    { needed: Prisma.Decimal; issued: Prisma.Decimal; received: Prisma.Decimal; pending: Prisma.Decimal; held: Prisma.Decimal; left: Prisma.Decimal }
  >();
  for (const m of materials) {
    if (m.part?.type === "MANUFACTURED") continue;
    const needed = m.quantityPer.mul(m.job.quantity);
    const issued = m.stockMoves.reduce((s, mv) => s.sub(mv.quantity), ZERO);
    let received = ZERO;
    let pending = ZERO;
    for (const r of reqs.filter((x) => x.jobMaterialId === m.id)) {
      const got = r.allocations.reduce((s, a) => s.add(a.quantityReceived), ZERO);
      pending = pending.add(Prisma.Decimal.max(r.quantity.sub(got), 0));
    }
    for (const a of allocs.filter((x) => x.jobMaterialId === m.id)) {
      if (!m.partId) received = received.add(a.quantityReceived); // typed-in: received = used
      if (!a.requirementId && OPEN_PO.includes(a.line.purchaseOrder.status)) {
        pending = pending.add(Prisma.Decimal.max(a.quantity.sub(a.quantityReceived), 0));
      }
    }
    const open = Prisma.Decimal.max(needed.sub(issued).sub(received).sub(pending).toDecimalPlaces(4, Prisma.Decimal.ROUND_UP), 0);
    // Stock held on the shelf for this line (never more than is still needed).
    const held = Prisma.Decimal.min(m.reserved, open);
    out.set(m.id, { needed, issued, received, pending, held, left: open.sub(held) });
  }
  return { materials, coverage: out };
}

async function workableJob(ctx: Ctx, jobId: string) {
  const job = await tenantDb(ctx.companyId).job.findFirst({ where: { id: jobId } });
  if (!job) throw new UserFacingError("Job not found.");
  return job;
}

// ---------- the pull screen ----------

/** What the job still needs, what stock has, and what the default pull would take (lot + bin). */
export async function getPullPlan(ctx: Ctx, jobId: string) {
  requireRole(ctx, ...CAN_MANAGE);
  const job = await workableJob(ctx, jobId);
  const db = tenantDb(ctx.companyId);
  const { materials, coverage } = await db.$transaction((tx) => coverageInTx(tx, ctx.companyId, jobId));
  const partIds = materials.flatMap((m) => (m.partId && coverage.has(m.id) ? [m.partId] : []));
  const [parts, lots, heldRows] = await Promise.all([
    db.part.findMany({ where: { id: { in: partIds } }, select: { id: true, onHand: true } }),
    db.inventoryLot.findMany({
      where: { partId: { in: partIds }, quantityRemaining: { gt: 0 } },
      orderBy: [{ receivedAt: "asc" }, { createdAt: "asc" }],
    }),
    db.jobMaterial.groupBy({
      by: ["partId"],
      where: { partId: { in: partIds }, reserved: { gt: 0 }, job: { status: { in: WORKABLE } } },
      _sum: { reserved: true },
    }),
  ]);
  const heldAll = new Map(heldRows.map((h) => [h.partId!, h._sum.reserved ?? ZERO]));
  // Stock is shared between lines for the same part: preview each line from what earlier lines leave.
  const lotLeft = new Map(lots.map((l) => [l.id, l.quantityRemaining]));
  const usedFromPart = new Map<string, Prisma.Decimal>();
  const lines = materials.flatMap((m) => {
    const c = coverage.get(m.id);
    if (!c) return [];
    const onHand = parts.find((p) => p.id === m.partId)?.onHand ?? ZERO;
    const stocked = m.partId !== null;
    const toPull = c.held.add(c.left);
    // Free for this line: on hand less what other lines (any job) hold, less what earlier lines here take.
    let free = ZERO;
    if (stocked) {
      const others = (heldAll.get(m.partId!) ?? ZERO).sub(m.reserved);
      free = Prisma.Decimal.max(onHand.sub(others).sub(usedFromPart.get(m.partId!) ?? ZERO), 0);
    }
    const defaultAction: PullAction | null = toPull.lte(0)
      ? null
      : !stocked
        ? "BUY"
        : m.issueMethod === "BACKFLUSH"
          ? "LEAVE"
          : free.gt(0)
            ? "TAKE"
            : "BUY";
    // Preview the lots a default pull takes (oldest first).
    const preview: { lotNumber: string | null; location: string | null; quantity: string }[] = [];
    if (defaultAction === "TAKE") {
      let want = Prisma.Decimal.min(toPull, free);
      usedFromPart.set(m.partId!, (usedFromPart.get(m.partId!) ?? ZERO).add(want));
      for (const l of lots) {
        if (l.partId !== m.partId || want.lte(0)) continue;
        const take = Prisma.Decimal.min(want, lotLeft.get(l.id)!);
        if (take.lte(0)) continue;
        preview.push({ lotNumber: l.lotNumber, location: l.location, quantity: formatQty(take) });
        lotLeft.set(l.id, lotLeft.get(l.id)!.sub(take));
        want = want.sub(take);
      }
    }
    const short = defaultAction === "TAKE" ? Prisma.Decimal.max(toPull.sub(free), 0) : ZERO;
    return [{
      id: m.id,
      description: m.description,
      unit: m.unit,
      stocked,
      backflush: m.issueMethod === "BACKFLUSH",
      needed: formatQty(c.needed),
      issued: formatQty(c.issued.add(c.received)),
      pending: formatQty(c.pending),
      /** Held on the shelf for this job. */
      reserved: formatQty(c.held),
      left: formatQty(c.left),
      /** What a pull takes from stock: the reserved stock plus anything still needed. */
      toPull: formatQty(toPull),
      onHand: stocked ? formatQty(onHand) : null,
      defaultAction,
      preview,
      /** With the default pull, this much is missing from stock and goes to Purchasing. */
      short: short.gt(0) ? formatQty(short) : null,
    }];
  });
  return { job: { id: job.id, label: jobNumberLabel(job.number, job.subNumber), status: job.status, workable: (WORKABLE as string[]).includes(job.status) }, lines };
}

const choiceSchema = z.object({
  materialId: z.string().min(1),
  action: z.enum(["TAKE", "BUY", "LEAVE"]),
  quantity: z
    .string()
    .optional()
    .transform((v) => (v && v.trim() ? v : undefined))
    .pipe(decimalField("quantity", { places: 4, max: 99_999_999 }).optional()),
});
export const pullSchema = z.array(choiceSchema);

/**
 * Does the pull: TAKE issues from stock (oldest lots first; whatever stock can't cover becomes a
 * job requirement), BUY creates a job requirement, LEAVE does nothing. Quantities default to what's
 * left. All or nothing.
 */
export async function pullMaterials(ctx: Ctx, jobId: string, input: z.input<typeof pullSchema>) {
  requireRole(ctx, ...CAN_MANAGE);
  const choices = pullSchema.parse(input);
  const job = await workableJob(ctx, jobId);
  if (!(WORKABLE as string[]).includes(job.status)) throw new UserFacingError("This job is closed.");
  const method = await getValuation(ctx.companyId);
  const label = jobNumberLabel(job.number, job.subNumber);
  return tenantDb(ctx.companyId).$transaction(async (tx) => {
    const { materials, coverage } = await coverageInTx(tx, ctx.companyId, jobId);
    let taken = 0;
    let requested = 0;
    const request = async (m: (typeof materials)[number], quantity: Prisma.Decimal, note: string | null) => {
      await tx.jobRequirement.create({
        data: {
          companyId: ctx.companyId,
          jobId,
          jobMaterialId: m.id,
          partId: m.partId,
          description: m.description,
          unit: m.unit,
          quantity: roundQty(quantity),
          neededBy: job.dueDate,
          note,
          createdByName: ctx.userName,
        },
      });
      requested++;
    };
    for (const c of choices) {
      if (c.action === "LEAVE") continue;
      const m = materials.find((x) => x.id === c.materialId);
      const cov = coverage.get(c.materialId);
      if (!m || !cov) throw new UserFacingError("Material not found.");
      const quantity = c.quantity !== undefined ? new Prisma.Decimal(c.quantity) : c.action === "BUY" ? cov.left : cov.held.add(cov.left);
      if (quantity.lte(0)) continue;
      if (c.action === "BUY") {
        await request(m, quantity, null);
        continue;
      }
      if (!m.partId) throw new UserFacingError(`${m.description} is typed in, not kept in stock; buy it instead.`);
      // Its own reservation plus whatever other jobs don't hold.
      const { available } = await availableInTx(tx, ctx.companyId, m.partId, m.id);
      const take = Prisma.Decimal.min(quantity, available);
      if (take.gt(0)) {
        await takeInTx(tx, ctx, method, m.partId, take, { kind: "ISSUE", jobId, jobMaterialId: m.id, note: `Pulled for ${label}` });
        await releaseReservationInTx(tx, ctx.companyId, m.id, take);
        taken++;
      }
      const short = quantity.sub(take);
      if (short.gt(0)) await request(m, short, "Short in stock when pulled");
    }
    return { taken, requested };
  });
}

// ---------- the pull ticket ----------

/** What has gone to the job, by lot and bin, plus what is still coming. Everyone; no prices. */
export async function getPullTicket(ctx: Ctx, jobId: string) {
  requireRole(ctx, ...CAN_VIEW);
  await workableJob(ctx, jobId);
  const db = tenantDb(ctx.companyId);
  const [{ materials, coverage }, moves, allocs] = await Promise.all([
    db.$transaction((tx) => coverageInTx(tx, ctx.companyId, jobId)),
    db.stockMove.findMany({
      where: { jobId, lotId: { not: null } },
      include: { lot: { select: { id: true, lotNumber: true, location: true, certNote: true, receivedAt: true } } },
      orderBy: { createdAt: "asc" },
    }),
    db.poLineAllocation.findMany({
      where: { jobId },
      include: { line: { select: { purchaseOrder: { select: { number: true, status: true } } } } },
    }),
  ]);
  // Where reserved stock sits: the oldest lots first (what a pull would take).
  const heldParts = materials.flatMap((m) => (m.partId && coverage.get(m.id)?.held.gt(0) ? [m.partId] : []));
  const shelf = heldParts.length
    ? await db.inventoryLot.findMany({
        where: { partId: { in: heldParts }, quantityRemaining: { gt: 0 } },
        orderBy: [{ receivedAt: "asc" }, { createdAt: "asc" }],
      })
    : [];
  const lines = materials.flatMap((m) => {
    const c = coverage.get(m.id);
    if (!c) return [];
    const reservedLots: { lotNumber: string | null; location: string | null; quantity: string }[] = [];
    let want = c.held;
    for (const l of shelf) {
      if (l.partId !== m.partId || want.lte(0)) continue;
      const q = Prisma.Decimal.min(want, l.quantityRemaining);
      reservedLots.push({ lotNumber: l.lotNumber, location: l.location, quantity: formatQty(q) });
      want = want.sub(q);
    }
    // Net per lot (issued − returned), oldest lot first.
    const byLot = new Map<string, { lotNumber: string | null; location: string | null; certNote: string | null; receivedAt: Date; quantity: Prisma.Decimal }>();
    for (const mv of moves.filter((x) => x.jobMaterialId === m.id && x.lot)) {
      const cur = byLot.get(mv.lot!.id) ?? { lotNumber: mv.lot!.lotNumber, location: mv.lot!.location, certNote: mv.lot!.certNote, receivedAt: mv.lot!.receivedAt, quantity: ZERO };
      byLot.set(mv.lot!.id, { ...cur, quantity: cur.quantity.sub(mv.quantity) });
    }
    const pos = [
      ...new Set(
        allocs
          .filter((a) => a.jobMaterialId === m.id && OPEN_PO.includes(a.line.purchaseOrder.status) && a.quantity.gt(a.quantityReceived))
          .map((a) => poNumberLabel(a.line.purchaseOrder.number)),
      ),
    ];
    return [{
      id: m.id,
      description: m.description,
      unit: m.unit,
      stocked: m.partId !== null,
      backflush: m.issueMethod === "BACKFLUSH",
      needed: formatQty(c.needed),
      issued: formatQty(c.issued.add(c.received)),
      lots: [...byLot.values()]
        .filter((l) => l.quantity.gt(0))
        .sort((a, b) => a.receivedAt.getTime() - b.receivedAt.getTime())
        .map((l) => ({ lotNumber: l.lotNumber, location: l.location, certNote: l.certNote, quantity: formatQty(l.quantity) })),
      coming: c.pending.gt(0) ? formatQty(c.pending) : null,
      /** Held on the shelf for the job, not yet pulled, and where it is. */
      reserved: c.held.gt(0) ? formatQty(c.held) : null,
      reservedLots,
      pos,
      left: c.left.gt(0) ? formatQty(c.left) : null,
    }];
  });
  return { lines };
}
