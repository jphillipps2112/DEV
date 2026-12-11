import { planJobStockInTx } from "./job-reserve";
import { z } from "zod";
import { itemOf } from "@/lib/items";
import { formatQty } from "@/lib/quantity";
import { plannedCost, shortBy, toCents, type PlannedCost } from "./job-cost";
import { JobOperationKind, JobStatus, Prisma } from "@/generated/prisma/client";
import { tenantDb } from "../db/tenant";
import { hasRole, requireRole } from "../auth/permissions";
import type { AuthContext } from "../auth/sessions";
import { UserFacingError } from "./errors";
import { dateField, decimalField, optionalText } from "./validation";
import { withNextNumber } from "./numbering";
import { assertUsableRevision, partFitsCustomer, partLabel } from "./parts";
import { costPerStockUnit } from "./bom-math";
import { buildJobPlan, subJobQuantity, type JobPlan, type PlanMaterial, type PlanStep } from "./job-plan";
import { createOrderRecord, discardOrderRecord, salesOrderLabel } from "./sales-order-core";
import { todayIn } from "@/lib/dates";
import { orderQuantity, stockFinishedJob, suggestStock, unstockFinishedJob } from "./job-finish";

type Ctx = Pick<AuthContext, "companyId" | "userId" | "role"> & { timeZone?: string; userName?: string };

const CAN_MANAGE = ["ADMIN", "OFFICE"] as const;
const CAN_VIEW = ["ADMIN", "OFFICE", "SHOP_FLOOR"] as const;
const FIRST_JOB_NUMBER = 1001;

export const JOB_STATUS_LABELS: Record<JobStatus, string> = {
  OPEN: "Open",
  IN_PROGRESS: "In progress",
  COMPLETE: "Complete",
  SHIPPED: "Shipped",
  CANCELLED: "Cancelled",
};

/** Jobs still to be made or shipped. */
export const ACTIVE_STATUSES: JobStatus[] = ["OPEN", "IN_PROGRESS", "COMPLETE"];
const CLOSED_STATUSES: JobStatus[] = ["SHIPPED", "CANCELLED"];

/** J-1001 for a main job; J-1001-01, J-1001-02, ... for its sub-jobs. */
export const jobNumberLabel = (n: number, subNumber = 0) =>
  subNumber ? `J-${n}-${String(subNumber).padStart(2, "0")}` : `J-${n}`;

/** Late = due before today (in the shop's time zone) and not yet complete, shipped or cancelled. */
export function isLate(
  job: { status: JobStatus; dueDate: Date },
  timeZone = "UTC",
  now = new Date(),
) {
  return (
    (job.status === "OPEN" || job.status === "IN_PROGRESS") &&
    job.dueDate < todayIn(timeZone, now)
  );
}

// ---------- reading ----------

const jobInclude = {
  customer: { select: { id: true, name: true } },
  part: {
    select: {
      id: true,
      partNumber: true,
      revision: true,
      description: true,
      productClass: { select: { id: true, name: true } },
    },
  },
  quote: { select: { id: true, number: true } },
  operations: {
    orderBy: { sequence: "asc" as const },
    include: { workCenter: { select: { id: true, name: true, code: true, hourlyRate: true } } },
  },
  materials: {
    orderBy: { sequence: "asc" as const },
    include: {
      part: { select: { id: true, type: true, partNumber: true, revision: true } },
      operation: { select: { sequence: true } },
      stockMoves: { select: { quantity: true } },
    },
  },
  parentJob: { select: { id: true, number: true, subNumber: true } },
  salesOrderLine: {
    select: {
      id: true,
      lineNumber: true,
      needBy: true,
      promiseDate: true,
      salesOrder: { select: { id: true, number: true, customerPo: true, needBy: true, promiseDate: true, enteredAt: true } },
    },
  },
} satisfies Prisma.JobInclude;

type JobRow = Prisma.JobGetPayload<{ include: typeof jobInclude }>;

/** The job's planned cost (exact decimals). */
function jobPlannedCost(j: Pick<JobRow, "quantity" | "operations" | "materials">) {
  return plannedCost(
    j.quantity,
    j.operations.map((o) => ({ ...o, hourlyRate: o.hourlyRate ?? o.workCenter?.hourlyRate ?? null })),
    j.materials.map((m) => ({ ...m, madeInHouse: m.part?.type === "MANUFACTURED" })),
  );
}

const costView = (c: PlannedCost, quantity: number) => ({
  labor: toCents(c.labor),
  outside: toCents(c.outside),
  material: toCents(c.material),
  total: toCents(c.total),
  perPiece: toCents(c.total.div(quantity)),
  missing: c.missing,
});

const issuedOf = (m: { stockMoves: { quantity: Prisma.Decimal }[] }) =>
  m.stockMoves.reduce((sum, mv) => sum.sub(mv.quantity), new Prisma.Decimal(0));

