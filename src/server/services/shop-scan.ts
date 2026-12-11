import { tenantDb } from "../db/tenant";
import { requireRole } from "../auth/permissions";
import type { AuthContext } from "../auth/sessions";
import { UserFacingError } from "./errors";
import { clockOn, identify } from "./time-tracking";
import { jobNumberLabel, syncJobStatus } from "./jobs";
import { parseScan } from "@/lib/barcodes";

/**
 * The scan station on the Shop floor screen (owner 2026-12-11). An operator scans their badge and types
 * their PIN, presses Start setup / Start production and scans the step barcode on the traveler. Scanning
 * the job barcode instead asks for the step number; step 0 is unplanned work: they scan (or pick) a
 * work center and a new step is added to the end of the job's routing, marked "added on the shop floor".
 * Every prompt can also be typed or picked from a list. Nothing is remembered between scans: each
 * action checks the badge and PIN again.
 */

type Ctx = Pick<AuthContext, "companyId" | "userId" | "userName" | "role">;
const CAN_WORK = ["ADMIN", "OFFICE", "SHOP_FLOOR"] as const;
const WORKABLE = ["OPEN", "IN_PROGRESS", "COMPLETE"];

/** A badge as scanned (EMP*1234) or typed (1234). */
export function badgeFrom(raw: string) {
  const s = parseScan(raw);
  return s.kind === "badge" ? s.number : raw.trim();
}

/** Checks badge + PIN; returns who it is and what they're clocked on to. */
export async function whoIsAt(ctx: Ctx, badge: string, pin: string) {
  requireRole(ctx, ...CAN_WORK);
  const e = await identify(ctx, badgeFrom(badge), pin);
  return { name: e.name, badge: e.number, running: await runningFor(ctx, e.id) };
}

async function runningFor(ctx: Ctx, employeeId: string) {
  const rows = await tenantDb(ctx.companyId).timeEntry.findMany({
    where: { employeeId, endedAt: null },
    include: {
      job: { select: { number: true, subNumber: true, quantity: true } },
      jobOperation: {
        select: { id: true, sequence: true, quantityDone: true, addedOnFloor: true, workCenter: { select: { name: true } }, job: { select: { operations: { select: { id: true, quantityDone: true, addedOnFloor: true }, orderBy: { sequence: "asc" } } } } },
      },
    },
    orderBy: { startedAt: "asc" },
  });
  return rows.map((r) => {
    const ops = r.jobOperation.job.operations;
    const i = ops.findIndex((o) => o.id === r.jobOperation.id);
    const planned = ops.slice(0, i).filter((o) => !o.addedOnFloor);
    const isFirst = !r.jobOperation.addedOnFloor && planned.length === 0;
    const before = r.jobOperation.addedOnFloor ? null : (planned.at(-1)?.quantityDone ?? null);
    return {
      id: r.id,
      kind: r.kind,
      startedAt: r.startedAt,
      job: jobNumberLabel(r.job.number, r.job.subNumber),
      step: r.jobOperation.sequence,
      workCenter: r.jobOperation.workCenter?.name ?? "",
      isFirst,
      remaining: (before ?? r.job.quantity) - r.jobOperation.quantityDone,
    };
  });
}

/** Finds a job by its number as printed (J-1001 or J-1001-01). */
export async function jobByLabel(ctx: Ctx, label: string) {
  const m = /^J-(\d+)(?:-(\d{2}))?$/i.exec(label.trim());
  const job = m
    ? await tenantDb(ctx.companyId).job.findFirst({
        where: { number: Number(m[1]), subNumber: m[2] ? Number(m[2]) : 0 },
        include: { operations: { include: { workCenter: { select: { id: true, name: true, code: true } } }, orderBy: { sequence: "asc" } } },
      })
    : null;
  if (!job) throw new UserFacingError(`No job ${label.trim()}. Scan the job or step barcode on the traveler.`);
  if (!WORKABLE.includes(job.status)) throw new UserFacingError(`${jobNumberLabel(job.number, job.subNumber)} is ${job.status === "SHIPPED" ? "shipped" : "cancelled"}.`);
  return job;
}

type JobWithOps = Awaited<ReturnType<typeof jobByLabel>>;

const stepView = (job: JobWithOps, o: JobWithOps["operations"][number]) => ({
  id: o.id,
  sequence: o.sequence,
  workCenter: o.workCenter?.name ?? "",
  description: o.description,
  done: o.status === "DONE",
  addedOnFloor: o.addedOnFloor,
  job: jobNumberLabel(job.number, job.subNumber),
});

/**
 * What was scanned (or typed) when starting: a step barcode finds the step; a job barcode (or number)
 * returns the job's in-house steps to choose from, with step 0 for unplanned work.
 */
