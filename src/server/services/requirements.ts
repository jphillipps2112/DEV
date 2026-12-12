import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { tenantDb } from "../db/tenant";
import { requireRole } from "../auth/permissions";
import type { AuthContext } from "../auth/sessions";
import { UserFacingError } from "./errors";
import { dateField, decimalField, optionalText } from "./validation";
import { roundQty } from "./inventory-math";
import { createPurchaseOrder, poNumberLabel } from "./purchasing";
import { partLabel } from "./parts";
import { jobNumberLabel } from "./jobs";
import { formatQty } from "@/lib/quantity";
import { coverageInTx } from "./job-pull";

/**
 * Job requirements: material a job needs that has to be bought (not taken from stock). They sit
 * in Purchasing until a PO line covers them; a PO line can carry several jobs' requirements plus
 * extra for stock. Quantities are in the material's unit (a part's stock unit). Admin and Office.
 */

type Ctx = Pick<AuthContext, "companyId" | "userId" | "role"> & { userName?: string };
const CAN_USE = ["ADMIN", "OFFICE"] as const;
const WORKABLE = ["OPEN", "IN_PROGRESS", "COMPLETE"] as const;
const ZERO = new Prisma.Decimal(0);

const optionalQty = z
  .string()
  .optional()
  .transform((v) => (v && v.trim() ? v : undefined))
  .pipe(
    decimalField("quantity", { places: 4, max: 99_999_999 })
      .refine((v) => Number(v) > 0, { error: "Must be more than 0." })
      .optional(),
  );

const optionalDate = z
  .string()
  .optional()
  .transform((v) => (v && v.trim() ? v : undefined))
  .pipe(dateField("date").optional());

type AllocForCount = { quantity: Prisma.Decimal; quantityReceived: Prisma.Decimal; line: { purchaseOrder: { status: string } } };

/** How much a set of PO allocations has bought: cancelled POs count nothing, closed-short ones only what came. */
export function orderedOf(allocs: AllocForCount[]) {
  return allocs.reduce((s, a) => {
    const status = a.line.purchaseOrder.status;
    if (status === "CANCELLED") return s;
    if (status === "CLOSED") return s.add(a.quantityReceived);
    return s.add(a.quantity);
  }, ZERO);
}

export const allocInclude = {
  allocations: {
    include: { line: { select: { stockFactor: true, purchaseOrder: { select: { id: true, number: true, status: true } } } } },
  },
} as const;

// ---------- creating ----------

export const requirementSchema = z.object({
  /** Blank = what the job still needs: total − issued − already requested. */
  quantity: optionalQty,
  neededBy: optionalDate,
  note: optionalText(200),
});

/** "Buy for this job": asks Purchasing to buy material for a job's material line. */
export async function createRequirement(ctx: Ctx, jobMaterialId: string, input: z.input<typeof requirementSchema> = {}) {
  requireRole(ctx, ...CAN_USE);
  const data = requirementSchema.parse(input);
  const db = tenantDb(ctx.companyId);
  const m = await db.jobMaterial.findFirst({
    where: { id: jobMaterialId },
    include: {
      job: { select: { id: true, status: true, quantity: true, dueDate: true } },
      part: { select: { type: true } },
    },
  });
  if (!m) throw new UserFacingError("Material not found.");
  if (!(WORKABLE as readonly string[]).includes(m.job.status)) throw new UserFacingError("This job is closed.");
  if (m.part?.type === "MANUFACTURED") throw new UserFacingError("This is made in house (on a job), not bought.");
  let quantity: Prisma.Decimal;
  if (data.quantity) {
    quantity = new Prisma.Decimal(data.quantity);
  } else {
    const { coverage } = await db.$transaction((tx) => coverageInTx(tx, ctx.companyId, m.jobId));
    quantity = coverage.get(m.id)?.left ?? ZERO;
    if (quantity.lte(0)) throw new UserFacingError("Nothing left to buy for this material; enter a quantity to buy more.");
  }
  return db.jobRequirement.create({
    data: {
      companyId: ctx.companyId,
      jobId: m.jobId,
      jobMaterialId: m.id,
      partId: m.partId,
      description: m.description,
      unit: m.unit,
      quantity,
      neededBy: data.neededBy ?? m.job.dueDate,
      note: data.note,
      createdByName: ctx.userName,
    },
  });
}

