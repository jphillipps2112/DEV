import { z } from "zod";
import { Prisma, type ScrapReason, type TimeEntryKind } from "@/generated/prisma/client";
import { db as platformDb } from "../db/client";
import { tenantDb } from "../db/tenant";
import { hasRole, requireRole } from "../auth/permissions";
import type { AuthContext } from "../auth/sessions";
import { verifyPassword } from "../auth/password";
import { UserFacingError } from "./errors";
import { entryCost, hoursBetween } from "./job-cost";
import { syncJobStatus } from "./jobs";
import { syncBackflushInTx } from "./job-stock";
import { scrapReasonById } from "./scrap-reasons";

/**
 * Time on job steps, recorded at the shop tablet (labor step 2). Owner's rules (2026-12-11):
 *  1. Setup: stopping a setup entry asks "Setup 100% complete?". Production can't start on a step
 *     with planned setup until its setup is complete.
 *  2. Scrap: each entry records good and scrapped pieces; scrap needs a reason (other = a note).
 *  3. Over: the first step may make more than the job quantity after a "you're over by X" check;
 *     later steps can't report more good pieces than the step before passed on.
 *  4. Under: a step can be finished short; the next step expects the lower count; the job shows
 *     "Short X pcs" (see `shortBy`).
 *  5. Only Admin and Office can undo a finished step or correct / delete a time entry.
 */

type Ctx = Pick<AuthContext, "companyId" | "userId" | "userName" | "role">;
type Tx = Parameters<Parameters<ReturnType<typeof tenantDb>["$transaction"]>[0]>[0];

const CAN_WORK = ["ADMIN", "OFFICE", "SHOP_FLOOR"] as const;
const MANAGERS = ["ADMIN", "OFFICE"] as const;
const D = (v: Prisma.Decimal | string | number) => new Prisma.Decimal(v);

export const KIND_LABELS: Record<TimeEntryKind, string> = { SETUP: "Setup", PRODUCTION: "Production" };
export const SCRAP_REASON_LABELS: Record<ScrapReason, string> = {
  SETUP_PIECE: "Setup piece",
  MACHINING_ERROR: "Machining error",
  MATERIAL_DEFECT: "Material defect",
  OTHER: "Other",
};

const pieces = (what: string) =>
  z
    .string()
    .trim()
    .transform((v) => (v === "" ? "0" : v))
    .pipe(z.string().regex(/^\d+$/, { error: `${what}: enter a whole number (0 or more).` }))
    .transform(Number)
    .pipe(z.number().int().max(10_000_000, { error: `${what}: that's too many.` }));

const percentField = z
  .string()
  .optional()
  .transform((v) => (v === undefined || v.trim() === "" ? undefined : v.trim().replace(/%$/, "")))
  .pipe(z.string().regex(/^\d{1,3}$/, { error: "Setup % complete: enter a whole number from 0 to 100." }).optional())
  .transform((v) => (v === undefined ? undefined : Number(v)))
  .pipe(z.number().max(100, { error: "Setup % complete: enter a whole number from 0 to 100." }).optional());

const checkbox = z
  .union([z.literal("on"), z.literal("true"), z.literal(""), z.boolean()])
  .optional()
  .transform((v) => v === true || v === "on" || v === "true");

export const clockOnSchema = z.object({
  badge: z.string().trim().min(1, { error: "Enter your badge number." }).max(30),
  pin: z.string().trim().max(8).optional().default(""),
  kind: z.enum(["SETUP", "PRODUCTION"], { error: "Choose Setup or Production." }),
  override: checkbox, // a manager allows someone not on the work center's list
});

export const clockOffSchema = z
  .object({
    pin: z.string().trim().max(8).optional().default(""),
    good: pieces("Good pieces"),
    scrap: pieces("Scrap pieces"),
    /** A scrap reason from the company list (its id). */
    scrapReason: z.string().trim().max(100).optional().default(""),
    scrapNote: z.string().trim().max(500).optional().default(""),
    /** Setup entries: how far the setup got, 0–100; 100 = complete. Blank = not said. */
    setupPercent: percentField,
    setupComplete: checkbox,
    finishStep: checkbox,
    confirmOver: checkbox,
  })
  .superRefine((v, c) => {
    if (v.scrap > 0 && !v.scrapReason) c.addIssue({ code: "custom", path: ["scrapReason"], message: "Choose why the pieces were scrapped." });
  })
  .transform((v) => ({ ...v, setupComplete: v.setupComplete || v.setupPercent === 100, setupPercent: v.setupComplete ? 100 : v.setupPercent }));

