import { z } from "zod";
import { itemOf } from "@/lib/items";
import { JobOperationKind, JobStatus, Prisma } from "@/generated/prisma/client";
import { tenantDb } from "../db/tenant";
import { hasRole, requireRole } from "../auth/permissions";
import type { AuthContext } from "../auth/sessions";
import { UserFacingError } from "./errors";
import { dateField, decimalField, optionalText } from "./validation";
import { priceQuantity } from "./quote-pricing";
import { withNextNumber } from "./numbering";
import { partFitsCustomer } from "./parts";
import { todayIn } from "@/lib/dates";

type Ctx = Pick<AuthContext, "companyId" | "userId" | "role"> & { timeZone?: string };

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

export const jobNumberLabel = (n: number) => `J-${n}`;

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
      material: true,
    },
  },
  quote: { select: { id: true, number: true } },
  operations: {
    orderBy: { sequence: "asc" as const },
    include: { workCenter: { select: { id: true, name: true } } },
  },
} satisfies Prisma.JobInclude;

type JobRow = Prisma.JobGetPayload<{ include: typeof jobInclude }>;

/** Plain strings for the browser. Prices are left out for Shop Floor users. */
function jobView(ctx: Ctx, j: JobRow) {
  const showPrices = hasRole(ctx, ...CAN_MANAGE);
  return {
    id: j.id,
    number: j.number,
    status: j.status,
    late: isLate(j, ctx.timeZone),
    customer: j.customer,
    part: itemOf(j),
    freeform: j.partId === null,
    quote: j.quote,
    quantity: j.quantity,
    unitPrice: showPrices ? j.unitPrice.toFixed(2) : null,
    total: showPrices ? j.unitPrice.mul(j.quantity).toFixed(2) : null,
    dueDate: j.dueDate,
    customerPo: j.customerPo,
    notes: j.notes,
    createdAt: j.createdAt,
    stepsDone: j.operations.filter((o) => o.status === "DONE").length,
    operations: j.operations.map((o) => ({
      id: o.id,
      sequence: o.sequence,
      kind: o.kind,
      workCenter: o.workCenter,
      vendor: o.vendor,
      description: o.description,
      setupHours: o.setupHours.toString(),
      runMinutesPerPiece: o.runMinutesPerPiece.toString(),
      status: o.status,
      quantityDone: o.quantityDone,
      startedAt: o.startedAt,
      completedAt: o.completedAt,
      completedByName: o.completedByName,
    })),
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
    orderBy: [{ dueDate: "asc" }, { number: "asc" }],
    take: 500,
  });
  return rows.map((j) => jobView(ctx, j));
}

export async function getJob(ctx: Ctx, id: string) {
  requireRole(ctx, ...CAN_VIEW);
  const j = await tenantDb(ctx.companyId).job.findFirst({
    where: { id },
    include: jobInclude,
  });
  if (!j) throw new UserFacingError("Job not found.");
  return jobView(ctx, j);
}

export async function jobsForQuote(ctx: Ctx, quoteId: string) {
  requireRole(ctx, ...CAN_MANAGE);
  return tenantDb(ctx.companyId).job.findMany({
    where: { quoteId },
    select: {
      id: true,
      number: true,
      quantity: true,
      status: true,
      freeformNumber: true,
      freeformDescription: true,
      part: { select: { partNumber: true, revision: true, description: true } },
    },
    orderBy: { number: "asc" },
  });
}

// ---------- creating ----------

const quantityField = z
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

export const convertQuoteSchema = z.object({
  customerPo: optionalText(100),
  lines: z
    .array(
      z.object({
        lineId: z.string().min(1),
        quantity: quantityField,
        dueDate: dateField("due date"),
      }),
    )
    .min(1, { error: "Choose at least one part to make." }),
});

type NewOp = Omit<
  Prisma.JobOperationUncheckedCreateInput,
  "companyId" | "jobId"
>;

/** Creates jobs, numbered one after another, all-or-nothing. */
async function createJobsWithOps(
  ctx: Ctx,
  jobs: {
    data: Omit<Prisma.JobUncheckedCreateInput, "companyId" | "number">;
    ops: NewOp[];
  }[],
) {
  const db = tenantDb(ctx.companyId);
  return withNextNumber(
    async () =>
      (
        await db.job.findFirst({
          orderBy: { number: "desc" },
          select: { number: true },
        })
      )?.number,
    FIRST_JOB_NUMBER,
    (first) =>
      db.$transaction(async (tx) => {
        const created = [];
        for (const [i, j] of jobs.entries()) {
          const job = await tx.job.create({
            data: { ...j.data, companyId: ctx.companyId, number: first + i },
          });
          if (j.ops.length) {
            await tx.jobOperation.createMany({
              data: j.ops.map((o) => ({
                ...o,
                companyId: ctx.companyId,
                jobId: job.id,
              })),
            });
          }
          created.push(job);
        }
        return created;
      }),
  );
}

/**
 * Turns a won quote into jobs: one per chosen part, with the quote's routing and
 * outside services copied in as steps, and the quoted price for that quantity.
 */
