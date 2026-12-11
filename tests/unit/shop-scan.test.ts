import { beforeEach, describe, expect, it } from "vitest";
import { createCustomer } from "@/server/services/customers";
import { createWorkCenter } from "@/server/services/work-centers";
import { addJobOperation, createJob, getJob } from "@/server/services/jobs";
import { createEmployee } from "@/server/services/employees";
import { addMember } from "@/server/services/members";
import { clockOff, jobTimeEntries } from "@/server/services/time-tracking";
import { jobChoices, lookupForStart, startScanned, startUnplanned, whoIsAt, workCenterChoices, workCenterFrom } from "@/server/services/shop-scan";
import { createScrapReason, listScrapReasons, setScrapReasonActive, updateScrapReason } from "@/server/services/scrap-reasons";
import { shopFloorQueue } from "@/server/services/shop-floor";
import { ForbiddenError } from "@/server/auth/permissions";
import { UserFacingError } from "@/server/services/errors";
import { makeCompany, resetDb } from "./helpers";

beforeEach(resetDb);

/** J-1001 for 10: Mill (1 h setup) → Deburr → outside Anodize. Pat (badge 7, PIN 4321) runs both machines; Lee (8) only Deburr. */
async function shop(name = "A") {
  const ctx = await makeCompany(name);
  const customer = await createCustomer(ctx, { name: `${name} Customer`, paymentTerms: "NET_30" });
  const mill = await createWorkCenter(ctx, { name: "Mill", hourlyRate: "95", code: "VF2" });
  const deburr = await createWorkCenter(ctx, { name: "Deburr", hourlyRate: "40" });
  const job = await createJob(ctx, { customerId: customer.id, freeformDescription: "Bracket", quantity: "10", unitPrice: "50", dueDate: "2099-01-15" });
  await addJobOperation(ctx, job.id, { kind: "WORK_CENTER", workCenterId: mill.id, setupHours: "1", runMinutesPerPiece: "5" });
  await addJobOperation(ctx, job.id, { kind: "WORK_CENTER", workCenterId: deburr.id, setupHours: "", runMinutesPerPiece: "1" });
  await addJobOperation(ctx, job.id, { kind: "OUTSIDE", description: "Anodize", vendor: "Plating Co", setupHours: "", runMinutesPerPiece: "" });
  await createEmployee(ctx, { number: "7", name: "Pat", pin: "4321", workCenterIds: [mill.id, deburr.id] });
  await createEmployee(ctx, { number: "8", name: "Lee", workCenterIds: [deburr.id] });
  const member = await addMember(ctx, { name: "Tablet", email: `tab${Date.now()}${name}@example.com`, password: "correct horse battery", role: "SHOP_FLOOR" });
  const floor = { companyId: ctx.companyId, userId: member.userId, userName: "Tablet", role: "SHOP_FLOOR" as const };
  return { ctx, floor, mill, deburr, job };
}

const pat = { badge: "EMP*7", pin: "4321" };