/** Plain strings for the browser. Prices and costs are left out for Shop Floor users. */
function jobView(ctx: Ctx, j: JobRow) {
  const showPrices = hasRole(ctx, ...CAN_MANAGE);
  return {
    id: j.id,
    number: j.number,
    subNumber: j.subNumber,
    label: jobNumberLabel(j.number, j.subNumber),
    parentJob: j.parentJob ? { id: j.parentJob.id, label: jobNumberLabel(j.parentJob.number, j.parentJob.subNumber) } : null,
    status: j.status,
    late: isLate(j, ctx.timeZone),
    customer: j.customer,
    part: itemOf(j),
    freeform: j.partId === null,
    quote: j.quote,
    /** Make quantity: what the shop makes. */
    quantity: j.quantity,
    /** Of it, for the customer's order and for stock. */
    orderQuantity: orderQuantity(j),
    stockQuantity: j.stockQuantity,
    unitPrice: showPrices ? j.unitPrice.toFixed(2) : null,
    total: showPrices ? j.unitPrice.mul(orderQuantity(j)).toFixed(2) : null,
    dueDate: j.dueDate,
    customerPo: j.customerPo,
    /** The sales order line this job makes (main jobs). */
    salesOrder: j.salesOrderLine
      ? {
          id: j.salesOrderLine.salesOrder.id,
          label: salesOrderLabel(j.salesOrderLine.salesOrder.number),
          lineNumber: j.salesOrderLine.lineNumber,
          customerPo: j.salesOrderLine.salesOrder.customerPo,
          enteredAt: j.salesOrderLine.salesOrder.enteredAt,
          needBy: j.salesOrderLine.needBy ?? j.salesOrderLine.salesOrder.needBy,
          promiseDate: j.salesOrderLine.promiseDate ?? j.salesOrderLine.salesOrder.promiseDate,
        }
      : null,
    notes: j.notes,
    createdAt: j.createdAt,
    stepsDone: j.operations.filter((o) => o.status === "DONE").length,
    /** Owner's rule 4: pieces short of the order, from the fewest good off a finished step. */
    short: shortBy(j.quantity, j.operations),
    operations: j.operations.map((o) => ({
      id: o.id,
      sequence: o.sequence,
      kind: o.kind,
      workCenter: o.workCenter,
      vendor: o.vendor,
      description: o.description,
      setupHours: o.setupHours.toString(),
      runMinutesPerPiece: o.runMinutesPerPiece.toString(),
      forPart: o.forPart,
      hourlyRate: showPrices ? ((o.hourlyRate ?? o.workCenter?.hourlyRate)?.toFixed(2) ?? null) : null,
      outsideCostPerPiece: showPrices ? formatQty(o.outsideCostPerPiece) : null,
      outsideLotCharge: showPrices ? o.outsideLotCharge.toFixed(2) : null,
      status: o.status,
      quantityDone: o.quantityDone,
      scrapQuantity: o.scrapQuantity,
      setupDone: o.setupDone,
      startedAt: o.startedAt,
      completedAt: o.completedAt,
      completedByName: o.completedByName,
    })),
    materials: j.materials.map((m) => ({
      id: m.id,
      partId: m.partId,
      description: m.description,
      quantityPer: formatQty(m.quantityPer),
      required: formatQty(m.quantityPer.mul(j.quantity)),
      unit: m.unit,
      unitCost: showPrices && m.unitCost !== null ? formatQty(m.unitCost) : null,
      forPart: m.forPart,
      notes: m.notes,
      madeInHouse: m.part?.type === "MANUFACTURED",
      /** For barcodes: the part number and revision (null for typed-in material). */
      partCode: m.part ? { partNumber: m.part.partNumber, revision: m.part.revision } : null,
      /** Step number that uses it; null = the first step. */
      step: m.operation?.sequence ?? null,
      issueMethod: m.issueMethod,
      /** Taken from stock for this job so far (issued − returned), in `unit`. */
      issued: formatQty(issuedOf(m)),
      /** Held on the shelf for this job, not yet issued ("" when none or the job is closed). */
      reserved: m.reserved.gt(0) && ["OPEN", "IN_PROGRESS", "COMPLETE"].includes(j.status) ? formatQty(m.reserved) : "",
      /** Still to issue for the full quantity ("" when nothing is left). */
      toIssue: (() => {
        const left = m.quantityPer.mul(j.quantity).sub(issuedOf(m));
        return left.gt(0) ? formatQty(left.toDecimalPlaces(4, Prisma.Decimal.ROUND_UP)) : "";
      })(),
      stocked: m.partId !== null,
    })),
    plannedCost: showPrices ? costView(jobPlannedCost(j), j.quantity) : null,
  };
}

export type JobView = ReturnType<typeof jobView>;

export async function listJobs(
  ctx: Ctx,
  opts: { status?: JobStatus | "ACTIVE" | "LATE"; search?: string } = {},
) {
  requireRole(ctx, ...CAN_VIEW);
  const search = opts.search?.trim();
  const asNumber = search ? Number(search.replace(/^j-?/i, "")) : NaN;
  const statusFilter =
    opts.status === "ACTIVE" || opts.status === "LATE"
      ? {
          status: {
            in:
              opts.status === "LATE"
                ? (["OPEN", "IN_PROGRESS"] as JobStatus[])
                : ACTIVE_STATUSES,
          },
        }
      : opts.status
        ? { status: opts.status }
        : {};
  const rows = await tenantDb(ctx.companyId).job.findMany({
    where: {
      ...statusFilter,
      // Finished sub-jobs and finished stock-only jobs have nothing left to do.
      ...(opts.status === "ACTIVE"
        ? { AND: [{ NOT: { status: "COMPLETE", parentJobId: { not: null } } }, { NOT: { status: "COMPLETE", customerId: null } }] }
        : {}),
      ...(opts.status === "LATE" ? { dueDate: { lt: todayIn(ctx.timeZone) } } : {}),
      ...(search
        ? {
            OR: [
              {
                customer: {
                  name: { contains: search, mode: "insensitive" as const },
                },
              },
              {
                part: {
                  partNumber: {
                    contains: search,
                    mode: "insensitive" as const,
                  },
                },
              },
              { freeformNumber: { contains: search, mode: "insensitive" as const } },
              { freeformDescription: { contains: search, mode: "insensitive" as const } },
              {
                customerPo: { contains: search, mode: "insensitive" as const },
              },
              ...(Number.isInteger(asNumber) ? [{ number: asNumber }] : []),
            ],
          }
        : {}),
    },
    include: jobInclude,
    orderBy: [{ dueDate: "asc" }, { number: "asc" }, { subNumber: "asc" }],
    take: 500,
  });
  return rows.map((j) => jobView(ctx, j));
}