export const correctEntrySchema = z
  .object({
    kind: z.enum(["SETUP", "PRODUCTION"]),
    startedAt: z.coerce.date({ error: "Enter the start time." }),
    endedAt: z.coerce.date({ error: "Enter the stop time." }),
    good: pieces("Good pieces"),
    scrap: pieces("Scrap pieces"),
    scrapReason: z.string().trim().max(100).optional().default(""),
    scrapNote: z.string().trim().max(500).optional().default(""),
    rateClassId: z.string().trim().optional().default(""),
  })
  .superRefine((v, c) => {
    if (v.endedAt <= v.startedAt) c.addIssue({ code: "custom", path: ["endedAt"], message: "The stop time must be after the start time." });
    if (v.endedAt.getTime() - v.startedAt.getTime() > 7 * 24 * 3_600_000)
      c.addIssue({ code: "custom", path: ["endedAt"], message: "An entry can't be longer than a week." });
    if (v.scrap > 0 && !v.scrapReason) c.addIssue({ code: "custom", path: ["scrapReason"], message: "Choose why the pieces were scrapped." });
  });

/** The chosen scrap reason (from the company list), checking a note is given when it needs one. */
async function scrapFields(companyId: string, v: { scrap: number; scrapReason: string; scrapNote: string }) {
  if (v.scrap <= 0) return { scrapReason: null, scrapReasonId: null, scrapReasonName: null, scrapNote: null };
  const reason = await scrapReasonById(companyId, v.scrapReason);
  if (reason.needsNote && !v.scrapNote) throw new UserFacingError(`Say what happened (scrap reason ${reason.name}).`);
  return { scrapReason: null, scrapReasonId: reason.id, scrapReasonName: reason.name, scrapNote: v.scrapNote || null };
}

/** Locks the step row for the rest of the transaction, so two people can't change it at once. */
async function lockStep(tx: Tx, companyId: string, operationId: string) {
  await tx.$queryRaw`SELECT id FROM "JobOperation" WHERE "companyId" = ${companyId} AND id = ${operationId} FOR UPDATE`;
  const op = await tx.jobOperation.findFirst({
    where: { id: operationId, companyId },
    include: {
      job: { select: { id: true, status: true, quantity: true, operations: { select: { id: true, sequence: true, quantityDone: true, status: true, addedOnFloor: true }, orderBy: { sequence: "asc" } } } },
      workCenter: { select: { id: true, name: true, machineRate: true } },
    },
  });
  if (!op) throw new UserFacingError("Step not found.");
  if (op.job.status === "SHIPPED" || op.job.status === "CANCELLED")
    throw new UserFacingError(`This job is ${op.job.status === "SHIPPED" ? "shipped" : "cancelled"}; its steps can't be changed.`);
  return op;
}

type LockedStep = Awaited<ReturnType<typeof lockStep>>;

/** The planned step worked just before this one (by step number), if any. Unplanned floor steps are skipped. */
function previousStep(op: LockedStep) {
  const i = op.job.operations.findIndex((o) => o.id === op.id);
  return op.job.operations.slice(0, Math.max(i, 0)).filter((o) => !o.addedOnFloor).at(-1);
}

/**
 * Rule 3: the most good pieces this step may report in total. The first step has no limit but asks
 * for confirmation over the job quantity; later steps are limited to what the step before passed on.
 */
function checkGoodTotal(op: LockedStep, total: number, confirmOver: boolean) {
  if (op.addedOnFloor) return; // unplanned work (step 0): whatever was done
  const prev = previousStep(op);
  if (prev) {
    if (total > prev.quantityDone)
      throw new UserFacingError(
        `Step ${prev.sequence} has passed on ${prev.quantityDone} good pieces, so this step can't report more than that (this would make ${total}).`,
      );
    return;
  }
  if (total > op.job.quantity && !confirmOver) {
    throw new UserFacingError(
      `You're over the job quantity (${op.job.quantity}) by ${total - op.job.quantity}. Tick "Yes, more than the job quantity" to confirm.`,
    );
  }
}

/** Re-adds the step's good and scrap pieces from its time entries. */
async function recountStep(tx: Tx, companyId: string, operationId: string) {
  const sum = await tx.timeEntry.aggregate({
    where: { companyId, jobOperationId: operationId },
    _sum: { goodQuantity: true, scrapQuantity: true },
  });
  return { good: sum._sum.goodQuantity ?? 0, scrap: sum._sum.scrapQuantity ?? 0 };
}