/** Withdraws a request to buy. Anything already on a PO for it stays bought for the job. */
export async function cancelRequirement(ctx: Ctx, id: string) {
  requireRole(ctx, ...CAN_USE);
  const db = tenantDb(ctx.companyId);
  const r = await db.jobRequirement.findFirst({ where: { id } });
  if (!r) throw new UserFacingError("Requirement not found.");
  await db.jobRequirement.update({ where: { id }, data: { status: "CANCELLED" } });
  return r.jobId;
}

// ---------- reading ----------

export async function listRequirements(ctx: Ctx, opts: { show?: "TO_BUY" | "OPEN"; search?: string } = {}) {
  requireRole(ctx, ...CAN_USE);
  const q = opts.search?.trim();
  const rows = await tenantDb(ctx.companyId).jobRequirement.findMany({
    where: {
      status: "OPEN",
      job: { status: { in: [...WORKABLE] } },
      ...(q
        ? {
            OR: [
              { description: { contains: q, mode: "insensitive" as const } },
              { job: { customer: { name: { contains: q, mode: "insensitive" as const } } } },
            ],
          }
        : {}),
    },
    include: {
      job: { select: { id: true, number: true, subNumber: true, customer: { select: { name: true } } } },
      part: { select: { id: true, partNumber: true, revision: true, stockUnit: true, buyUnit: true, buyToStockFactor: true, onHand: true } },
      ...allocInclude,
    },
    orderBy: [{ neededBy: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }],
    take: 1000,
  });
  const view = rows.map((r) => {
    const ordered = orderedOf(r.allocations);
    const toBuy = Prisma.Decimal.max(r.quantity.sub(ordered), 0);
    const pos = new Map<string, { id: string; label: string }>();
    for (const a of r.allocations) {
      if (a.line.purchaseOrder.status !== "CANCELLED") pos.set(a.line.purchaseOrder.id, { id: a.line.purchaseOrder.id, label: poNumberLabel(a.line.purchaseOrder.number) });
    }
    return {
      id: r.id,
      job: { id: r.job.id, label: jobNumberLabel(r.job.number, r.job.subNumber), customer: r.job.customer?.name ?? "For stock" },
      part: r.part ? { id: r.part.id, label: partLabel(r.part) } : null,
      description: r.description,
      unit: r.unit,
      quantity: formatQty(r.quantity),
      ordered: formatQty(ordered),
      toBuy: formatQty(toBuy),
      needsBuying: toBuy.gt(0),
      onHand: r.part ? formatQty(r.part.onHand) : null,
      neededBy: r.neededBy,
      note: r.note,
      createdByName: r.createdByName,
      createdAt: r.createdAt,
      pos: [...pos.values()],
    };
  });
  return opts.show === "OPEN" ? view : view.filter((r) => r.needsBuying);
}

/** Per job material line: what Purchasing has been asked for and what is on order (for the job page). */
export async function materialSupply(ctx: Ctx, jobId: string) {
  requireRole(ctx, ...CAN_USE);
  const db = tenantDb(ctx.companyId);
  const [reqs, allocs] = await Promise.all([
    db.jobRequirement.findMany({ where: { jobId, status: "OPEN" }, include: allocInclude }),
    db.poLineAllocation.findMany({
      where: { jobId },
      include: { line: { select: { stockFactor: true, purchaseOrder: { select: { id: true, number: true, status: true } } } } },
    }),
  ]);
  const out = new Map<string, { toBuy: string; onOrder: string; pos: { id: string; label: string }[] }>();
  const get = (id: string) => out.get(id) ?? { toBuy: "0", onOrder: "0", pos: [] };
  for (const r of reqs) {
    if (!r.jobMaterialId) continue;
    const cur = get(r.jobMaterialId);
    const left = Prisma.Decimal.max(r.quantity.sub(orderedOf(r.allocations)), 0);
    out.set(r.jobMaterialId, { ...cur, toBuy: formatQty(new Prisma.Decimal(cur.toBuy).add(left)) });
  }
  for (const a of allocs) {
    if (!a.jobMaterialId) continue;
    const status = a.line.purchaseOrder.status;
    if (status === "CANCELLED" || status === "CLOSED" || status === "RECEIVED") continue;
    const waiting = a.quantity.sub(a.quantityReceived);
    if (waiting.lte(0)) continue;
    const cur = get(a.jobMaterialId);
    const label = poNumberLabel(a.line.purchaseOrder.number);
    out.set(a.jobMaterialId, {
      ...cur,
      onOrder: formatQty(new Prisma.Decimal(cur.onOrder).add(waiting)),
      pos: cur.pos.some((p) => p.id === a.line.purchaseOrder.id) ? cur.pos : [...cur.pos, { id: a.line.purchaseOrder.id, label }],
    });
  }
  return out;
}