export async function getJob(ctx: Ctx, id: string) {
  requireRole(ctx, ...CAN_VIEW);
  const db = tenantDb(ctx.companyId);
  const j = await db.job.findFirst({ where: { id }, include: jobInclude });
  if (!j) throw new UserFacingError("Job not found.");
  const subs = await db.job.findMany({
    where: { parentJobId: j.id },
    include: jobInclude,
    orderBy: { subNumber: "asc" },
  });
  const showPrices = hasRole(ctx, ...CAN_MANAGE);
  // Actual material so far: stock issued less returned, plus non-stock purchases for the job.
  const [moves, bought] = showPrices
    ? await Promise.all([
        db.stockMove.aggregate({ where: { jobId: j.id }, _sum: { value: true } }),
        db.poLineAllocation.aggregate({ where: { jobId: j.id, line: { partId: null } }, _sum: { valueReceived: true } }),
      ])
    : [null, null];
  const actualMaterial = (moves?._sum.value ?? new Prisma.Decimal(0)).neg().add(bought?._sum.valueReceived ?? 0);
  const own = jobPlannedCost(j);
  const subCosts = subs.map((s) => jobPlannedCost(s));
  const rollUp = subCosts.reduce((sum, c) => sum.add(c.total), own.total);
  return {
    ...jobView(ctx, j),
    subJobs: subs.map((s, i) => ({
      id: s.id,
      label: jobNumberLabel(s.number, s.subNumber),
      part: itemOf(s),
      quantity: s.quantity,
      status: s.status,
      stepsDone: s.operations.filter((o) => o.status === "DONE").length,
      steps: s.operations.length,
      plannedTotal: showPrices ? toCents(subCosts[i].total) : null,
    })),
    /** This job plus all its sub-jobs. */
    plannedRollUp: showPrices && subs.length ? toCents(rollUp) : null,
    /** Material actually used so far (managers only). */
    actualMaterial: showPrices ? toCents(actualMaterial) : null,
  };
}

export async function jobsForQuote(ctx: Ctx, quoteId: string) {
  requireRole(ctx, ...CAN_MANAGE);
  return tenantDb(ctx.companyId).job.findMany({
    where: { quoteId },
    select: {
      id: true,
      number: true,
      subNumber: true,
      quantity: true,
      status: true,
      freeformNumber: true,
      freeformDescription: true,
      part: { select: { partNumber: true, revision: true, description: true } },
    },
    orderBy: [{ number: "asc" }, { subNumber: "asc" }],
  });
}

// ---------- creating ----------

export const quantityField = z
  .string()
  .trim()
  .regex(/^\d+$/, { error: "Enter a whole number." })
  .transform(Number)
  .pipe(
    z
      .number()
      .int()
      .min(1, { error: "Quantity must be at least 1." })
      .max(10_000_000),
  );

/** Extra pieces to make for stock on top of the order: a whole number, blank = none. */
export const stockQuantityField = z
  .string()
  .optional()
  .transform((v) => v?.trim() ?? "")
  .pipe(z.string().regex(/^\d*$/, { error: "Enter a whole number for stock (or leave it blank)." }))
  .transform((v) => (v === "" ? 0 : Number(v)))
  .pipe(z.number().int().min(0).max(10_000_000));

type NewOp = Omit<Prisma.JobOperationUncheckedCreateInput, "companyId" | "jobId"> & {
  /** The part routing step it came from, so BOM step links can follow it. */
  sourceOpId?: string | null;
};
type NewMaterial = Omit<Prisma.JobMaterialUncheckedCreateInput, "companyId" | "jobId" | "sequence" | "notes" | "operationId"> & {
  /** Made on one of this job's sub-jobs (0-based); noted on the material. */
  madeOnSub: number | null;
  /** The part routing step that uses it; becomes the matching job step. */
  sourceOpId?: string | null;
};
export type NewJobData = Omit<Prisma.JobUncheckedCreateInput, "companyId" | "number" | "subNumber" | "parentJobId">;
export type NewJob = {
  data: NewJobData;
  ops: NewOp[];
  materials?: NewMaterial[];
  subs?: { data: NewJobData; ops: NewOp[]; materials: NewMaterial[] }[];
};

const stepToOp = (s: PlanStep, i: number): NewOp => ({
  sequence: (i + 1) * 10,
  kind: s.kind,
  workCenterId: s.workCenterId,
  vendor: s.vendor,
  description: s.description,
  setupHours: s.setupHours,
  runMinutesPerPiece: s.runMinutesPerPiece,
  hourlyRate: s.hourlyRate,
  outsideCostPerPiece: s.outsideCostPerPiece,
  outsideLotCharge: s.outsideLotCharge,
  forPart: s.forPart,
  sourceOpId: s.sourceOpId,
});

const toNewMaterial = (m: PlanMaterial): NewMaterial => ({
  partId: m.partId,
  description: m.description,
  quantityPer: m.quantityPer,
  unit: m.unit,
  unitCost: m.unitCost,
  forPart: m.forPart,
  madeOnSub: m.madeOnSub,
  sourceOpId: m.sourceOpId,
  issueMethod: m.issueMethod,
});

/** A plan (steps, materials, sub-jobs) as jobs to create; sub-jobs are internal (no price). */
export function planToJob(plan: JobPlan, data: NewJobData): NewJob {
  return {
    data,
    ops: plan.steps.map(stepToOp),
    materials: plan.materials.map(toNewMaterial),
    subs: plan.subs.map((s) => ({
      data: {
        customerId: data.customerId,
        partId: s.partId,
        quoteId: data.quoteId ?? null,
        quantity: subJobQuantity(s.quantityPerTop, data.quantity),
        unitPrice: "0",
        dueDate: data.dueDate,
        customerPo: data.customerPo ?? null,
      },
      ops: s.steps.map(stepToOp),
      materials: s.materials.map(toNewMaterial),
    })),
  };
}