async function ratesFor(tx: Tx, companyId: string, employeeId: string, rateClassId: string | null, workCenterId: string | null) {
  const [employee, company, cls, wc] = await Promise.all([
    tx.employee.findFirst({ where: { id: employeeId, companyId }, select: { payRate: true } }),
    platformDb.company.findUnique({ where: { id: companyId }, select: { laborBurdenPercent: true } }),
    rateClassId
      ? tx.rateClass.findFirst({ where: { id: rateClassId, companyId } })
      : tx.rateClass.findFirst({ where: { companyId, active: true }, orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] }),
    workCenterId ? tx.workCenter.findFirst({ where: { id: workCenterId, companyId }, select: { machineRate: true } }) : null,
  ]);
  return {
    rateClassId: cls?.id ?? null,
    rateClassName: cls?.name ?? "Regular",
    payRate: employee?.payRate ?? null,
    multiplier: cls?.multiplier ?? D(1),
    burdenPercent: company?.laborBurdenPercent ?? D(0),
    machineRate: wc?.machineRate ?? null,
  };
}

function costed(hours: Prisma.Decimal, r: Awaited<ReturnType<typeof ratesFor>>) {
  const c = entryCost(hours, r);
  return { hours, ...r, laborCost: c.labor, machineCost: c.machine };
}

/** Checks a badge number + PIN at the tablet. */
export async function identify(ctx: Ctx, badge: string, pin: string) {
  const e = await tenantDb(ctx.companyId).employee.findFirst({ where: { number: badge, active: true } });
  if (!e || (e.pinHash && !(pin && (await verifyPassword(e.pinHash, pin)))))
    throw new UserFacingError("That badge number and PIN don't match an active employee.");
  return e;
}

/** Starts setup or production time on a step for the employee with this badge. */
export async function clockOn(ctx: Ctx, operationId: string, input: z.input<typeof clockOnSchema>) {
  requireRole(ctx, ...CAN_WORK);
  const data = clockOnSchema.parse(input);
  const employee = await identify(ctx, data.badge, data.pin);
  const db = tenantDb(ctx.companyId);
  return db.$transaction(async (tx) => {
    const op = await lockStep(tx, ctx.companyId, operationId);
    if (op.kind !== "WORK_CENTER" || !op.workCenterId)
      throw new UserFacingError("Time is recorded on in-house steps only; outside services are marked sent and finished.");
    if (op.status === "DONE") throw new UserFacingError("This step is finished. An Admin or Office user can reopen it.");
    // Rule 1: setup first.
    if (data.kind === "PRODUCTION" && D(op.setupHours).gt(0) && !op.setupDone)
      throw new UserFacingError("Finish the setup first: production can start once someone marks the setup 100% complete.");
    if (data.kind === "SETUP" && op.setupDone)
      throw new UserFacingError("The setup on this step is already marked complete. Choose Production.");
    const qualified = await tx.employeeWorkCenter.findFirst({
      where: { companyId: ctx.companyId, employeeId: employee.id, workCenterId: op.workCenterId },
    });
    if (!qualified) {
      if (!(data.override && hasRole(ctx, ...MANAGERS)))
        throw new UserFacingError(
          `${employee.name} isn't on the list of people who run ${op.workCenter?.name ?? "this work center"}. An Admin or Office user can allow it.`,
        );
    }
    const running = await tx.timeEntry.findFirst({
      where: { companyId: ctx.companyId, jobOperationId: op.id, employeeId: employee.id, endedAt: null },
    });
    if (running) throw new UserFacingError(`${employee.name} is already clocked on to this step.`);
    const now = new Date();
    const entry = await tx.timeEntry.create({
      data: {
        companyId: ctx.companyId,
        jobId: op.jobId,
        jobOperationId: op.id,
        employeeId: employee.id,
        employeeName: employee.name,
        workCenterId: op.workCenterId,
        kind: data.kind,
        startedAt: now,
        startedByName: ctx.userName,
      },
    });
    if (op.status === "PENDING")
      await tx.jobOperation.update({ where: { id: op.id, companyId: ctx.companyId }, data: { status: "IN_PROGRESS", startedAt: now } });
    await syncJobStatus(tx, ctx.companyId, op.jobId);
    return { id: entry.id, employeeName: employee.name, overridden: !qualified };
  });
}