// ---------- buying ----------

/** Stock units → what to buy in the part's buy unit: rounded up to whole buy units and at least the minimum order. */
export function buyQuantity(
  part: { buyUnit: string | null; buyToStockFactor: Prisma.Decimal; minOrderQty: Prisma.Decimal | null },
  stock: Prisma.Decimal,
) {
  const factor = part.buyUnit ? part.buyToStockFactor : new Prisma.Decimal(1);
  let buy = part.buyUnit ? stock.div(factor).toDecimalPlaces(0, Prisma.Decimal.ROUND_UP) : roundQty(stock);
  if (part.minOrderQty && buy.lt(part.minOrderQty)) buy = part.minOrderQty;
  return buy;
}

/** An outside service's planned price per piece: cost per piece plus the lot charge spread over the job. */
export function outsidePrice(op: { outsideCostPerPiece: Prisma.Decimal; outsideLotCharge: Prisma.Decimal }, quantity: number) {
  return op.outsideCostPerPiece.add(quantity > 0 ? op.outsideLotCharge.div(quantity) : 0).toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP);
}

export const buySchema = z.object({
  supplierId: z.string({ error: "Choose a supplier." }).min(1, { error: "Choose a supplier." }),
  /** Add to this draft PO of the supplier; blank = start a new PO. */
  poId: optionalText(100),
  requirementIds: z.array(z.string()).min(1, { error: "Tick at least one requirement." }),
});

/**
 * Puts requirements on a purchase order (a new draft, or one of the supplier's drafts). One line per
 * part, rounded up to whole buy units and at least the minimum order; the rounding extra goes to
 * stock. Each requirement becomes a job portion of its line. Typed-in requirements get a line each.
 * Prices start at the part's cost (typed-in: the job's planned cost) and can be changed on the draft.
 */