/** Creates jobs (and their sub-jobs), numbered one after another, all-or-nothing. */
export async function createJobsWithOps(ctx: Ctx, jobs: NewJob[]) {
  const db = tenantDb(ctx.companyId);
  const write = async (tx: Tx, jobId: string, number: number, ops: NewOp[], materials: NewMaterial[] = []) => {
    const jobOpFor = new Map<string, string>();
    for (const { sourceOpId, ...o } of ops) {
      const created = await tx.jobOperation.create({ data: { ...o, companyId: ctx.companyId, jobId } });
      if (sourceOpId) jobOpFor.set(sourceOpId, created.id);
    }
    if (materials.length) {
      await tx.jobMaterial.createMany({
        data: materials.map(({ madeOnSub, sourceOpId, ...m }, i) => ({
          ...m,
          // The step that uses it; if that step isn't on the job (e.g. quoted steps), the first step.
          operationId: sourceOpId ? (jobOpFor.get(sourceOpId) ?? null) : null,
          companyId: ctx.companyId,
          jobId,
          sequence: (i + 1) * 10,
          notes: madeOnSub === null ? null : `Made on ${jobNumberLabel(number, madeOnSub + 1)}`,
        })),
      });
    }
  };
  return withNextNumber(
    async () => (await db.job.findFirst({ orderBy: { number: "desc" }, select: { number: true } }))?.number,
    FIRST_JOB_NUMBER,
    (first) =>
      db.$transaction(async (tx) => {
        const created = [];
        const planned: string[] = [];
        for (const [i, j] of jobs.entries()) {
          const number = first + i;
          const job = await tx.job.create({ data: { ...j.data, companyId: ctx.companyId, number, subNumber: 0 } });
          await write(tx, job.id, number, j.ops, j.materials);
          planned.push(job.id);
          for (const [k, s] of (j.subs ?? []).entries()) {
            const sub = await tx.job.create({
              data: { ...s.data, companyId: ctx.companyId, number, subNumber: k + 1, parentJobId: job.id },
            });
            await write(tx, sub.id, number, s.ops, s.materials);
            planned.push(sub.id);
          }
          created.push(job);
        }
        // Check stock: reserve what's free, ask Purchasing for the rest and for outside services.
        for (const id of planned) await planJobStockInTx(tx, ctx, id);
        return created;
      }),
  );
}

export const assemblyModeField = z.enum(["ONE_JOB", "SUB_JOBS"]).optional();

type QuotedLine = Prisma.QuoteLineGetPayload<{
  include: { operations: true; outside: true };
}>;

type QuotedMaterial = Prisma.QuoteMaterialGetPayload<object>;

/**
 * A job's materials from its quote line's materials list (the quoted quantities and costs). With
 * `topLevelOnly` (main job of an assembly made with sub-jobs), only material that goes straight into
 * the top part: the sub-jobs take theirs from the part master.
 */
export function quotedMaterials(materials: QuotedMaterial[], topLevelOnly = false): PlanMaterial[] {
  return [...materials]
    .sort((a, b) => a.sequence - b.sequence)
    .filter((m) => !topLevelOnly || m.level === 1)
    .map((m) => ({
      partId: m.partId,
      description: m.description,
      quantityPer: m.quantityPer,
      unit: m.unit,
      unitCost: m.unitCost,
      forPart: topLevelOnly ? null : m.forPart,
      madeOnSub: null,
      sourceOpId: null,
      issueMethod: m.issueMethod,
    }));
}

/** A quote line's steps and outside services, in step order, at the quoted rates and costs. */
export function quotedSteps(line: QuotedLine): PlanStep[] {
  return [
    ...line.operations.map((o) => ({
      order: o.sequence,
      step: {
        kind: JobOperationKind.WORK_CENTER,
        workCenterId: o.workCenterId,
        vendor: null,
        description: o.description,
        setupHours: o.setupHours,
        runMinutesPerPiece: o.runMinutesPerPiece,
        hourlyRate: o.hourlyRate,
        outsideCostPerPiece: new Prisma.Decimal(0),
        outsideLotCharge: new Prisma.Decimal(0),
        forPart: null,
        sourceOpId: null,
      },
    })),
    ...line.outside.map((o) => ({
      order: o.sequence,
      step: {
        kind: JobOperationKind.OUTSIDE,
        workCenterId: null,
        vendor: o.vendor,
        description: o.description,
        setupHours: new Prisma.Decimal(0),
        runMinutesPerPiece: new Prisma.Decimal(0),
        hourlyRate: null,
        outsideCostPerPiece: o.costPerPiece,
        outsideLotCharge: o.lotCharge,
        forPart: null,
        sourceOpId: null,
      },
    })),
  ]
    .sort((a, b) => a.order - b.order)
    .map((x) => x.step);
}

export const newJobSchema = z
  .object({
    /** "stock": a job made only for stock (a part record, no customer, no order). */
    purpose: z.enum(["order", "stock"]).default("order"),
    customerId: optionalText(100),
    partId: optionalText(100),
    freeformNumber: optionalText(60),
    freeformDescription: optionalText(500),
    /** For an order: the order quantity. For stock only: how many to make. */
    quantity: quantityField,
    stockQuantity: stockQuantityField,
    unitPrice: z
      .string()
      .optional()
      .transform((v) => v ?? "")
      .pipe(decimalField("unit price", { places: 2, max: 99_999_999, allowBlankAsZero: true })),
    dueDate: dateField("due date"),
    customerPo: optionalText(100),
    notes: optionalText(4000),
    assemblyMode: assemblyModeField,
  })
  .superRefine((j, ctx) => {
    if (j.purpose === "order" && !j.customerId) ctx.addIssue({ code: "custom", path: ["customerId"], message: "Choose a customer." });
    if (j.purpose === "stock" && !j.partId) {
      ctx.addIssue({ code: "custom", path: ["partId"], message: "Choose the part to make for stock." });
      return;
    }
    if (!j.partId && !j.freeformDescription) {
      ctx.addIssue({ code: "custom", path: ["partId"], message: "Choose a part, or describe what is being made." });
    }
  });

/**
 * A job without a quote, e.g. a repeat order: a shortcut that also writes a one-line sales order
 * for it. For a part record, its routing becomes the job's steps and its bill of materials the
 * job's materials (assemblies: one job or sub-jobs). A freeform job starts empty.
 */
