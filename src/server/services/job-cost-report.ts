import { Prisma } from "@/generated/prisma/client";
import { requireRole } from "../auth/permissions";
import type { AuthContext } from "../auth/sessions";
import { getJob } from "./jobs";
import { shipmentsForJob } from "./shipping";
import { jobActualLabor } from "./time-tracking";
import { toCents } from "./job-cost";
import { chargesForJob } from "./misc-charges";
import { producedForJob } from "./job-finish";
import { jobActualsInTx } from "./job-actuals";
import { tenantDb } from "../db/tenant";

/**
 * Job cost summary: estimate (planned) against actual, and profit. Admin + Office.
 *
 *   Estimate, per in-house step = (setup h + run min/pc × qty ÷ 60) × the work center's all-in rate
 *            copied onto the step (what the quote used).
 *   Actual,   per in-house step = Σ its time entries: labor (hours × pay × pay class × (1 + burden))
 *            + machine (hours × machine + overhead rate).
 *   Outside  = estimate from the step's cost per piece × qty + lot charge; actual = what was received on the step's
 *            purchase order lines, at the price paid (nothing until it is received).
 *   Material = planned from the job's materials; actual = issued from stock less returns, plus typed-in
 *            material received for the job. Reserved stock is not a cost.
 *   Committed = sent POs for the job not yet received (material and outside services), shown beside actual.
 *   Timing rules: see job-actuals.ts.
 *   Revenue  = unit price × pieces shipped (order quantity until something ships), plus the order line's
 *            miscellaneous charges (tooling, handling…) when this is the line's first job.
 *   Stock    = pieces made for stock are credited back: estimate per piece × stock quantity, actual = the value
 *            they went into stock at (the job's actual cost per good piece).
 *   Profit   = revenue − cost; margin = profit ÷ revenue.
 */

type Ctx = Pick<AuthContext, "companyId" | "userId" | "userName" | "role"> & { timeZone?: string };
const D = (v: Prisma.Decimal | string | number) => new Prisma.Decimal(v);
const ZERO = D(0);

export type StepLine = {
  sequence: number;
  where: string;
  kind: "WORK_CENTER" | "OUTSIDE";
  plannedHours: string | null;
  actualSetupHours: string | null;
  actualRunHours: string | null;
  actualHours: string | null;
  good: number;
  scrap: number;
  estimate: string;
  actualLabor: string | null;
  actualMachine: string | null;
  actual: string;
  variance: string; // actual − estimate (positive = over estimate)
  noTime: boolean; // an in-house step finished without time entries
  /** Outside steps: on a sent PO, not yet received. */
  committed: string | null;
  /** Outside steps: done (or under way) but nothing received or on order for it. */
  notBought: boolean;
};

/** Margin as a percentage with one decimal, or null when there is no revenue. */
export function marginPercent(profit: Prisma.Decimal, revenue: Prisma.Decimal) {
  if (revenue.isZero()) return null;
  return profit.div(revenue).mul(100).toDecimalPlaces(1, Prisma.Decimal.ROUND_HALF_UP).toFixed(1);
}