describe("scan station", () => {
  it("badge scan + PIN, then a step barcode starts time; a job barcode lists its in-house steps", async () => {
    const { floor, job } = await shop();
    await expect(whoIsAt(floor, "EMP*7", "1111")).rejects.toThrow("don't match");
    expect(await whoIsAt(floor, "EMP*7", "4321")).toMatchObject({ name: "Pat", badge: "7", running: [] });
    expect(await whoIsAt(floor, "8", "")).toMatchObject({ name: "Lee" }); // typed, no PIN set

    const found = await lookupForStart(floor, "J-1001*10*VF2");
    expect(found).toMatchObject({ kind: "step", step: { sequence: 10, workCenter: "Mill", job: "J-1001" }, movedTo: null });
    if (found.kind !== "step") throw new Error();
    await startScanned(floor, { ...pat, kind: "SETUP", operationId: found.step.id });
    const who = await whoIsAt(floor, "7", "4321");
    expect(who.running).toMatchObject([{ kind: "SETUP", job: "J-1001", step: 10, workCenter: "Mill", isFirst: true, remaining: 10 }]);

    // The job barcode (or typing its number) lists the open in-house steps; outside steps aren't offered.
    const byJob = await lookupForStart(floor, "j-1001");
    expect(byJob.kind === "job" && byJob.steps.map((s) => [s.sequence, s.workCenter])).toEqual([[10, "Mill"], [20, "Deburr"]]);
    expect(await jobChoices(floor)).toEqual(["J-1001"]);

    // A traveler printed before the step moved still finds it, and says where it runs now.
    const moved = await lookupForStart(floor, "J-1001*20*OLD");
    expect(moved).toMatchObject({ kind: "step", movedTo: "Deburr" });

    await expect(lookupForStart(floor, "J-1001*30*X")).rejects.toThrow("outside service");
    await expect(lookupForStart(floor, "J-1001*40*VF2")).rejects.toThrow("has no step 40");
    await expect(lookupForStart(floor, "J-9999")).rejects.toThrow("No job J-9999");
    await expect(lookupForStart(floor, "WC*VF2")).rejects.toThrow("isn't a job or step barcode");
    void job;
  });

  it("setup % complete: less than 100 leaves the setup open; 100 completes it", async () => {
    const { floor, job } = await shop();
    const step = (await getJob(floor, job.id)).operations[0];
    const e1 = await startScanned(floor, { ...pat, kind: "SETUP", operationId: step.id });
    await expect(clockOff(floor, e1.id, { pin: "4321", good: "0", scrap: "0", setupPercent: "120" })).rejects.toThrow("0 to 100");
    await clockOff(floor, e1.id, { pin: "4321", good: "0", scrap: "0", setupPercent: "60" });
    expect((await getJob(floor, job.id)).operations[0].setupDone).toBe(false);
    const e2 = await startScanned(floor, { ...pat, kind: "SETUP", operationId: step.id });
    await clockOff(floor, e2.id, { pin: "4321", good: "0", scrap: "0", setupPercent: "100%" });
    expect((await getJob(floor, job.id)).operations[0].setupDone).toBe(true);
    const entries = await jobTimeEntries(floor, job.id);
    expect(entries.map((e) => [e.setupPercent, e.setupComplete])).toEqual([[60, false], [100, true]]);
  });

  it("step 0: unplanned work adds a step on the scanned work center, uncapped and never making the job short", async () => {
    const { floor, ctx, job, deburr } = await shop();
    expect((await workCenterFrom(floor, "WC*vf2")).name).toBe("Mill");
    expect((await workCenterFrom(floor, "Deburr")).id).toBe(deburr.id);
    await expect(workCenterFrom(floor, "WC*NOPE")).rejects.toThrow("No work center NOPE");
    expect((await workCenterChoices(floor)).map((w) => [w.name, w.code])).toEqual([["Deburr", "DEBURR"], ["Mill", "VF2"]]);

    // Lee isn't on the Mill's list: refused, and no step is added.
    await expect(startUnplanned(floor, { badge: "8", pin: "", kind: "PRODUCTION", jobId: job.id, workCenter: "WC*VF2" })).rejects.toThrow("isn't on the list");
    expect((await getJob(ctx, job.id)).operations.length).toBe(3);

    const started = await startUnplanned(floor, { ...pat, kind: "PRODUCTION", jobId: job.id, workCenter: "WC*VF2" });
    expect(started).toMatchObject({ job: "J-1001", step: 40, workCenter: "Mill", employeeName: "Pat" });
    const ops = (await getJob(ctx, job.id)).operations;
    expect(ops.at(-1)).toMatchObject({ sequence: 40, description: "Unplanned work (added on the shop floor by Pat)" });
    // Nothing has passed step 30 yet, but unplanned work isn't capped by the step before.
    const entry = (await whoIsAt(floor, "7", "4321")).running[0];
    expect(entry).toMatchObject({ step: 40, isFirst: false, remaining: 10 });
    await clockOff(floor, entry.id, { pin: "4321", good: "3", scrap: "0", finishStep: "on" });
    const j = await getJob(ctx, job.id);
    expect(j.operations.at(-1)).toMatchObject({ status: "DONE", quantityDone: 3 });
    expect(j.short).toBe(0); // 3 off an unplanned step doesn't make the job short
    // The planned steps still cap each other, ignoring the unplanned one.
    const queue = await shopFloorQueue(floor, undefined);
    expect(queue.find((q) => q.sequence === 20)?.previousGood).toBe(0);
  });

  it("scrap reasons are a company list: defaults, add, rename, stop; a reason can ask for a note", async () => {
    const { ctx, floor, job } = await shop();
    expect((await listScrapReasons(floor)).map((r) => [r.name, r.needsNote])).toEqual([
      ["Setup piece", false], ["Machining error", false], ["Material defect", false], ["Other", true],
    ]);
    const wrong = await createScrapReason(ctx, { name: "Wrong material", needsNote: true });
    await expect(createScrapReason(ctx, { name: "wrong MATERIAL" })).rejects.toThrow("already exists");
    await expect(createScrapReason(floor, { name: "Floor's own" })).rejects.toThrow(ForbiddenError);
    await updateScrapReason(ctx, wrong.id, { name: "Wrong material sent" });
    const step = (await getJob(floor, job.id)).operations[1]; // Deburr: no setup
    const e = await startScanned(floor, { ...pat, kind: "PRODUCTION", operationId: step.id });
    await expect(clockOff(floor, e.id, { pin: "4321", good: "0", scrap: "1", scrapReason: wrong.id })).rejects.toThrow(
      "Say what happened (scrap reason Wrong material sent).",
    );
    await clockOff(floor, e.id, { pin: "4321", good: "0", scrap: "1", scrapReason: wrong.id, scrapNote: "4130 not 4140" });
    await updateScrapReason(ctx, wrong.id, { name: "Wrong stock" }); // the entry keeps the name it was saved with
    await setScrapReasonActive(ctx, wrong.id, false);
    expect((await listScrapReasons(floor)).map((r) => r.name)).not.toContain("Wrong stock");
    expect((await jobTimeEntries(floor, job.id)).map((x) => [x.scrapReason, x.scrapNote])).toEqual([["Wrong material sent", "4130 not 4140"]]);
  });

  it("another company's jobs, steps, work centers and reasons can't be scanned", async () => {
    const a = await shop("A");
    const b = await shop("B");
    const aStep = (await getJob(a.ctx, a.job.id)).operations[0];
    await expect(startScanned(b.floor, { ...pat, kind: "SETUP", operationId: aStep.id })).rejects.toThrow(UserFacingError);
    await expect(startUnplanned(b.floor, { ...pat, kind: "SETUP", jobId: a.job.id, workCenter: "WC*VF2" })).rejects.toThrow("Job not found");
    await expect(workCenterFrom(b.floor, a.mill.id)).rejects.toThrow("No work center");
    const aReason = (await listScrapReasons(a.floor))[0];
    const bStep = (await getJob(b.ctx, b.job.id)).operations[1];
    const e = await startScanned(b.floor, { ...pat, kind: "PRODUCTION", operationId: bStep.id });
    await expect(clockOff(b.floor, e.id, { pin: "4321", good: "0", scrap: "1", scrapReason: aReason.id })).rejects.toThrow("Choose why");
  });
});