export async function createJob(ctx: Ctx, input: z.input<typeof newJobSchema>) {
  requireRole(ctx, ...CAN_MANAGE);
  const data = newJobSchema.parse(input);
  const db = tenantDb(ctx.companyId);
  if (data.purpose === "stock") return createStockJob(ctx, data);
  const customerId = data.customerId!;
  const customer = await db.customer.findFirst({ where: { id: customerId } });
  if (!customer) throw new UserFacingError("Customer not found.");
  let plan: JobPlan = { steps: [], materials: [], subs: [] };
  if (data.partId) {
    const part = await db.part.findFirst({ where: { id: data.partId } });
    if (!part || part.type !== "MANUFACTURED" || !partFitsCustomer(part, customerId))
      throw new UserFacingError("Choose a manufactured part of this customer's, or a shop part.");
    if (!part.active) throw new UserFacingError("That part is archived.");
    await assertUsableRevision(ctx, part);
    plan = await buildJobPlan(ctx, part.id, data.assemblyMode ?? "ONE_JOB");
  }
  const { partId, freeformNumber, freeformDescription, assemblyMode: _mode, purpose: _p, stockQuantity, ...rest } = data;
  if (stockQuantity > 0 && !partId) throw new UserFacingError("Only part records can be made for stock.");
  const { order, lines } = await createOrderRecord(
    ctx,
    { customerId, customerPo: data.customerPo, promiseDate: data.dueDate },
    [{ partId, freeformNumber, freeformDescription, quantity: data.quantity, unitPrice: data.unitPrice }],
  );
  try {
    const [job] = await createJobsWithOps(ctx, [
      planToJob(plan, {
        ...rest,
        customerId,
        quantity: data.quantity + stockQuantity,
        stockQuantity,
        partId,
        freeformNumber: partId ? null : freeformNumber,
        freeformDescription: partId ? null : freeformDescription,
        salesOrderLineId: lines[0].id,
      }),
    ]);
    return job;
  } catch (e) {
    await discardOrderRecord(ctx, order.id);
    throw e;
  }
}

/** A job made only for stock: a part record, no customer and no sales order. */
async function createStockJob(ctx: Ctx, data: z.output<typeof newJobSchema>) {
  const db = tenantDb(ctx.companyId);
  const part = await db.part.findFirst({ where: { id: data.partId! } });
  if (!part) throw new UserFacingError("Choose a part to make for stock.");
  if (!part.active) throw new UserFacingError("That part is archived.");
  await assertUsableRevision(ctx, part);
  // A purchased part can be made too, but only from a routing: the job needs at least one step.
  if (part.type === "PURCHASED" && (await db.partOperation.count({ where: { partId: part.id } })) === 0) {
    throw new UserFacingError(`${partLabel(part)} is usually bought. To make it, give it a routing first (Make it in house too, on the part).`);
  }
  const plan = await buildJobPlan(ctx, part.id, data.assemblyMode ?? "ONE_JOB");
  const [job] = await createJobsWithOps(ctx, [
    planToJob(plan, {
      customerId: null,
      partId: part.id,
      quantity: data.quantity,
      stockQuantity: data.quantity,
      unitPrice: "0",
      dueDate: data.dueDate,
      notes: data.notes,
    }),
  ]);
  return job;
}

/** How many of a part to suggest making for stock on top of an order (see suggestStock). */
export async function suggestedStockQuantity(ctx: Ctx, partId: string, order: number) {
  requireRole(ctx, ...CAN_MANAGE);
  const db = tenantDb(ctx.companyId);
  const part = await db.part.findFirst({ where: { id: partId } });
  if (!part) return { quantity: 0, reason: "Part not found." };
  // Already being made for stock on open jobs.
  const open = await db.job.findMany({
    where: { partId, parentJobId: null, status: { in: ["OPEN", "IN_PROGRESS"] }, stockQuantity: { gt: 0 } },
    select: { stockQuantity: true },
  });
  return suggestStock(order, part, open.reduce((n, j) => n + j.stockQuantity, 0));
}

export async function updateFreeformJob(ctx: Ctx, jobId: string, input: { freeformNumber?: string; freeformDescription?: string }) {
  const data = z
    .object({
      freeformNumber: optionalText(60),
      freeformDescription: z.string().trim().min(1, { error: "Describe what is being made." }).max(500),
    })
    .parse(input);
  const job = await getOpenJob(ctx, jobId);
  if (job.partId) throw new UserFacingError("This job is for a part record.");
  await tenantDb(ctx.companyId).job.update({ where: { id: jobId }, data });
}

// ---------- changing ----------

/** A transaction on the company-limited client (from `tenantDb(...).$transaction`). */
type Tx = Parameters<
  Parameters<ReturnType<typeof tenantDb>["$transaction"]>[0]
>[0];

/**
 * Keeps the job's status in line with its steps: no steps started = Open,
 * some started = In progress, every step done = Complete.
 * Shipped and cancelled jobs are left alone.
 */
export async function syncJobStatus(tx: Tx, companyId: string, jobId: string) {
  const job = await tx.job.findFirst({
    where: { id: jobId, companyId },
    include: { operations: true },
  });
  if (!job || job.status === "SHIPPED" || job.status === "CANCELLED") return;
  const ops = job.operations;
  const status: JobStatus =
    ops.length > 0 && ops.every((o) => o.status === "DONE")
      ? "COMPLETE"
      : ops.some((o) => o.status !== "PENDING")
        ? "IN_PROGRESS"
        : "OPEN";
  if (status === job.status) return;
  await tx.job.update({ where: { id: jobId, companyId }, data: { status } });
  // Finished: pieces beyond the order go into stock. Reopened: they come back out.
  if (status === "COMPLETE") await stockFinishedJob(tx, companyId, jobId);
  else if (job.status === "COMPLETE") await unstockFinishedJob(tx, companyId, jobId);
}

/**
 * After a shipment is made or voided: a job is Shipped once everything ordered has gone out,
 * or a shipment was marked final (closing it short). Otherwise its status follows its steps.
 * Cancelled jobs are left alone.
 */
export async function syncShippedStatus(
  tx: Tx,
  companyId: string,
  jobId: string,
) {
  const job = await tx.job.findFirst({
    where: { id: jobId, companyId },
    include: { shipmentLines: { where: { shipment: { status: "SHIPPED" } } } },
  });
  if (!job || job.status === "CANCELLED") return;
  const shipped = job.shipmentLines.reduce((n, l) => n + l.quantity, 0);
  const closed = job.shipmentLines.some((l) => l.finalShipment);
  if (shipped >= orderQuantity(job) || closed) {
    if (job.status !== "SHIPPED")
      await tx.job.update({
        where: { id: jobId, companyId },
        data: { status: "SHIPPED" },
      });
  } else if (job.status === "SHIPPED") {
    await tx.job.update({
      where: { id: jobId, companyId },
      data: { status: "OPEN" },
    });
    await syncJobStatus(tx, companyId, jobId);
  }
}

