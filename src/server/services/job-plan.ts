import { formatQty } from "@/lib/quantity";
import { Prisma, type JobOperationKind } from "@/generated/prisma/client";
import { tenantDb } from "../db/tenant";
import type { AuthContext } from "../auth/sessions";
import { explodePart } from "./bom";
import { costPerStockUnit, type BomPart } from "./bom-math";
import { partLabel } from "./parts";

/**
 * Turns a part's routing and bill of materials into what a job needs: steps and materials.
 *
 * - ONE_JOB: one job for everything. Steps of every manufactured component come first (deepest
 *   first), each marked with the component it makes, then the part's own steps. Materials are
 *   every purchased part at every level, per piece of the top part.
 * - SUB_JOBS: the main job gets the part's own steps and its direct components; each manufactured
 *   component (at any level) gets its own sub-job with its own steps and direct materials, so each
 *   has its own job cost. Components made on a sub-job appear on the job above as "made in-house".
 */

type Ctx = Pick<AuthContext, "companyId" | "userId" | "role">;

export type AssemblyMode = "ONE_JOB" | "SUB_JOBS";

export type PlanStep = {
  kind: JobOperationKind;
  workCenterId: string | null;
  vendor: string | null;
  description: string | null;
  setupHours: Prisma.Decimal;
  runMinutesPerPiece: Prisma.Decimal;
  hourlyRate: Prisma.Decimal | null;
  outsideCostPerPiece: Prisma.Decimal;
  outsideLotCharge: Prisma.Decimal;
  forPart: string | null;
  /** The part routing step it was copied from (null for quoted or typed steps). */
  sourceOpId: string | null;
};

export type PlanMaterial = {
  partId: string | null; // null = typed in (e.g. on the quote)
  description: string;
  quantityPer: Prisma.Decimal; // per piece of the job it is on
  unit: string;
  unitCost: Prisma.Decimal | null;
  forPart: string | null;
  /** Made on a sub-job: index into `subs` (0-based). */
  madeOnSub: number | null;
  /** The part routing step that uses it (BOM link); null = the job's first step. */
  sourceOpId: string | null;
  issueMethod: "MANUAL" | "BACKFLUSH";
};

export type PlanSub = {
  partId: string;
  label: string;
  quantityPerTop: Prisma.Decimal; // pieces per piece of the main job
  steps: PlanStep[];
  materials: PlanMaterial[];
};

export type JobPlan = { steps: PlanStep[]; materials: PlanMaterial[]; subs: PlanSub[] };

/** True when the part's bill of materials has a manufactured component (it is an assembly). */
export async function isAssembly(ctx: Ctx, partId: string) {
  const n = await tenantDb(ctx.companyId).bomLine.count({
    where: { parentPartId: partId, component: { type: "MANUFACTURED" } },
  });
  return n > 0;
}

/** Of these parts, the ones that are assemblies. */
export async function assemblyPartIds(ctx: Ctx, partIds: string[]) {
  if (partIds.length === 0) return new Set<string>();
  const rows = await tenantDb(ctx.companyId).bomLine.findMany({
    where: { parentPartId: { in: partIds }, component: { type: "MANUFACTURED" } },
    select: { parentPartId: true },
  });
  return new Set(rows.map((r) => r.parentPartId));
}

async function routings(ctx: Ctx, partIds: string[]) {
  const ops = await tenantDb(ctx.companyId).partOperation.findMany({
    where: { partId: { in: partIds } },
    include: { workCenter: { select: { hourlyRate: true } } },
    orderBy: { sequence: "asc" },
  });
  const byPart = new Map<string, typeof ops>();
  for (const o of ops) byPart.set(o.partId, [...(byPart.get(o.partId) ?? []), o]);
  return (partId: string, forPart: string | null): PlanStep[] =>
    (byPart.get(partId) ?? []).map((o) => ({
      kind: o.kind,
      workCenterId: o.workCenterId,
      vendor: o.vendor,
      description: o.description,
      setupHours: o.setupHours,
      runMinutesPerPiece: o.runMinutesPerPiece,
      hourlyRate: o.workCenter?.hourlyRate ?? null, // today's rate
      outsideCostPerPiece: o.costPerPiece,
      outsideLotCharge: o.lotCharge,
      forPart,
      sourceOpId: o.id,
    }));
}