/**
 * Stops a running entry with the pieces made. The employee confirms with their PIN; Admin and
 * Office can stop anyone's entry without it (forgotten clock-offs). Optionally finishes the step.
 */
export async function clockOff(ctx: Ctx, entryId: string, input: z.input<typeof clockOffSchema>) {
  requireRole(ctx, ...CAN_WORK);
  const data = clockOffSchema.parse(input);
  const db = tenantDb(ctx.companyId);
  const found = await db.timeEntry.findFirst({ where: { id: entryId }, include: { employee: true } });
  if (!found) throw new UserFacingError("Time entry not found.");
  if (found.endedAt) throw new UserFacingError("That time entry is already stopped.");
  if (!hasRole(ctx, ...MANAGERS) && found.employee.pinHash && !(data.pin && (await verifyPassword(found.employee.pinHash, data.pin))))
    throw new UserFacingError(`Enter ${found.employeeName}'s PIN to stop their time.`);
  if (found.kind === "SETUP" && data.finishStep && !data.setupComplete)
    throw new UserFacingError("Mark the setup 100% complete before finishing the step.");
  const scrap = await scrapFields(ctx.companyId, data);

  return db.$transaction(async (tx) => {
    const op = await lockStep(tx, ctx.companyId, found.jobOperationId);
    const before = await recountStep(tx, ctx.companyId, op.id);
    checkGoodTotal(op, before.good + data.good, data.confirmOver);
    if (data.finishStep) {
      const others = await tx.timeEntry.findMany({
        where: { companyId: ctx.companyId, jobOperationId: op.id, endedAt: null, id: { not: entryId } },
        select: { employeeName: true },
      });
      if (others.length)
        throw new UserFacingError(`${others.map((o) => o.employeeName).join(", ")} ${others.length === 1 ? "is" : "are"} still clocked on to this step; they need to stop first.`);
      if (D(op.setupHours).gt(0) && !op.setupDone && !(found.kind === "SETUP" && data.setupComplete))
        throw new UserFacingError("The setup isn't marked complete yet, so the step can't be finished.");
    }
    const now = new Date();
    const rates = await ratesFor(tx, ctx.companyId, found.employeeId, null, found.workCenterId);
    const { count } = await tx.timeEntry.updateMany({
      where: { id: entryId, companyId: ctx.companyId, endedAt: null },
      data: {
        endedAt: now,
        ...costed(hoursBetween(found.startedAt, now), rates),
        goodQuantity: data.good,
        scrapQuantity: data.scrap,
        ...scrap,
        setupComplete: found.kind === "SETUP" && data.setupComplete,
        setupPercent: found.kind === "SETUP" ? (data.setupPercent ?? null) : null,
      },
    });
    if (count === 0) throw new UserFacingError("That time entry was just stopped by someone else. Refresh.");
    const after = await recountStep(tx, ctx.companyId, op.id);
    await tx.jobOperation.update({
      where: { id: op.id, companyId: ctx.companyId },
      data: {
        quantityDone: after.good,
        scrapQuantity: after.scrap,
        ...(found.kind === "SETUP" && data.setupComplete ? { setupDone: true } : {}),
        ...(data.finishStep ? { status: "DONE", completedAt: now, completedByName: found.employeeName } : {}),
      },
    });
    if (data.finishStep) await syncBackflushInTx(tx, ctx, op.jobId, op.id);
    await syncJobStatus(tx, ctx.companyId, op.jobId);
    return { good: after.good, finished: data.finishStep };
  });
}

/**
 * Finishes an in-house step at the good pieces its time entries report (nobody may still be
 * clocked on). Outside steps are finished with `completeStep` in shop-floor.ts.
 */
export async function finishStep(ctx: Ctx, operationId: string) {
  requireRole(ctx, ...CAN_WORK);
  const db = tenantDb(ctx.companyId);
  await db.$transaction(async (tx) => {
    const op = await lockStep(tx, ctx.companyId, operationId);
    if (op.kind !== "WORK_CENTER") throw new UserFacingError("Outside steps are finished with their good-piece count.");
    if (op.status === "DONE") throw new UserFacingError("This step is already finished.");
    const open = await tx.timeEntry.findMany({ where: { companyId: ctx.companyId, jobOperationId: op.id, endedAt: null }, select: { employeeName: true } });
    if (open.length) throw new UserFacingError(`${open.map((o) => o.employeeName).join(", ")} ${open.length === 1 ? "is" : "are"} still clocked on to this step; they need to stop first.`);
    if (D(op.setupHours).gt(0) && !op.setupDone) throw new UserFacingError("The setup isn't marked complete yet, so the step can't be finished.");
    const now = new Date();
    await tx.jobOperation.update({
      where: { id: op.id, companyId: ctx.companyId },
      data: { status: "DONE", startedAt: op.startedAt ?? now, completedAt: now, completedByName: ctx.userName },
    });
    await syncBackflushInTx(tx, ctx, op.jobId, op.id);
    await syncJobStatus(tx, ctx.companyId, op.jobId);
  });
}

