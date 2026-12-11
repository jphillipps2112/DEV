import { beforeEach, describe, expect, it } from "vitest";
import { createCustomer } from "@/server/services/customers";
import { createPart } from "@/server/services/parts";
import { createWorkCenter } from "@/server/services/work-centers";
import { addJobOperation, cancelJob, createJob, getJob, removeJobOperation, reopenJob } from "@/server/services/jobs";
import { completeStep, recordQuantity, reopenStep, shopFloorQueue, shopFloorStations, startStep } from "@/server/services/shop-floor";
import { addMember } from "@/server/services/members";
import { db } from "@/server/db/client";
import { UserFacingError } from "@/server/services/errors";
import { makeCompany, resetDb } from "./helpers";

beforeEach(resetDb);

/** A job for 10 pieces with three steps: Mill (10), Deburr (20), outside Anodize (30). */
async function jobWithSteps(name = "A", dueDate = "2099-01-15") {
  const ctx = await makeCompany(name);
  const customer = await createCustomer(ctx, { name: `${name} Customer`, paymentTerms: "NET_30" });
  const part = await createPart(ctx, { customerId: customer.id, partNumber: `${name}-1`, description: "Bracket" });
  const mill = await createWorkCenter(ctx, { name: "Mill", hourlyRate: "95" });
  const deburr = await createWorkCenter(ctx, { name: "Deburr", hourlyRate: "40" });
  const job = await createJob(ctx, { customerId: customer.id, partId: part.id, quantity: "10", unitPrice: "50", dueDate });
  await addJobOperation(ctx, job.id, { kind: "WORK_CENTER", workCenterId: mill.id, setupHours: "1", runMinutesPerPiece: "5" });
  await addJobOperation(ctx, job.id, { kind: "WORK_CENTER", workCenterId: deburr.id, setupHours: "", runMinutesPerPiece: "1" });
  await addJobOperation(ctx, job.id, { kind: "OUTSIDE", description: "Anodize", vendor: "Plating Co", setupHours: "", runMinutesPerPiece: "" });
  const ops = (await getJob(ctx, job.id)).operations;
  return { ctx, customer, part, mill, deburr, job, ops };
}

const statusOf = async (s: Awaited<ReturnType<typeof jobWithSteps>>) => (await getJob(s.ctx, s.job.id)).status;