/**
 * Plans a job for a part. `topSteps` replaces the part's own routing (e.g. the steps quoted on a
 * quote line); omit it to use the part's routing.
 */
export async function buildJobPlan(ctx: Ctx, partId: string, mode: AssemblyMode, topSteps?: PlanStep[]): Promise<JobPlan> {
  const { rows } = await explodePart(ctx, partId);
  const routingOf = await routings(ctx, [partId, ...rows.filter((r) => r.part.type === "MANUFACTURED").map((r) => r.partId)]);
  const label = (p: { partNumber: string; revision: string }) => partLabel(p);
  const material = (r: (typeof rows)[number], quantityPer: Prisma.Decimal, forPart: string | null, madeOnSub: number | null): PlanMaterial => ({
    partId: r.partId,
    description: `${label(r.part)} — ${r.part.description}`,
    quantityPer,
    unit: r.part.stockUnit,
    unitCost: r.part.type === "PURCHASED" ? (costPerStockUnit(r.part as BomPart)?.toDecimalPlaces(4) ?? null) : null,
    forPart,
    madeOnSub,
    sourceOpId: r.operationId,
    issueMethod: r.part.issueMethod,
  });
  // Rows are in depth-first order; a row's children follow it, one level deeper.
  const childrenOf = (i: number) => {
    const out: number[] = [];
    const level = i < 0 ? 0 : rows[i].level;
    for (let j = i + 1; j < rows.length && rows[j].level > level; j++) {
      if (rows[j].level === level + 1) out.push(j);
    }
    return out;
  };
  const top = topSteps ?? routingOf(partId, null);

  if (mode === "ONE_JOB") {
    const steps: PlanStep[] = [];
    const visit = (i: number) => {
      for (const c of childrenOf(i)) if (rows[c].part.type === "MANUFACTURED") visit(c);
      if (i < 0) return;
      // On one job, quantities are per finished piece: a component used 2 per piece takes twice
      // the run time and outside cost per piece. Setup and lot charges stay once per job.
      const per = rows[i].quantityPerTop;
      const forPart = per.eq(1) ? label(rows[i].part) : `${label(rows[i].part)} ×${formatQty(per)} per piece`;
      steps.push(
        ...routingOf(rows[i].partId, forPart).map((st) => ({
          ...st,
          runMinutesPerPiece: st.runMinutesPerPiece.mul(per).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP),
          outsideCostPerPiece: st.outsideCostPerPiece.mul(per).toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP),
        })),
      );
    };
    visit(-1);
    steps.push(...top);
    const parentLabel = (i: number) => {
      for (let j = i - 1; j >= 0; j--) if (rows[j].level === rows[i].level - 1) return label(rows[j].part);
      return null;
    };
    const materials = rows
      .map((r, i) => ({ r, i }))
      .filter(({ r }) => r.part.type === "PURCHASED")
      .map(({ r, i }) => material(r, r.quantityPerTop, r.level > 1 ? parentLabel(i) : null, null));
    return { steps, materials, subs: [] };
  }

  // SUB_JOBS: one sub-job per manufactured row, numbered in depth-first order.
  const subIndex = new Map<number, number>();
  rows.forEach((r, i) => {
    if (r.part.type === "MANUFACTURED") subIndex.set(i, subIndex.size);
  });
  const directMaterials = (i: number) =>
    childrenOf(i).map((c) => material(rows[c], rows[c].quantityPer, null, subIndex.get(c) ?? null));
  const subs: PlanSub[] = [...subIndex.keys()].map((i) => ({
    partId: rows[i].partId,
    label: label(rows[i].part),
    quantityPerTop: rows[i].quantityPerTop,
    steps: routingOf(rows[i].partId, null),
    materials: directMaterials(i),
  }));
  return { steps: top, materials: directMaterials(-1), subs };
}

/** Pieces a sub-job must make for an order: per-piece quantity × order quantity, rounded up. */
export function subJobQuantity(quantityPerTop: Prisma.Decimal, orderQuantity: number) {
  return quantityPerTop.mul(orderQuantity).toDecimalPlaces(0, Prisma.Decimal.ROUND_UP).toNumber();
}