export async function createJobsFromQuote(
  ctx: Ctx,
  quoteId: string,
  input: z.input<typeof convertQuoteSchema>,
) {
  requireRole(ctx, ...CAN_MANAGE);
  const data = convertQuoteSchema.parse(input);
  const quote = await tenantDb(ctx.companyId).quote.findFirst({
    where: { id: quoteId },
    include: {
      lines: {
        include: {
          part: true,
          operations: { orderBy: { sequence: "asc" } },
          outside: { orderBy: [{ sequence: "asc" }, { createdAt: "asc" }] },
          quantities: true,
        },
      },
    },
  });
  if (!quote) throw new UserFacingError("Quote not found.");
  if (quote.status !== "WON")
    throw new UserFacingError("Only won quotes can be turned into jobs.");

  const jobs = data.lines.map((chosen) => {
    const line = quote.lines.find((l) => l.id === chosen.lineId);
    if (!line) throw new UserFacingError("That part is not on this quote.");
    // The quoted price for this quantity (including any override); otherwise price it fresh.
    const brk = line.quantities.find((q) => q.quantity === chosen.quantity);
    const unitPrice = priceQuantity(
      line,
      chosen.quantity,
      brk?.unitPriceOverride ?? null,
    ).unitPrice;
    // In-house steps and outside services, in step order, renumbered 10, 20, 30...
    const steps = [
      ...line.operations.map((o) => ({
        order: o.sequence,
        op: {
          kind: JobOperationKind.WORK_CENTER,
          workCenterId: o.workCenterId,
          description: o.description,
          setupHours: o.setupHours,
          runMinutesPerPiece: o.runMinutesPerPiece,
        },
      })),
      ...line.outside.map((o) => ({
        order: o.sequence,
        op: { kind: JobOperationKind.OUTSIDE, description: o.description, vendor: o.vendor },
      })),
    ].sort((a, b) => a.order - b.order);
    const ops: NewOp[] = steps.map((st, i) => ({ ...st.op, sequence: (i + 1) * 10 }));
    return {
      data: {
        customerId: quote.customerId,
        partId: line.partId,
        freeformNumber: line.partId ? null : line.freeformNumber,
        freeformDescription: line.partId ? null : line.freeformDescription,
        quoteId: quote.id,
        quantity: chosen.quantity,
        unitPrice,
        dueDate: chosen.dueDate,
        customerPo: data.customerPo,
      },
      ops,
    };
  });
  return createJobsWithOps(ctx, jobs);
}

export const newJobSchema = z
  .object({
    customerId: z.string().min(1, { error: "Choose a customer." }),
    partId: optionalText(100),
    freeformNumber: optionalText(60),
    freeformDescription: optionalText(500),
    quantity: quantityField,
    unitPrice: decimalField("unit price", { places: 2, max: 99_999_999 }),
    dueDate: dateField("due date"),
    customerPo: optionalText(100),
    notes: optionalText(4000),
  })
  .superRefine((j, ctx) => {
    if (!j.partId && !j.freeformDescription) {
      ctx.addIssue({ code: "custom", path: ["partId"], message: "Choose a part, or describe what is being made." });
    }
  });

/**
 * A job without a quote, e.g. a repeat order. For a part record, its standard routing is copied
 * in as the job's steps; a freeform job starts with no steps.
 */
export async function createJob(ctx: Ctx, input: z.input<typeof newJobSchema>) {
  requireRole(ctx, ...CAN_MANAGE);
  const data = newJobSchema.parse(input);
  const db = tenantDb(ctx.companyId);
  const customer = await db.customer.findFirst({ where: { id: data.customerId } });
  if (!customer) throw new UserFacingError("Customer not found.");
  let ops: NewOp[] = [];
  if (data.partId) {
    const part = await db.part.findFirst({ where: { id: data.partId } });
    if (!part || !partFitsCustomer(part, data.customerId))
      throw new UserFacingError("Choose a manufactured part of this customer's, or a shop part.");
    if (!part.active) throw new UserFacingError("That part is archived.");
    const routing = await db.partOperation.findMany({ where: { partId: part.id }, orderBy: { sequence: "asc" } });
    ops = routing.map((o, i) => ({
      sequence: (i + 1) * 10,
      kind: o.kind,
      workCenterId: o.workCenterId,
      vendor: o.vendor,
      description: o.description,
      setupHours: o.setupHours,
      runMinutesPerPiece: o.runMinutesPerPiece,
    }));
  }
  const { partId, freeformNumber, freeformDescription, ...rest } = data;
  const [job] = await createJobsWithOps(ctx, [
    {
      data: {
        ...rest,
        partId,
        freeformNumber: partId ? null : freeformNumber,
        freeformDescription: partId ? null : freeformDescription,
      },
      ops,
    },
  ]);
  return job;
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
  if (status !== job.status)
    await tx.job.update({ where: { id: jobId, companyId }, data: { status } });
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
  if (shipped >= job.quantity || closed) {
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
  customerPo: optionalText(100),
  notes: optionalText(4000),
});

export async function updateJobDetails(
  ctx: Ctx,
  id: string,
  input: z.input<typeof jobDetailsSchema>,
) {
  const data = jobDetailsSchema.parse(input);
  await getOpenJob(ctx, id);
  await tenantDb(ctx.companyId).job.update({ where: { id }, data });
}

export async function cancelJob(ctx: Ctx, id: string) {
  await getOpenJob(ctx, id);
  await tenantDb(ctx.companyId).job.update({
    where: { id },
    data: { status: "CANCELLED" },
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
  await tenantDb(ctx.companyId).$transaction(async (tx) => {
    await tx.job.update({
      where: { id, companyId: ctx.companyId },
      data: { status: "OPEN" },
    });
    await syncJobStatus(tx, ctx.companyId, id);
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
  if (data.kind === "WORK_CENTER") {
    const wc = await tenantDb(ctx.companyId).workCenter.findFirst({
      where: { id: data.workCenterId! },
    });
    if (!wc) throw new UserFacingError("Work center not found.");
    if (!wc.active) throw new UserFacingError("That work center is inactive.");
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
      },
    });
    await syncJobStatus(tx, ctx.companyId, jobId); // a new step on a finished job reopens it
    return op;
  });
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
    await tx.jobOperation.delete({
      where: { id: operationId, companyId: ctx.companyId },
    });
    await syncJobStatus(tx, ctx.companyId, op.jobId); // removing the last open step finishes the job
  });
}