/** One job's estimate and actual, without its sub-jobs. */
async function oneJob(ctx: Ctx, jobId: string) {
  const job = await getJob(ctx, jobId);
  const [labor, shipping, actuals] = await Promise.all([
    jobActualLabor(ctx, jobId),
    shipmentsForJob(ctx, jobId),
    tenantDb(ctx.companyId).$transaction((tx) => jobActualsInTx(tx, ctx.companyId, [jobId])),
  ]);
  const qty = D(job.quantity);

  const exact = new Map<number, { est: Prisma.Decimal; act: Prisma.Decimal; planned: Prisma.Decimal; hours: Prisma.Decimal }>();
  const steps: StepLine[] = job.operations.map((o) => {
    if (o.kind === "OUTSIDE") {
      const est = D(o.outsideCostPerPiece ?? 0).mul(qty).add(D(o.outsideLotCharge ?? 0));
      const act = actuals.outsideByStep.get(o.id) ?? ZERO;
      const committed = actuals.committedOutsideByStep.get(o.id) ?? ZERO;
      exact.set(o.sequence, { est, act, planned: ZERO, hours: ZERO });
      return {
        sequence: o.sequence,
        where: `Outside${o.vendor ? `: ${o.vendor}` : ""}${o.description ? ` · ${o.description}` : ""}`,
        kind: "OUTSIDE",
        plannedHours: null,
        actualSetupHours: null,
        actualRunHours: null,
        actualHours: null,
        good: o.quantityDone,
        scrap: o.scrapQuantity,
        estimate: toCents(est),
        actualLabor: null,
        actualMachine: null,
        actual: toCents(act),
        variance: toCents(act.sub(est)),
        noTime: false,
        committed: toCents(committed),
        notBought: o.status !== "PENDING" && act.isZero() && committed.isZero(),
      };
    }
    const hours = D(o.setupHours).add(D(o.runMinutesPerPiece).mul(qty).div(60));
    const est = o.hourlyRate === null ? ZERO : hours.mul(D(o.hourlyRate));
    const t = labor.byStep.get(o.id);
    const actualHours = t ? t.setupHours.add(t.runHours) : ZERO;
    const act = t ? t.labor.add(t.machine) : ZERO;
    exact.set(o.sequence, { est, act, planned: hours, hours: actualHours });
    return {
      sequence: o.sequence,
      where: `${o.workCenter?.name ?? "Work center"}${o.description ? ` · ${o.description}` : ""}`,
      kind: "WORK_CENTER",
      plannedHours: hours.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP).toFixed(2),
      actualSetupHours: (t?.setupHours ?? ZERO).toFixed(2),
      actualRunHours: (t?.runHours ?? ZERO).toFixed(2),
      actualHours: actualHours.toFixed(2),
      good: o.quantityDone,
      scrap: o.scrapQuantity,
      estimate: toCents(est),
      actualLabor: toCents(t?.labor ?? ZERO),
      actualMachine: toCents(t?.machine ?? ZERO),
      actual: toCents(act),
      variance: toCents(act.sub(est)),
      noTime: o.status === "DONE" && !t,
      committed: null,
      notBought: false,
    };
  });

  const sum = (xs: (string | null)[]) => xs.reduce((s, x) => s.add(x ?? 0), ZERO);
  const inHouse = steps.filter((s) => s.kind === "WORK_CENTER");
  const outside = steps.filter((s) => s.kind === "OUTSIDE");
  const exactSum = (xs: StepLine[], k: "est" | "act" | "planned" | "hours") => xs.reduce((t, s) => t.add(exact.get(s.sequence)![k]), ZERO);
  const est = {
    inHouse: exactSum(inHouse, "est"),
    outside: exactSum(outside, "est"),
    material: D(job.plannedCost!.material),
  };
  const act = {
    labor: sum(inHouse.map((s) => s.actualLabor)),
    machine: sum(inHouse.map((s) => s.actualMachine)),
    inHouse: exactSum(inHouse, "act"),
    outside: exactSum(outside, "act"),
    material: actuals.material,
  };
  const committed = { outside: actuals.committedOutside, material: actuals.committedMaterial };

  const hours = { planned: exactSum(inHouse, "planned"), actual: exactSum(inHouse, "hours") };
  return { job, labor, shipping, qty, steps, inHouse, outside, est, act, committed, hours, estimate: est.inHouse.add(est.outside).add(est.material), actual: act.inHouse.add(act.outside).add(act.material) };
}