export async function lookupForStart(ctx: Ctx, raw: string) {
  requireRole(ctx, ...CAN_WORK);
  const s = parseScan(raw);
  if (s.kind === "step") {
    const job = await jobByLabel(ctx, s.job);
    const op = job.operations.find((o) => o.sequence === s.sequence);
    if (!op) throw new UserFacingError(`${s.job} has no step ${s.sequence}.`);
    if (op.kind !== "WORK_CENTER") throw new UserFacingError(`Step ${s.sequence} is an outside service; time is recorded on in-house steps only.`);
    if (op.status === "DONE") throw new UserFacingError(`Step ${s.sequence} on ${s.job} is finished. An Admin or Office user can reopen it.`);
    // The traveler may be older than a move to an alternate machine: the step wins, the operator is told.
    const moved = op.workCenter && s.workCenter.toUpperCase() !== (op.workCenter.code ?? "").toUpperCase() ? op.workCenter.name : null;
    return { kind: "step" as const, step: stepView(job, op), movedTo: moved };
  }
  if (s.kind === "job" || s.kind === "text") {
    const job = await jobByLabel(ctx, s.kind === "job" ? s.job : s.text);
    return {
      kind: "job" as const,
      jobId: job.id,
      job: jobNumberLabel(job.number, job.subNumber),
      steps: job.operations.filter((o) => o.kind === "WORK_CENTER" && o.status !== "DONE").map((o) => stepView(job, o)),
    };
  }
  throw new UserFacingError("That isn't a job or step barcode. Scan the traveler.");
}

/** A work center from its barcode (WC*VF2), its code typed (VF2), or picked from the list (its id). */
export async function workCenterFrom(ctx: Ctx, raw: string) {
  requireRole(ctx, ...CAN_WORK);
  const s = parseScan(raw);
  const code = s.kind === "workCenter" ? s.code : raw.trim();
  const db = tenantDb(ctx.companyId);
  const wc =
    (await db.workCenter.findFirst({ where: { id: code } })) ??
    (await db.workCenter.findFirst({ where: { code: { equals: code, mode: "insensitive" } } })) ??
    (await db.workCenter.findFirst({ where: { name: { equals: code, mode: "insensitive" } } }));
  if (!wc) throw new UserFacingError(`No work center ${code}. Scan one from the work center list.`);
  if (!wc.active) throw new UserFacingError(`${wc.name} is inactive.`);
  return wc;
}

/** The active work centers, for the pick list. */
export async function workCenterChoices(ctx: Ctx) {
  requireRole(ctx, ...CAN_WORK);
  const rows = await tenantDb(ctx.companyId).workCenter.findMany({ where: { active: true }, orderBy: { name: "asc" }, select: { id: true, name: true, code: true } });
  return rows.map((w) => ({ id: w.id, name: w.name, code: w.code ?? "" }));
}

/** Open jobs, for the pick list when there's no traveler at hand. */
export async function jobChoices(ctx: Ctx) {
  requireRole(ctx, ...CAN_WORK);
  const rows = await tenantDb(ctx.companyId).job.findMany({
    where: { status: { in: ["OPEN", "IN_PROGRESS"] } },
    orderBy: [{ number: "asc" }, { subNumber: "asc" }],
    select: { number: true, subNumber: true },
    take: 500,
  });
  return rows.map((j) => jobNumberLabel(j.number, j.subNumber));
}

/** Starts setup or production on a step (scanned, or picked after scanning the job). */
export async function startScanned(ctx: Ctx, input: { badge: string; pin: string; kind: "SETUP" | "PRODUCTION"; operationId: string }) {
  return clockOn(ctx, input.operationId, { badge: badgeFrom(input.badge), pin: input.pin, kind: input.kind });
}

/**
 * Step 0: unplanned work on a job. Adds a step at the end of the job's routing on the chosen work center
 * (no planned hours, marked "added on the shop floor"), then clocks the operator on to it. The usual
 * checks apply (badge + PIN, the operator must be on the machine's list); if clocking on fails, the step
 * isn't added.
 */
export async function startUnplanned(ctx: Ctx, input: { badge: string; pin: string; kind: "SETUP" | "PRODUCTION"; jobId: string; workCenter: string }) {
  requireRole(ctx, ...CAN_WORK);
  const employee = await identify(ctx, badgeFrom(input.badge), input.pin);
  const wc = await workCenterFrom(ctx, input.workCenter);
  const db = tenantDb(ctx.companyId);
  const job = await db.job.findFirst({ where: { id: input.jobId }, include: { operations: { select: { sequence: true } } } });
  if (!job || !WORKABLE.includes(job.status)) throw new UserFacingError("Job not found.");
  const qualified = await db.employeeWorkCenter.findFirst({ where: { employeeId: employee.id, workCenterId: wc.id } });
  if (!qualified) throw new UserFacingError(`${employee.name} isn't on the list of people who run ${wc.name}. An Admin or Office user can allow it on the step card.`);
  const last = Math.max(0, ...job.operations.map((o) => o.sequence));
  const op = await db.$transaction(async (tx) => {
    const created = await tx.jobOperation.create({
      data: {
        companyId: ctx.companyId,
        jobId: job.id,
        sequence: last + 10,
        kind: "WORK_CENTER",
        workCenterId: wc.id,
        description: `Unplanned work (added on the shop floor by ${employee.name})`,
        hourlyRate: wc.hourlyRate,
        addedOnFloor: true,
      },
    });
    await syncJobStatus(tx, ctx.companyId, job.id); // a finished job with new work is open again
    return created;
  });
  try {
    await clockOn(ctx, op.id, { badge: employee.number, pin: input.pin, kind: input.kind });
  } catch (e) {
    await db.$transaction(async (tx) => {
      await tx.jobOperation.delete({ where: { id: op.id, companyId: ctx.companyId } });
      await syncJobStatus(tx, ctx.companyId, job.id);
    });
    throw e;
  }
  return { job: jobNumberLabel(job.number, job.subNumber), step: op.sequence, workCenter: wc.name, employeeName: employee.name };
}