describe("working a job's steps", () => {
  it("moves the job from Open to In progress to Complete as steps are worked", async () => {
    const s = await jobWithSteps();
    expect(await statusOf(s)).toBe("OPEN");

    await startStep(s.ctx, s.ops[0].id);
    expect(await statusOf(s)).toBe("IN_PROGRESS");

    await completeStep(s.ctx, s.ops[0].id, "10");
    await completeStep(s.ctx, s.ops[1].id, "9"); // one scrapped: fewer than ordered is allowed
    expect(await statusOf(s)).toBe("IN_PROGRESS");
    await completeStep(s.ctx, s.ops[2].id, "9");
    expect(await statusOf(s)).toBe("COMPLETE");

    const ops = (await getJob(s.ctx, s.job.id)).operations;
    expect(ops.map((o) => [o.status, o.quantityDone])).toEqual([["DONE", 10], ["DONE", 9], ["DONE", 9]]);
    expect(ops[0].completedByName).toBe(s.ctx.userName);
    expect(ops[1].startedAt).toBeInstanceOf(Date); // finished without pressing Start: start time filled in
    expect(ops[1].completedAt).toBeInstanceOf(Date);
  });

  it("records a running count, which also starts the step", async () => {
    const s = await jobWithSteps();
    await recordQuantity(s.ctx, s.ops[0].id, "4");
    let op = (await getJob(s.ctx, s.job.id)).operations[0];
    expect([op.status, op.quantityDone]).toEqual(["IN_PROGRESS", 4]);
    await recordQuantity(s.ctx, s.ops[0].id, "7");
    op = (await getJob(s.ctx, s.job.id)).operations[0];
    expect(op.quantityDone).toBe(7);
    expect(await statusOf(s)).toBe("IN_PROGRESS");
  });

  it("undoing a finished step reopens a completed job", async () => {
    const s = await jobWithSteps();
    for (const op of s.ops) await completeStep(s.ctx, op.id, "10");
    expect(await statusOf(s)).toBe("COMPLETE");
    await reopenStep(s.ctx, s.ops[2].id);
    expect(await statusOf(s)).toBe("IN_PROGRESS");
    const op = (await getJob(s.ctx, s.job.id)).operations[2];
    expect([op.status, op.completedAt, op.completedByName]).toEqual(["IN_PROGRESS", null, null]);
  });

  it("adding a step to a finished job reopens it; removing the last open step finishes it", async () => {
    const s = await jobWithSteps();
    for (const op of s.ops) await completeStep(s.ctx, op.id, "10");
    const extra = await addJobOperation(s.ctx, s.job.id, { kind: "WORK_CENTER", workCenterId: s.mill.id, setupHours: "", runMinutesPerPiece: "" });
    expect(await statusOf(s)).toBe("IN_PROGRESS");
    await removeJobOperation(s.ctx, extra.id);
    expect(await statusOf(s)).toBe("COMPLETE");
  });

  it("refuses double starts and double finishes, and bad quantities", async () => {
    const s = await jobWithSteps();
    await startStep(s.ctx, s.ops[0].id);
    await expect(startStep(s.ctx, s.ops[0].id)).rejects.toThrow(/already been started/);
    await completeStep(s.ctx, s.ops[0].id, "10");
    await expect(completeStep(s.ctx, s.ops[0].id, "10")).rejects.toThrow(/already done/);
    await expect(recordQuantity(s.ctx, s.ops[0].id, "3")).rejects.toThrow(/Undo it first/);
    await expect(reopenStep(s.ctx, s.ops[1].id)).rejects.toThrow(/Only finished steps/);
    for (const bad of ["-1", "2.5", "abc", ""]) {
      await expect(completeStep(s.ctx, s.ops[1].id, bad)).rejects.toThrow();
    }
  });

  it("when two people change the same step at once, only one wins", async () => {
    const s = await jobWithSteps();
    const results = await Promise.allSettled([
      completeStep(s.ctx, s.ops[0].id, "10"),
      completeStep(s.ctx, s.ops[0].id, "8"),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const failed = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(failed.reason).toBeInstanceOf(UserFacingError);
  });

  it("cancelled and shipped jobs can't be worked; reopening a cancelled job restores the right status", async () => {
    const s = await jobWithSteps();
    await completeStep(s.ctx, s.ops[0].id, "10");
    await cancelJob(s.ctx, s.job.id);
    await expect(startStep(s.ctx, s.ops[1].id)).rejects.toThrow(/cancelled/);
    await reopenJob(s.ctx, s.job.id);
    expect(await statusOf(s)).toBe("IN_PROGRESS");

    await db.job.update({ where: { id: s.job.id }, data: { status: "SHIPPED" } });
    await expect(completeStep(s.ctx, s.ops[1].id, "10")).rejects.toThrow(/shipped/);
  });

  it("shop floor users work outside steps with these buttons (in-house steps use time); the name of whoever finished is kept", async () => {
    const s = await jobWithSteps();
    const member = await addMember(s.ctx, { name: "Pat Operator", email: `pat${Date.now()}@example.com`, password: "correct horse battery", role: "SHOP_FLOOR" });
    const floor = { companyId: s.ctx.companyId, userId: member.userId, userName: "Pat Operator", role: "SHOP_FLOOR" as const };
    expect((await shopFloorStations(floor)).map((x) => x.label)).toEqual(["Deburr", "Mill", "Outside services"]);
    await expect(startStep(floor, s.ops[0].id)).rejects.toThrow(/Clock on with your badge/);
    await completeStep(s.ctx, s.ops[0].id, "10");
    await completeStep(s.ctx, s.ops[1].id, "10");
    await startStep(floor, s.ops[2].id);
    await completeStep(floor, s.ops[2].id, "10");
    expect((await getJob(s.ctx, s.job.id)).operations[2].completedByName).toBe("Pat Operator");
  });
});

describe("the shop floor queue", () => {
  it("lists open steps by due date, marks which are ready, and filters by work center", async () => {
    const late = await jobWithSteps("A", "2000-01-01");
    const ctx = late.ctx;
    // A second, later job in the same company
    const job2 = await createJob(ctx, { customerId: late.customer.id, partId: late.part.id, quantity: "5", unitPrice: "1", dueDate: "2099-06-01" });
    await addJobOperation(ctx, job2.id, { kind: "WORK_CENTER", workCenterId: late.mill.id, setupHours: "", runMinutesPerPiece: "" });

    let all = await shopFloorQueue(ctx, undefined);
    expect(all.map((i) => [i.job.number, i.sequence])).toEqual([[1001, 10], [1001, 20], [1001, 30], [1002, 10]]);
    expect(all[0]).toMatchObject({ waitingOn: null, suggestedQuantity: 10, job: { late: true, customer: "A Customer" } });
    expect(all[1].waitingOn).toEqual({ sequence: 10, name: "Mill" });

    // Finish milling 9 good: deburr is now ready, suggested 9, and mill drops off the queue
    await completeStep(ctx, late.ops[0].id, "9");
    all = await shopFloorQueue(ctx, undefined);
    expect(all[0]).toMatchObject({ sequence: 20, waitingOn: null, suggestedQuantity: 9 });

    const mill = await shopFloorQueue(ctx, late.mill.id);
    expect(mill.map((i) => i.job.number)).toEqual([1002]);
    const outside = await shopFloorQueue(ctx, "OUTSIDE");
    expect(outside.map((i) => i.description)).toEqual(["Anodize"]);

    // Cancelled jobs leave the queue
    await cancelJob(ctx, job2.id);
    expect(await shopFloorQueue(ctx, late.mill.id)).toEqual([]);
  });

  it("never shows or changes another company's steps", async () => {
    const a = await jobWithSteps("A");
    const b = await jobWithSteps("B");
    const queueA = await shopFloorQueue(a.ctx, undefined);
    expect(queueA.every((i) => i.job.customer === "A Customer")).toBe(true);
    expect(await shopFloorQueue(a.ctx, b.mill.id)).toEqual([]);
    for (const attempt of [
      () => startStep(a.ctx, b.ops[0].id),
      () => recordQuantity(a.ctx, b.ops[0].id, "1"),
      () => completeStep(a.ctx, b.ops[0].id, "1"),
      () => reopenStep(a.ctx, b.ops[0].id),
    ]) {
      await expect(attempt()).rejects.toThrow(/Step not found/);
    }
    expect((await getJob(b.ctx, b.job.id)).operations.every((o) => o.status === "PENDING")).toBe(true);
  });
});