export async function jobCostReport(ctx: Ctx, jobId: string) {
  requireRole(ctx, "ADMIN", "OFFICE");
  const { job, labor, shipping, qty, steps, est, act, committed, hours, estimate, actual } = await oneJob(ctx, jobId);
  // Sub-jobs (assemblies made as J-1001-01 …): their own estimate and actual, rolled up.
  const subs = await Promise.all(job.subJobs.map((s) => oneJob(ctx, s.id)));
  const subEstimate = subs.reduce((t, s) => t.add(s.estimate), ZERO);
  const subActual = subs.reduce((t, s) => t.add(s.actual), ZERO);
  const subCommitted = subs.reduce((t, s) => t.add(s.committed.material).add(s.committed.outside), ZERO);
  const committedTotal = committed.material.add(committed.outside).add(subCommitted);

  const madeTotal = estimate.add(subEstimate);
  const madeActual = actual.add(subActual);
  // Pieces for stock: their share of the estimate, and what actually went into stock.
  const produced = await producedForJob(ctx.companyId, jobId);
  const stockEstimate = job.stockQuantity > 0 ? madeTotal.div(qty).mul(job.stockQuantity) : ZERO;
  const estimateTotal = madeTotal.sub(stockEstimate);
  const actualTotal = madeActual.sub(produced.value);
  const price = D(job.unitPrice ?? 0);
  const charges = await chargesForJob(ctx, jobId);
  const chargesTotal = D(charges.chargesTotal);
  const orderValue = price.mul(job.orderQuantity).add(chargesTotal);
  const shipped = shipping.shipped;
  const revenue = shipped > 0 ? price.mul(shipped).add(chargesTotal) : orderValue;
  const plannedHours = hours.planned.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
  const actualHours = hours.actual.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
  const good = job.operations.length ? job.operations[job.operations.length - 1].quantityDone : 0;
  const scrap = job.operations.reduce((n, o) => n + o.scrapQuantity, 0);

  return {
    job: {
      id: job.id,
      label: job.label,
      status: job.status,
      customer: job.customer?.name ?? "For stock",
      part: job.part,
      quantity: job.quantity,
      orderQuantity: job.orderQuantity,
      stockQuantity: job.stockQuantity,
      unitPrice: job.unitPrice,
      salesOrder: job.salesOrder ? `${job.salesOrder.label} line ${job.salesOrder.lineNumber}` : null,
      customerPo: job.customerPo,
      dueDate: job.dueDate,
      quote: job.quote,
      short: job.short,
    },
    steps,
    subJobs: subs.map((s) => ({ label: s.job.label, part: s.job.part, estimate: toCents(s.estimate), actual: toCents(s.actual) })),
    rows: [
      { key: "inHouse", label: "In-house (labor + machine)", estimate: toCents(est.inHouse), actual: toCents(act.inHouse), committed: "0.00" },
      { key: "outside", label: "Outside services", estimate: toCents(est.outside), actual: toCents(act.outside), committed: toCents(committed.outside) },
      { key: "material", label: "Material", estimate: toCents(est.material), actual: toCents(act.material), committed: toCents(committed.material) },
      ...(subs.length ? [{ key: "subJobs", label: "Sub-jobs", estimate: toCents(subEstimate), actual: toCents(subActual), committed: toCents(subCommitted) }] : []),
      ...(job.stockQuantity > 0 || produced.quantity.gt(0)
        ? [{ key: "stock", label: `Put into stock (${produced.quantity.gt(0) ? produced.quantity.toString() : job.stockQuantity} pcs)`, estimate: toCents(stockEstimate.neg()), actual: toCents(produced.value.neg()), committed: "0.00" }]
        : []),
    ].map((r) => ({ ...r, variance: toCents(D(r.actual).sub(r.estimate)) })),
    actualSplit: { labor: toCents(act.labor), machine: toCents(act.machine) },
    totals: {
      estimate: toCents(estimateTotal),
      actual: toCents(actualTotal),
      variance: toCents(actualTotal.sub(estimateTotal)),
      committed: toCents(committedTotal),
      plannedHours: plannedHours.toFixed(2),
      actualHours: actualHours.toFixed(2),
    },
    revenue: {
      orderValue: toCents(orderValue),
      charges: charges.charges,
      chargesTotal: charges.chargesTotal,
      shipped,
      revenue: toCents(revenue),
      basis: shipped > 0 ? ("shipped" as const) : ("ordered" as const),
      estimatedProfit: toCents(orderValue.sub(estimateTotal)),
      estimatedMargin: marginPercent(orderValue.sub(estimateTotal), orderValue),
      actualProfit: toCents(revenue.sub(actualTotal)),
      actualMargin: marginPercent(revenue.sub(actualTotal), revenue),
      perPieceEstimate: toCents(madeTotal.div(qty)),
      perPieceActual: good > 0 ? toCents(madeActual.div(good)) : null,
    },
    pieces: { good, scrap },
    warnings: [
      ...(job.plannedCost!.missing > 0 ? [`${job.plannedCost!.missing} planned step or material has no rate or cost, so the estimate is low.`] : []),
      ...(labor.missing > 0 ? [`${labor.missing} time ${labor.missing === 1 ? "entry has" : "entries have"} no pay rate or machine rate, so actual cost is low.`] : []),
      ...(steps.some((s) => s.noTime) ? ["Some in-house steps were finished without time entries."] : []),
      ...(steps.some((s) => s.notBought)
        ? ["An outside service step is under way or done but nothing was received or ordered for it on a purchase order, so it has no actual cost yet."]
        : []),
    ],
  };
}

export type JobCostReport = Awaited<ReturnType<typeof jobCostReport>>;
