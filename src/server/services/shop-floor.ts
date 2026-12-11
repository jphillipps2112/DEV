import { z } from "zod";
import { itemOf } from "@/lib/items";
import type {
  JobOperationStatus,
  JobStatus,
  Prisma,
} from "@/generated/prisma/client";
import { tenantDb } from "../db/tenant";
import { hasRole, requireRole } from "../auth/permissions";
import type { AuthContext } from "../auth/sessions";
import { UserFacingError } from "./errors";
import { isLate, jobNumberLabel, syncJobStatus } from "./jobs";
import { syncBackflushInTx } from "./job-stock";
import { shortBy } from "./job-cost";

type Ctx = Pick<AuthContext, "companyId" | "userId" | "userName" | "role"> & { timeZone?: string };

/** Everyone in the company works the shop floor: Admin, Office and Shop Floor. */
const CAN_WORK = ["ADMIN", "OFFICE", "SHOP_FLOOR"] as const;
/** Undo a finished step, and mark in-house steps without time entries (owner's rule 5). */
const MANAGERS = ["ADMIN", "OFFICE"] as const;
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

/**
 * Loads a step and checks that its job can still be worked on. These buttons (start / count /
 * complete) are for outside services; in-house steps are worked by clocking time on and off at
 * the shop floor screen (time-tracking.ts). Admin and Office may still use them on an in-house step
 * that has no time entries (a shop not tracking that step).
 */
async function workableStep(ctx: Ctx, operationId: string) {
  requireRole(ctx, ...CAN_WORK);
  const op = await tenantDb(ctx.companyId).jobOperation.findFirst({
    where: { id: operationId },
    include: {
      job: { select: { id: true, status: true, quantity: true, operations: { select: { id: true, sequence: true, quantityDone: true }, orderBy: { sequence: "asc" } } } },
      _count: { select: { timeEntries: true } },
    },
  });
  if (!op) throw new UserFacingError("Step not found.");
  if (op.kind === "WORK_CENTER") {
    if (!hasRole(ctx, ...MANAGERS))
      throw new UserFacingError("Clock on with your badge to work this step; its pieces come from your time entries.");
    if (op._count.timeEntries > 0)
      throw new UserFacingError("This step's pieces come from its time entries. Use Finish step, or correct the entries.");
  }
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

/**
 * Owner's rule 3: the first step may go over the job quantity only when confirmed; a later step
 * can't report more good pieces than the step before passed on.
 */
function checkGoodPieces(
  op: { id: string; job: { quantity: number; operations: { id: string; sequence: number; quantityDone: number }[] } },
  qty: number,
  confirmOver: boolean,
) {
  const i = op.job.operations.findIndex((o) => o.id === op.id);
  const prev = i > 0 ? op.job.operations[i - 1] : undefined;
  if (prev && qty > prev.quantityDone)
    throw new UserFacingError(
      `Step ${prev.sequence} has passed on ${prev.quantityDone} good pieces, so this step can't report more than that.`,
    );
  if (!prev && qty > op.job.quantity && !confirmOver)
    throw new UserFacingError(
      `You're over the job quantity (${op.job.quantity}) by ${qty - op.job.quantity}. Tick "Yes, more than the job quantity" to confirm.`,
    );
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
  confirmOver = false,
) {
  const qty = quantityDoneField.parse(quantity);
  const op = await workableStep(ctx, operationId);
  if (op.status === "DONE")
    throw new UserFacingError(
      "This step is done. Undo it first to change the quantity.",
    );
  checkGoodPieces(op, qty, confirmOver);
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
  confirmOver = false,
) {
  const qty = quantityDoneField.parse(quantity);
  const op = await workableStep(ctx, operationId);
  if (op.status === "DONE")
    throw new UserFacingError("This step is already done.");
  checkGoodPieces(op, qty, confirmOver);
  const now = new Date();
  await changeStep(ctx, op, {
    status: "DONE",
    quantityDone: qty,
    startedAt: op.startedAt ?? now,
    completedAt: now,
    completedByName: ctx.userName,
  });
}

/** Undo "complete" (e.g. tapped by mistake): the step goes back to in progress. Admin and Office only (rule 5). */
export async function reopenStep(ctx: Ctx, operationId: string) {
  requireRole(ctx, ...MANAGERS);
  const op = await tenantDb(ctx.companyId).jobOperation.findFirst({
    where: { id: operationId },
    include: { job: { select: { status: true } } },
  });
  if (!op) throw new UserFacingError("Step not found.");
  if (op.job.status === "SHIPPED" || op.job.status === "CANCELLED")
    throw new UserFacingError(`This job is ${op.job.status === "SHIPPED" ? "shipped" : "cancelled"}; its steps can't be changed.`);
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
        scrapQuantity: op.scrapQuantity,
        setupDone: op.setupDone,
        /** Rule 1: production waits until setup is marked complete (steps with planned setup only). */
        needsSetup: op.kind === "WORK_CENTER" && op.setupHours.gt(0) && !op.setupDone,
        /** Rule 3: the first step may go over the job quantity (with a check); later ones are capped. */
        isFirst: i === 0 && !op.addedOnFloor,
        // The step before that the shop planned (unplanned floor steps don't cap anything and aren't capped).
        previousGood: op.addedOnFloor ? null : (job.operations.slice(0, i).filter((o) => !o.addedOnFloor).at(-1)?.quantityDone ?? null),
        addedOnFloor: op.addedOnFloor,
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
          customer: job.customer?.name ?? "For stock",
          part: itemOf(job),
          partId: job.partId,
          short: shortBy(job.quantity, job.operations),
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
