import { z } from "zod";
import { itemOf } from "@/lib/items";
import type {
  JobOperationStatus,
  JobStatus,
  Prisma,
} from "@/generated/prisma/client";
import { tenantDb } from "../db/tenant";
import { requireRole } from "../auth/permissions";
import type { AuthContext } from "../auth/sessions";
import { UserFacingError } from "./errors";
import { isLate, jobNumberLabel, syncJobStatus } from "./jobs";
import { syncBackflushInTx } from "./job-stock";

type Ctx = Pick<AuthContext, "companyId" | "userId" | "userName" | "role"> & { timeZone?: string };

/** Everyone in the company works the shop floor: Admin, Office and Shop Floor. */
const CAN_WORK = ["ADMIN", "OFFICE", "SHOP_FLOOR"] as const;
/** Jobs whose steps can be worked on. Shipped and cancelled jobs are closed. */
const WORKABLE: JobStatus[] = ["OPEN", "IN_PROGRESS", "COMPLETE"];

export const STEP_STATUS_LABELS: Record<JobOperationStatus, string> = {
  PENDING: "Not started",
  IN_PROGRESS: "In progress",
  DONE: "Done",
};

export const quantityDoneField = z
  .string()
  .trim()
  .regex(/^\d+$/, { error: "Enter a whole number (0 or more)." })
  .transform(Number)
  .pipe(
    z.number().int().max(10_000_000, { error: "That quantity is too large." }),
  );

/** Loads a step and checks that its job can still be worked on. */
async function workableStep(ctx: Ctx, operationId: string) {
  requireRole(ctx, ...CAN_WORK);
  const op = await tenantDb(ctx.companyId).jobOperation.findFirst({
    where: { id: operationId },
    include: { job: { select: { id: true, status: true } } },
  });
  if (!op) throw new UserFacingError("Step not found.");
  if (!WORKABLE.includes(op.job.status)) {
    throw new UserFacingError(
      `This job is ${op.job.status === "SHIPPED" ? "shipped" : "cancelled"}; its steps can't be changed.`,
    );
  }
  return op;
}

/**
 * Changes a step only if it is still in the status we saw, so two people tapping at once
 * can't both win. Then brings the job's status up to date. All-or-nothing.
 */
async function changeStep(
  ctx: Ctx,
  op: { id: string; jobId: string; status: JobOperationStatus },
  data: Prisma.JobOperationUpdateManyMutationInput,
) {
  const db = tenantDb(ctx.companyId);
  await db.$transaction(async (tx) => {
    const { count } = await tx.jobOperation.updateMany({
      where: { id: op.id, companyId: ctx.companyId, status: op.status },
      data,
    });
    if (count === 0)
      throw new UserFacingError(
        "Someone else just changed this step. Refresh and try again.",
      );
    // Materials set to backflush at this step follow it (taken when done, put back on undo).
    if (data.status === "DONE" || op.status === "DONE") await syncBackflushInTx(tx, ctx, op.jobId, op.id);
    await syncJobStatus(tx, ctx.companyId, op.jobId);
  });
}

export async function startStep(ctx: Ctx, operationId: string) {
  const op = await workableStep(ctx, operationId);
  if (op.status !== "PENDING")
    throw new UserFacingError("This step has already been started.");
  await changeStep(ctx, op, { status: "IN_PROGRESS", startedAt: new Date() });
}

/** Records how many good pieces are done so far, without finishing the step. Starts it if needed. */
export async function recordQuantity(
  ctx: Ctx,
  operationId: string,
  quantity: string,
) {
  const qty = quantityDoneField.parse(quantity);
  const op = await workableStep(ctx, operationId);
  if (op.status === "DONE")
    throw new UserFacingError(
      "This step is done. Undo it first to change the quantity.",
    );
  await changeStep(ctx, op, {
    quantityDone: qty,
    ...(op.status === "PENDING"
      ? { status: "IN_PROGRESS", startedAt: new Date() }
      : {}),
  });
}

/** Finishes a step with the number of good pieces. Fewer than ordered is allowed (the job page shows the shortfall). */
export async function completeStep(
  ctx: Ctx,
  operationId: string,
  quantity: string,
) {
  const qty = quantityDoneField.parse(quantity);
  const op = await workableStep(ctx, operationId);
  if (op.status === "DONE")
    throw new UserFacingError("This step is already done.");
  const now = new Date();
  await changeStep(ctx, op, {
    status: "DONE",
    quantityDone: qty,
    startedAt: op.startedAt ?? now,
    completedAt: now,
    completedByName: ctx.userName,
  });
}