/** Rule 5: Admin/Office correct a stopped time entry (times, kind, pieces, pay class). Costs are worked out again. */
export async function correctEntry(ctx: Ctx, entryId: string, input: z.input<typeof correctEntrySchema>) {
  requireRole(ctx, ...MANAGERS);
  const data = correctEntrySchema.parse(input);
  const db = tenantDb(ctx.companyId);
  const found = await db.timeEntry.findFirst({ where: { id: entryId } });
  if (!found) throw new UserFacingError("Time entry not found.");
  if (!found.endedAt) throw new UserFacingError("Stop the entry first, then correct it.");
  if (data.rateClassId && !(await db.rateClass.findFirst({ where: { id: data.rateClassId } })))
    throw new UserFacingError("Pay class not found.");
  // A correction keeps the reason it had unless a different one is picked.
  const scrap =
    data.scrap > 0 && data.scrapReason && data.scrapReason === found.scrapReasonId
      ? { scrapReason: found.scrapReason, scrapReasonId: found.scrapReasonId, scrapReasonName: found.scrapReasonName, scrapNote: data.scrapNote || null }
      : await scrapFields(ctx.companyId, data);
  await db.$transaction(async (tx) => {
    const op = await lockStep(tx, ctx.companyId, found.jobOperationId);
    // Keep the rates copied when the entry stopped; a new pay class takes its multiplier.
    const cls = data.rateClassId && data.rateClassId !== found.rateClassId
      ? await tx.rateClass.findFirst({ where: { id: data.rateClassId, companyId: ctx.companyId } })
      : null;
    const rates = {
      rateClassId: cls?.id ?? found.rateClassId,
      rateClassName: cls?.name ?? found.rateClassName,
      payRate: found.payRate,
      multiplier: cls?.multiplier ?? found.multiplier,
      burdenPercent: found.burdenPercent,
      machineRate: found.machineRate,
    };
    const hours = hoursBetween(data.startedAt, data.endedAt);
    const c = entryCost(hours, rates);
    await tx.timeEntry.update({
      where: { id: entryId, companyId: ctx.companyId },
      data: {
        kind: data.kind,
        startedAt: data.startedAt,
        endedAt: data.endedAt,
        hours,
        ...rates,
        laborCost: c.labor,
        machineCost: c.machine,
        goodQuantity: data.good,
        scrapQuantity: data.scrap,
        ...scrap,
        correctedByName: ctx.userName,
        correctedAt: new Date(),
      },
    });
    const after = await recountStep(tx, ctx.companyId, op.id);
    await tx.jobOperation.update({ where: { id: op.id, companyId: ctx.companyId }, data: { quantityDone: after.good, scrapQuantity: after.scrap } });
  });
}

/** Rule 5: Admin/Office remove a time entry (e.g. clocked on to the wrong job). */
export async function deleteEntry(ctx: Ctx, entryId: string) {
  requireRole(ctx, ...MANAGERS);
  const db = tenantDb(ctx.companyId);
  const found = await db.timeEntry.findFirst({ where: { id: entryId } });
  if (!found) throw new UserFacingError("Time entry not found.");
  await db.$transaction(async (tx) => {
    const op = await lockStep(tx, ctx.companyId, found.jobOperationId);
    await tx.timeEntry.delete({ where: { id: entryId, companyId: ctx.companyId } });
    const after = await recountStep(tx, ctx.companyId, op.id);
    const stillSetUp = found.setupComplete
      ? Boolean(await tx.timeEntry.findFirst({ where: { companyId: ctx.companyId, jobOperationId: op.id, setupComplete: true } }))
      : op.setupDone;
    await tx.jobOperation.update({
      where: { id: op.id, companyId: ctx.companyId },
      data: { quantityDone: after.good, scrapQuantity: after.scrap, setupDone: stillSetUp },
    });
  });
}