async function getOpenJob(ctx: Ctx, id: string) {
  requireRole(ctx, ...CAN_MANAGE);
  const job = await tenantDb(ctx.companyId).job.findFirst({
    where: { id },
    include: { operations: true },
  });
  if (!job) throw new UserFacingError("Job not found.");
  if (CLOSED_STATUSES.includes(job.status)) {
    throw new UserFacingError(
      `This job is ${JOB_STATUS_LABELS[job.status].toLowerCase()} and can't be changed.`,
    );
  }
  return job;
}

export const jobDetailsSchema = z.object({
  dueDate: dateField("due date"),
  /** Left out = unchanged. Changes the make quantity (order + stock). */
  stockQuantity: stockQuantityField.optional(),
  customerPo: optionalText(100),
  notes: optionalText(4000),
});

export async function updateJobDetails(
  ctx: Ctx,
  id: string,
  input: z.input<typeof jobDetailsSchema>,
) {
  const data = jobDetailsSchema.parse(input);
  const job = await getOpenJob(ctx, id);
  // The customer PO belongs to the sales order: changing it here changes the order and all its jobs.
  const { customerPo, stockQuantity: rawStock, ...rest } = data;
  const stock = input.stockQuantity === undefined ? undefined : rawStock;
  let quantity: number | undefined;
  if (stock !== undefined && stock !== job.stockQuantity) {
    if (job.parentJobId) throw new UserFacingError("Sub-jobs make parts for their main job, not for stock.");
    if (!job.partId) throw new UserFacingError("Only part records can be made for stock.");
    if (job.status === "COMPLETE") throw new UserFacingError("This job is finished; its pieces have been counted already.");
    if (!job.customerId) {
      if (stock < 1) throw new UserFacingError("A stock-only job makes at least 1 piece.");
      quantity = stock; // stock only: the make quantity is the stock quantity
    } else {
      quantity = orderQuantity(job) + stock;
    }
    if (await tenantDb(ctx.companyId).job.count({ where: { parentJobId: id } })) {
      throw new UserFacingError("This job has sub-jobs, so its quantity can't change here.");
    }
  }
  await tenantDb(ctx.companyId).$transaction(async (tx) => {
    await tx.job.update({
      where: { id, companyId: ctx.companyId },
      data: { ...rest, customerPo, ...(quantity !== undefined ? { quantity, stockQuantity: stock } : {}) },
    });
    if (!job.salesOrderLineId) return;
    const line = await tx.salesOrderLine.findFirstOrThrow({ where: { companyId: ctx.companyId, id: job.salesOrderLineId } });
    await tx.salesOrder.update({ where: { id: line.salesOrderId, companyId: ctx.companyId }, data: { customerPo } });
    const onOrder = { companyId: ctx.companyId, salesOrderLine: { salesOrderId: line.salesOrderId } };
    await tx.job.updateMany({ where: onOrder, data: { customerPo } });
    await tx.job.updateMany({ where: { companyId: ctx.companyId, parentJob: onOrder }, data: { customerPo } });
  });
}

/** Cancelling a job also cancels its sub-jobs that aren't finished. */
export async function cancelJob(ctx: Ctx, id: string) {
  await getOpenJob(ctx, id);
  await tenantDb(ctx.companyId).$transaction(async (tx) => {
    await tx.job.update({ where: { id, companyId: ctx.companyId }, data: { status: "CANCELLED" } });
    await tx.job.updateMany({
      where: { companyId: ctx.companyId, parentJobId: id, status: { in: ["OPEN", "IN_PROGRESS"] } },
      data: { status: "CANCELLED" },
    });
  });
}

export async function reopenJob(ctx: Ctx, id: string) {
  requireRole(ctx, ...CAN_MANAGE);
  const job = await tenantDb(ctx.companyId).job.findFirst({
    where: { id },
    include: { operations: true },
  });
  if (!job) throw new UserFacingError("Job not found.");
  if (job.status !== "CANCELLED")
    throw new UserFacingError("Only cancelled jobs can be reopened.");
  if (job.parentJobId) {
    const parent = await tenantDb(ctx.companyId).job.findFirst({ where: { id: job.parentJobId } });
    if (parent?.status === "CANCELLED") throw new UserFacingError("Reopen the main job first.");
  }
  await tenantDb(ctx.companyId).$transaction(async (tx) => {
    // Reopening a job reopens its cancelled sub-jobs too.
    const ids = [id, ...(await tx.job.findMany({ where: { companyId: ctx.companyId, parentJobId: id, status: "CANCELLED" }, select: { id: true } })).map((j) => j.id)];
    for (const jobId of ids) {
      await tx.job.update({ where: { id: jobId, companyId: ctx.companyId }, data: { status: "OPEN" } });
      await syncJobStatus(tx, ctx.companyId, jobId);
    }
  });
}

export const jobOperationSchema = z
  .object({
    kind: z.enum(JobOperationKind),
    workCenterId: optionalText(100),
    vendor: optionalText(200),
    description: optionalText(200),
    setupHours: decimalField("setup hours", {
      places: 2,
      max: 9999,
      allowBlankAsZero: true,
    }),
    runMinutesPerPiece: decimalField("run minutes per piece", {
      places: 2,
      max: 99_999,
      allowBlankAsZero: true,
    }),
    outsideCostPerPiece: decimalField("cost per piece", { places: 4, max: 99_999_999, allowBlankAsZero: true }).optional(),
    outsideLotCharge: decimalField("lot charge", { places: 2, max: 99_999_999, allowBlankAsZero: true }).optional(),
  })
  .superRefine((o, ctx) => {
    if (o.kind === "WORK_CENTER" && !o.workCenterId) {
      ctx.addIssue({
        code: "custom",
        path: ["workCenterId"],
        message: "Choose a work center.",
      });
    }
    if (o.kind === "OUTSIDE" && !o.description) {
      ctx.addIssue({
        code: "custom",
        path: ["description"],
        message: "Describe the outside service.",
      });
    }
  });