export async function createPoFromRequirements(ctx: Ctx, input: z.input<typeof buySchema>) {
  requireRole(ctx, ...CAN_USE);
  const data = buySchema.parse(input);
  const db = tenantDb(ctx.companyId);
  const reqs = await db.jobRequirement.findMany({
    where: { id: { in: data.requirementIds }, status: "OPEN", job: { status: { in: [...WORKABLE] } } },
    include: {
      part: true,
      jobMaterial: { select: { unitCost: true } },
      jobOperation: { select: { outsideCostPerPiece: true, outsideLotCharge: true } },
      job: { select: { quantity: true } },
      ...allocInclude,
    },
    orderBy: { createdAt: "asc" },
  });
  if (reqs.length !== new Set(data.requirementIds).size) throw new UserFacingError("Some of those requirements are no longer open; refresh the list.");
  const open = reqs
    .map((r) => ({ r, toBuy: r.quantity.sub(orderedOf(r.allocations)) }))
    .filter((x) => x.toBuy.gt(0));
  if (open.length === 0) throw new UserFacingError("Those requirements are already on order.");
  for (const { r } of open) {
    if (r.part && !r.part.active) throw new UserFacingError(`${partLabel(r.part)} is archived.`);
  }

  let poId = data.poId;
  if (poId) {
    const po = await db.purchaseOrder.findFirst({ where: { id: poId } });
    if (!po || po.supplierId !== data.supplierId) throw new UserFacingError("Purchase order not found.");
    if (po.status !== "DRAFT") throw new UserFacingError("Only a draft purchase order can take more lines.");
  } else {
    poId = (await createPurchaseOrder(ctx, { supplierId: data.supplierId })).id;
  }

  // Group part requirements by part; typed-in ones stay on their own.
  const groups = new Map<string, typeof open>();
  for (const x of open) {
    const key = x.r.partId ?? `typed:${x.r.id}`;
    groups.set(key, [...(groups.get(key) ?? []), x]);
  }

  await db.$transaction(async (tx) => {
    const last = await tx.purchaseOrderLine.findFirst({
      where: { companyId: ctx.companyId, purchaseOrderId: poId },
      orderBy: { sequence: "desc" },
      select: { sequence: true },
    });
    let sequence = last?.sequence ?? 0;
    for (const items of groups.values()) {
      const first = items[0].r;
      const need = items.reduce((s, x) => s.add(x.toBuy), ZERO); // stock units
      let line;
      if (first.part) {
        const part = first.part;
        const factor = part.buyUnit ? part.buyToStockFactor : new Prisma.Decimal(1);
        const toBuyUnits = (stock: Prisma.Decimal, f = factor) => {
          let buy = part.buyUnit ? stock.div(f).toDecimalPlaces(0, Prisma.Decimal.ROUND_UP) : roundQty(stock.div(f));
          if (part.minOrderQty && buy.lt(part.minOrderQty)) buy = part.minOrderQty;
          return buy;
        };
        // The draft already buys this part: the jobs join that line (one line per part). Its extra for
        // stock is used first, then the line grows.
        const existing = await tx.purchaseOrderLine.findFirst({
          where: { companyId: ctx.companyId, purchaseOrderId: poId, partId: part.id },
          include: { allocations: { select: { quantity: true } } },
          orderBy: { sequence: "asc" },
        });
        if (existing) {
          const forJobs = existing.allocations.reduce((s, a) => s.add(a.quantity), ZERO).add(need);
          const buy = Prisma.Decimal.max(existing.quantity, toBuyUnits(forJobs, existing.stockFactor));
          line = await tx.purchaseOrderLine.update({ where: { id: existing.id }, data: { quantity: buy } });
        } else {
          sequence += 10;
          line = await tx.purchaseOrderLine.create({
            data: {
              companyId: ctx.companyId,
              purchaseOrderId: poId!,
              sequence,
              partId: part.id,
              description: `${partLabel(part)} — ${part.description}`,
              quantity: toBuyUnits(need),
              unit: part.buyUnit ?? part.stockUnit,
              stockFactor: factor,
              unitPrice: part.unitCost ?? 0,
            },
          });
        }
      } else {
        sequence += 10;
        line = await tx.purchaseOrderLine.create({
          data: {
            companyId: ctx.companyId,
            purchaseOrderId: poId!,
            sequence,
            partId: null,
            description: first.description,
            quantity: roundQty(need),
            unit: first.unit,
            stockFactor: 1,
            unitPrice: first.jobMaterial?.unitCost ?? (first.jobOperation ? outsidePrice(first.jobOperation, first.job.quantity) : 0),
          },
        });
      }
      for (const { r, toBuy } of items) {
        const same = await tx.poLineAllocation.findFirst({ where: { companyId: ctx.companyId, poLineId: line.id, requirementId: r.id } });
        if (same) {
          await tx.poLineAllocation.update({ where: { id: same.id }, data: { quantity: same.quantity.add(roundQty(toBuy)) } });
          continue;
        }
        await tx.poLineAllocation.create({
          data: {
            companyId: ctx.companyId,
            poLineId: line.id,
            jobId: r.jobId,
            jobMaterialId: r.jobMaterialId,
            requirementId: r.id,
            quantity: roundQty(toBuy),
          },
        });
      }
    }
  });
  return poId;
}

/** The supplier's draft POs, to add requirements to. */
export async function draftPosBySupplier(ctx: Ctx) {
  requireRole(ctx, ...CAN_USE);
  const pos = await tenantDb(ctx.companyId).purchaseOrder.findMany({
    where: { status: "DRAFT" },
    select: { id: true, number: true, supplierId: true },
    orderBy: { number: "asc" },
  });
  return pos.map((p) => ({ id: p.id, label: poNumberLabel(p.number), supplierId: p.supplierId }));
}