// ---------- reading ----------

export type EntryView = {
  id: string;
  operationId: string;
  employeeName: string;
  kind: TimeEntryKind;
  startedAt: Date;
  endedAt: Date | null;
  hours: string | null;
  good: number;
  scrap: number;
  scrapReason: string | null;
  /** The reason's id in the company list (for the correction form). */
  scrapReasonCode: string | null;
  scrapNote: string | null;
  setupComplete: boolean;
  setupPercent: number | null;
  rateClassId: string | null;
  rateClassName: string | null;
  /** Admin only (it reveals pay). */
  laborCost: string | null;
  machineCost: string | null;
  missingRate: boolean;
  correctedByName: string | null;
};

function entryView(ctx: Ctx, e: Prisma.TimeEntryGetPayload<object>): EntryView {
  const admin = hasRole(ctx, "ADMIN");
  return {
    id: e.id,
    operationId: e.jobOperationId,
    employeeName: e.employeeName,
    kind: e.kind,
    startedAt: e.startedAt,
    endedAt: e.endedAt,
    hours: e.hours?.toFixed(2) ?? null,
    good: e.goodQuantity,
    scrap: e.scrapQuantity,
    scrapReason: e.scrapReasonName ?? (e.scrapReason ? SCRAP_REASON_LABELS[e.scrapReason] : null),
    scrapReasonCode: e.scrapReasonId,
    scrapNote: e.scrapNote,
    setupComplete: e.setupComplete,
    setupPercent: e.setupPercent ?? (e.setupComplete ? 100 : null),
    rateClassId: e.rateClassId,
    rateClassName: e.rateClassName,
    laborCost: admin ? (e.laborCost?.toFixed(2) ?? null) : null,
    machineCost: admin ? (e.machineCost?.toFixed(2) ?? null) : null,
    missingRate: Boolean(e.endedAt) && (e.laborCost === null || e.machineCost === null),
    correctedByName: e.correctedByName,
  };
}

/** Every time entry on a job, oldest first. */
export async function jobTimeEntries(ctx: Ctx, jobId: string) {
  requireRole(ctx, ...CAN_WORK);
  const rows = await tenantDb(ctx.companyId).timeEntry.findMany({ where: { jobId }, orderBy: [{ startedAt: "asc" }, { createdAt: "asc" }] });
  return rows.map((e) => entryView(ctx, e));
}

/** Entries still running on these steps (for the shop floor cards). */
export async function runningEntries(ctx: Ctx, operationIds: string[]) {
  requireRole(ctx, ...CAN_WORK);
  if (!operationIds.length) return [];
  const rows = await tenantDb(ctx.companyId).timeEntry.findMany({
    where: { jobOperationId: { in: operationIds }, endedAt: null },
    orderBy: { startedAt: "asc" },
  });
  return rows.map((e) => entryView(ctx, e));
}

/**
 * Actual in-house cost of a job from its stopped time entries, plus hours per step and kind.
 * Missing rates are counted so the screen can warn that the total is too low.
 */
export async function jobActualLabor(ctx: Ctx, jobId: string) {
  requireRole(ctx, ...MANAGERS);
  const rows = await tenantDb(ctx.companyId).timeEntry.findMany({ where: { jobId, endedAt: { not: null } } });
  let labor = D(0);
  let machine = D(0);
  let missing = 0;
  const byStep = new Map<string, { setupHours: Prisma.Decimal; runHours: Prisma.Decimal; labor: Prisma.Decimal; machine: Prisma.Decimal; good: number; scrap: number }>();
  for (const e of rows) {
    const s = byStep.get(e.jobOperationId) ?? { setupHours: D(0), runHours: D(0), labor: D(0), machine: D(0), good: 0, scrap: 0 };
    const h = e.hours ?? D(0);
    if (e.kind === "SETUP") s.setupHours = s.setupHours.add(h);
    else s.runHours = s.runHours.add(h);
    if (e.laborCost === null || e.machineCost === null) missing++;
    s.labor = s.labor.add(e.laborCost ?? 0);
    s.machine = s.machine.add(e.machineCost ?? 0);
    s.good += e.goodQuantity;
    s.scrap += e.scrapQuantity;
    labor = labor.add(e.laborCost ?? 0);
    machine = machine.add(e.machineCost ?? 0);
    byStep.set(e.jobOperationId, s);
  }
  return { labor, machine, missing, byStep, entries: rows.length };
}