export async function addJobOperation(
  ctx: Ctx,
  jobId: string,
  input: z.input<typeof jobOperationSchema>,
) {
  const data = jobOperationSchema.parse(input);
  const job = await getOpenJob(ctx, jobId);
  let hourlyRate: Prisma.Decimal | null = null;
  if (data.kind === "WORK_CENTER") {
    const wc = await tenantDb(ctx.companyId).workCenter.findFirst({
      where: { id: data.workCenterId! },
    });
    if (!wc) throw new UserFacingError("Work center not found.");
    if (!wc.active) throw new UserFacingError("That work center is inactive.");
    hourlyRate = wc.hourlyRate;
  }
  const last = Math.max(0, ...job.operations.map((o) => o.sequence));
  const isOutside = data.kind === "OUTSIDE";
  return tenantDb(ctx.companyId).$transaction(async (tx) => {
    const op = await tx.jobOperation.create({
      data: {
        companyId: ctx.companyId,
        jobId,
        sequence: last + 10,
        kind: data.kind,
        workCenterId: isOutside ? null : data.workCenterId,
        vendor: isOutside ? data.vendor : null,
        description: data.description,
        setupHours: isOutside ? "0" : data.setupHours,
        runMinutesPerPiece: isOutside ? "0" : data.runMinutesPerPiece,
        hourlyRate,
        outsideCostPerPiece: isOutside ? (data.outsideCostPerPiece ?? "0") : "0",
        outsideLotCharge: isOutside ? (data.outsideLotCharge ?? "0") : "0",
      },
    });
    await syncJobStatus(tx, ctx.companyId, jobId); // a new step on a finished job reopens it
    if (isOutside) await planJobStockInTx(tx, ctx, jobId); // the service goes to Purchasing
    return op;
  });
}

const dec = (label: string, places: number, max: number) => decimalField(label, { places, max, allowBlankAsZero: true }).optional();

export const jobOperationUpdateSchema = z.object({
  description: optionalText(200),
  vendor: optionalText(200),
  setupHours: dec("setup hours", 2, 9999),
  runMinutesPerPiece: dec("run minutes per piece", 2, 99_999),
  outsideCostPerPiece: dec("cost per piece", 4, 99_999_999),
  outsideLotCharge: dec("lot charge", 2, 99_999_999),
});

/**
 * Edits a job step in place (the job page's routing grid). Only the fields sent change. In-house
 * steps: description, setup hours, run minutes. Outside steps: service, vendor, cost per piece, lot
 * charge. Finished steps stay as they were done.
 */
export async function updateJobOperation(ctx: Ctx, operationId: string, input: z.input<typeof jobOperationUpdateSchema>) {
  requireRole(ctx, ...CAN_MANAGE);
  const parsed = jobOperationUpdateSchema.parse(input);
  const t = tenantDb(ctx.companyId);
  const op = await t.jobOperation.findFirst({ where: { id: operationId } });
  if (!op) throw new UserFacingError("Step not found.");
  await getOpenJob(ctx, op.jobId);
  if (op.status === "DONE") throw new UserFacingError("This step is done; undo it first to change it.");
  const allowed =
    op.kind === "OUTSIDE"
      ? (["description", "vendor", "outsideCostPerPiece", "outsideLotCharge"] as const)
      : (["description", "setupHours", "runMinutesPerPiece"] as const);
  const data: Record<string, unknown> = {};
  for (const k of allowed) if (k in input) data[k] = parsed[k];
  if (op.kind === "OUTSIDE" && "description" in data && !data.description) {
    throw new UserFacingError("Describe the outside service.");
  }
  await t.jobOperation.update({ where: { id: operationId }, data });
}

/**
 * Moves a step to an alternate work center: one listed as an alternate for the step's machine (e.g.
 * Lathe 2 for Lathe 1). Any other machine is refused. The step's planned rate becomes the new machine's
 * rate. Finished steps stay where they were done.
 */
export async function moveJobOperation(ctx: Ctx, operationId: string, workCenterId: string) {
  requireRole(ctx, ...CAN_MANAGE);
  const t = tenantDb(ctx.companyId);
  const op = await t.jobOperation.findFirst({ where: { id: operationId }, include: { workCenter: true } });
  if (!op) throw new UserFacingError("Step not found.");
  await getOpenJob(ctx, op.jobId);
  if (op.kind !== "WORK_CENTER" || !op.workCenter) throw new UserFacingError("Only in-house steps can move to another work center.");
  if (op.status === "DONE") throw new UserFacingError("This step is done, so it stays on the machine it was done on.");
  const target = await t.workCenter.findFirst({ where: { id: workCenterId } });
  if (!target) throw new UserFacingError("Choose a work center from the list.");
  if (target.id === op.workCenter.id) throw new UserFacingError(`This step is already on ${target.name}.`);
  if (!target.active) throw new UserFacingError(`${target.name} is inactive.`);
  const from = op.workCenter;
  const listed = await t.workCenterAlternate.findMany({ where: { workCenterId: from.id }, select: { alternateId: true } });
  if (listed.length === 0)
    throw new UserFacingError(`${from.name} has no alternates. List its alternates on its work center page first.`);
  if (!listed.some((a) => a.alternateId === target.id))
    throw new UserFacingError(`${target.name} is not an alternate for ${from.name}.`);
  await t.jobOperation.update({ where: { id: operationId }, data: { workCenterId: target.id, hourlyRate: target.hourlyRate } });
  return { from: from.name, to: target.name };
}