/** Undo "complete" (e.g. tapped by mistake): the step goes back to in progress. */
export async function reopenStep(ctx: Ctx, operationId: string) {
  const op = await workableStep(ctx, operationId);
  if (op.status !== "DONE")
    throw new UserFacingError("Only finished steps can be reopened.");
  await changeStep(ctx, op, {
    status: "IN_PROGRESS",
    completedAt: null,
    completedByName: null,
  });
}

/**
 * Default "good pieces" when finishing a step: the count so far, else what came off the
 * step before (if it's done), else the order quantity.
 */
export function suggestedQuantity(
  ops: { id: string; status: JobOperationStatus; quantityDone: number }[],
  opId: string,
  orderQuantity: number,
) {
  const i = ops.findIndex((o) => o.id === opId);
  const prev = i > 0 ? ops[i - 1] : undefined;
  return ops[i]?.quantityDone || (prev?.status === "DONE" ? prev.quantityDone : orderQuantity);
}

// ---------- the shop floor queue ----------

/** "OUTSIDE" = outside services; otherwise a work center id; undefined = everything. */
export type QueueFilter = string | undefined;

/**
 * Steps still to do on jobs that are open or in progress, earliest due date first.
 * Each step says whether it is ready (every earlier step done) or waiting.
 */
export async function shopFloorQueue(ctx: Ctx, filter: QueueFilter) {
  requireRole(ctx, ...CAN_WORK);
  const jobs = await tenantDb(ctx.companyId).job.findMany({
    where: { status: { in: ["OPEN", "IN_PROGRESS"] } },
    include: {
      customer: { select: { name: true } },
      part: { select: { partNumber: true, revision: true, description: true } },
      operations: {
        orderBy: { sequence: "asc" },
        include: { workCenter: { select: { id: true, name: true } } },
      },
    },
    orderBy: [{ dueDate: "asc" }, { number: "asc" }],
    take: 1000,
  });
  const items = [];
  for (const job of jobs) {
    for (const [i, op] of job.operations.entries()) {
      if (op.status === "DONE") continue;
      const matches =
        filter === undefined ||
        (filter === "OUTSIDE"
          ? op.kind === "OUTSIDE"
          : op.kind === "WORK_CENTER" && op.workCenterId === filter);
      if (!matches) continue;
      const blocking = job.operations
        .slice(0, i)
        .find((o) => o.status !== "DONE");
      items.push({
        id: op.id,
        sequence: op.sequence,
        kind: op.kind,
        workCenter: op.workCenter,
        vendor: op.vendor,
        description: op.description,
        setupHours: op.setupHours.toString(),
        runMinutesPerPiece: op.runMinutesPerPiece.toString(),
        status: op.status,
        quantityDone: op.quantityDone,
        forPart: op.forPart,
        startedAt: op.startedAt,
        /** Suggested count when finishing: what came off the previous step, else the order quantity. */
        suggestedQuantity: suggestedQuantity(job.operations, op.id, job.quantity),
        waitingOn: blocking
          ? {
              sequence: blocking.sequence,
              name:
                blocking.workCenter?.name ?? blocking.description ?? "Outside",
            }
          : null,
        job: {
          id: job.id,
          number: job.number,
          label: jobNumberLabel(job.number, job.subNumber),
          quantity: job.quantity,
          dueDate: job.dueDate,
          late: isLate(job, ctx.timeZone),
          customer: job.customer.name,
          part: itemOf(job),
          partId: job.partId,
        },
      });
    }
  }
  return items;
}

export type QueueItem = Awaited<ReturnType<typeof shopFloorQueue>>[number];

/** The stations an operator can pick: every active work center, then outside services. */
export async function shopFloorStations(ctx: Ctx) {
  requireRole(ctx, ...CAN_WORK);
  const centers = await tenantDb(ctx.companyId).workCenter.findMany({
    where: { active: true },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });
  return [...centers.map((c) => ({ key: c.id, label: c.name })), { key: "OUTSIDE", label: "Outside services" }];
}