export async function removeJobOperation(ctx: Ctx, operationId: string) {
  requireRole(ctx, ...CAN_MANAGE);
  const op = await tenantDb(ctx.companyId).jobOperation.findFirst({
    where: { id: operationId },
  });
  if (!op) throw new UserFacingError("Step not found.");
  await getOpenJob(ctx, op.jobId);
  if (op.status !== "PENDING")
    throw new UserFacingError("Steps that have been started can't be removed.");
  await tenantDb(ctx.companyId).$transaction(async (tx) => {
    // Materials used at this step move to "first step".
    await tx.jobMaterial.updateMany({ where: { companyId: ctx.companyId, operationId }, data: { operationId: null } });
    // An outside service no longer needed: its open request to buy is withdrawn (PO lines stay).
    await tx.jobRequirement.updateMany({ where: { companyId: ctx.companyId, jobOperationId: operationId, status: "OPEN" }, data: { status: "CANCELLED" } });
    await tx.jobRequirement.updateMany({ where: { companyId: ctx.companyId, jobOperationId: operationId }, data: { jobOperationId: null } });
    await tx.jobOperation.delete({
      where: { id: operationId, companyId: ctx.companyId },
    });
    await syncJobStatus(tx, ctx.companyId, op.jobId); // removing the last open step finishes the job
  });
}

// ---------- materials ----------

export const jobMaterialSchema = z
  .object({
    partId: optionalText(100),
    description: optionalText(300),
    quantityPer: decimalField("quantity per piece", { places: 6, max: 99_999_999 }).refine((v) => Number(v) > 0, {
      error: "Quantity per piece must be more than 0.",
    }),
    unit: optionalText(20),
    unitCost: z
      .string()
      .optional()
      .transform((v) => (v && v.trim() ? v : undefined))
      .pipe(decimalField("unit cost", { places: 4, max: 99_999_999 }).optional()),
    notes: optionalText(200),
    operationId: optionalText(100),
    /** Blank = the part's own setting (typed-in materials: by hand). */
    issueMethod: z.enum(["MANUAL", "BACKFLUSH", ""]).optional(),
  })
  .superRefine((m, ctx) => {
    if (!m.partId && !m.description) {
      ctx.addIssue({ code: "custom", path: ["partId"], message: "Choose a part, or describe the material." });
    }
  });

/**
 * Adds a material to a job: a part (its unit and current cost are filled in) or a typed-in
 * material. Quantity is per piece of the job.
 */
export async function addJobMaterial(ctx: Ctx, jobId: string, input: z.input<typeof jobMaterialSchema>) {
  const data = jobMaterialSchema.parse(input);
  await getOpenJob(ctx, jobId);
  const db = tenantDb(ctx.companyId);
  let fromPart: { description: string; unit: string; unitCost: Prisma.Decimal | null; issueMethod: "MANUAL" | "BACKFLUSH" } | null = null;
  if (data.partId) {
    const part = await db.part.findFirst({ where: { id: data.partId } });
    if (!part) throw new UserFacingError("Part not found.");
    if (!part.active) throw new UserFacingError("That part is archived.");
    await assertUsableRevision(ctx, part);
    const cost = part.type === "PURCHASED" ? costPerStockUnit(part) : null;
    fromPart = {
      description: `${partLabel(part)} — ${part.description}`,
      unit: part.stockUnit,
      unitCost: cost?.toDecimalPlaces(4) ?? null,
      issueMethod: part.issueMethod,
    };
  }
  if (data.operationId && !(await db.jobOperation.findFirst({ where: { id: data.operationId, jobId } }))) {
    throw new UserFacingError("Choose one of this job's steps.");
  }
  const last = await db.jobMaterial.findFirst({ where: { jobId }, orderBy: { sequence: "desc" }, select: { sequence: true } });
  return db.$transaction(async (tx) => {
    const created = await tx.jobMaterial.create({
    data: {
      companyId: ctx.companyId,
      jobId,
      sequence: (last?.sequence ?? 0) + 10,
      partId: data.partId,
      description: fromPart?.description ?? data.description!,
      quantityPer: data.quantityPer,
      unit: fromPart?.unit ?? data.unit ?? "ea",
      // A cost typed here wins over the part's current cost.
      unitCost: data.unitCost ?? fromPart?.unitCost ?? null,
      notes: data.notes,
      operationId: data.operationId,
      issueMethod: data.issueMethod || fromPart?.issueMethod || "MANUAL",
    },
    });
    // Reserve it from stock, or ask Purchasing for it.
    await planJobStockInTx(tx, ctx, jobId);
    return created;
  });
}

export const jobMaterialUpdateSchema = z.object({
  quantityPer: decimalField("quantity per piece", { places: 6, max: 99_999_999 }).refine((v) => Number(v) > 0, {
    error: "Quantity per piece must be more than 0.",
  }),
  unitCost: z
    .string()
    .optional()
    .transform((v) => (v && v.trim() ? v : null))
    .pipe(decimalField("unit cost", { places: 4, max: 99_999_999 }).nullable()),
});

export async function updateJobMaterial(ctx: Ctx, materialId: string, input: z.input<typeof jobMaterialUpdateSchema>) {
  requireRole(ctx, ...CAN_MANAGE);
  const data = jobMaterialUpdateSchema.parse(input);
  const db = tenantDb(ctx.companyId);
  const m = await db.jobMaterial.findFirst({ where: { id: materialId } });
  if (!m) throw new UserFacingError("Material not found.");
  await getOpenJob(ctx, m.jobId);
  await db.jobMaterial.update({ where: { id: materialId }, data });
  return m.jobId;
}

export async function removeJobMaterial(ctx: Ctx, materialId: string) {
  requireRole(ctx, ...CAN_MANAGE);
  const db = tenantDb(ctx.companyId);
  const m = await db.jobMaterial.findFirst({ where: { id: materialId } });
  if (!m) throw new UserFacingError("Material not found.");
  await getOpenJob(ctx, m.jobId);
  if (await db.stockMove.count({ where: { jobMaterialId: materialId } })) {
    throw new UserFacingError("Stock has been issued against this material; return it first or keep the line.");
  }
  // Purchases for it stay with the job; its open requests to buy are withdrawn.
  await db.$transaction([
    db.poLineAllocation.updateMany({ where: { jobMaterialId: materialId }, data: { jobMaterialId: null } }),
    db.jobRequirement.updateMany({ where: { jobMaterialId: materialId, status: "OPEN" }, data: { status: "CANCELLED" } }),
    db.jobRequirement.updateMany({ where: { jobMaterialId: materialId }, data: { jobMaterialId: null } }),
    db.jobMaterial.delete({ where: { id: materialId } }),
  ]);
  return m.jobId;
}
