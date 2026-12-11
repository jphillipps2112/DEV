import { beforeEach, describe, expect, it } from "vitest";
import { createCustomer } from "@/server/services/customers";
import { createWorkCenter } from "@/server/services/work-centers";
import { addJobOperation, createJob, getJob } from "@/server/services/jobs";
import { createEmployee, setLaborBurden, listRateClasses, updateEmployee } from "@/server/services/employees";
import { completeStep, reopenStep, shopFloorQueue } from "@/server/services/shop-floor";
import { clockOff, clockOn, correctEntry, deleteEntry, finishStep, jobActualLabor, jobTimeEntries } from "@/server/services/time-tracking";
import { entryCost, hoursBetween, shortBy } from "@/server/services/job-cost";
import { addMember } from "@/server/services/members";
import { jobCostReport } from "@/server/services/job-cost-report";
import { ForbiddenError } from "@/server/auth/permissions";
import { db } from "@/server/db/client";
import { listScrapReasons } from "@/server/services/scrap-reasons";
import { makeCompany, resetDb } from "./helpers";

beforeEach(resetDb);

/**
 * A job for 10 pieces: Mill (1 h planned setup, step 10), Deburr (no setup, step 20), outside Anodize (30).
 * Pat (badge 7, PIN 4321, $20/h) runs both machines; Lee (badge 8, no PIN, no pay rate) runs Deburr only.
 * Mill machine rate $30/h, Deburr $10/h. Labor burden 25%.
 */
async function shop(name = "A") {
  const ctx = await makeCompany(name);
  const customer = await createCustomer(ctx, { name: `${name} Customer`, paymentTerms: "NET_30" });
  const mill = await createWorkCenter(ctx, { name: "Mill", hourlyRate: "95", machineRate: "30" });
  const deburr = await createWorkCenter(ctx, { name: "Deburr", hourlyRate: "40", machineRate: "10" });
  const job = await createJob(ctx, { customerId: customer.id, freeformDescription: "Bracket", quantity: "10", unitPrice: "50", dueDate: "2099-01-15" });
  await addJobOperation(ctx, job.id, { kind: "WORK_CENTER", workCenterId: mill.id, setupHours: "1", runMinutesPerPiece: "5" });
  await addJobOperation(ctx, job.id, { kind: "WORK_CENTER", workCenterId: deburr.id, setupHours: "", runMinutesPerPiece: "1" });
  await addJobOperation(ctx, job.id, { kind: "OUTSIDE", description: "Anodize", vendor: "Plating Co", setupHours: "", runMinutesPerPiece: "" });
  await setLaborBurden(ctx, { laborBurdenPercent: "25" });
  const pat = await createEmployee(ctx, { number: "7", name: "Pat", payRate: "20", pin: "4321", workCenterIds: [mill.id, deburr.id] });
  const lee = await createEmployee(ctx, { number: "8", name: "Lee", workCenterIds: [deburr.id] });
  const member = await addMember(ctx, { name: "Tablet", email: `tab${Date.now()}${name}@example.com`, password: "correct horse battery", role: "SHOP_FLOOR" });
  const floor = { companyId: ctx.companyId, userId: member.userId, userName: "Tablet", role: "SHOP_FLOOR" as const };
  const ops = (await getJob(ctx, job.id)).operations;
  return { ctx, floor, customer, mill, deburr, job, ops, pat, lee };
}

/** Moves an entry's start back, so stopping it records that many hours. */
const backdate = (id: string, hours: number) =>
  db.timeEntry.update({ where: { id }, data: { startedAt: new Date(Date.now() - hours * 3_600_000) } });

const stop = { pin: "4321", good: "0", scrap: "0" };

/** The id of a scrap reason in the company's list (it starts with the four standard ones). */
async function reasonId(ctx: Parameters<typeof listScrapReasons>[0], name: string) {
  return (await listScrapReasons(ctx)).find((r) => r.name === name)!.id;
}

describe("time entry maths (hand-checked)", () => {
  it("labor = hours × pay × class multiplier × (1 + burden); machine = hours × machine rate", () => {
    // 1.5 h × $20 × 1.5 (overtime) × 1.25 = $56.25; 1.5 h × $30 = $45.00
    const c = entryCost("1.5", { payRate: "20", multiplier: "1.5", burdenPercent: "25", machineRate: "30" });
    expect([c.labor?.toFixed(2), c.machine?.toFixed(2)]).toEqual(["56.25", "45.00"]);
    // 0.3333 h × $18.75 × 1 × 1.3 = 8.1242… → $8.12; missing rates give null
    const d = entryCost("0.3333", { payRate: "18.75", multiplier: "1", burdenPercent: "30", machineRate: null });
    expect([d.labor?.toFixed(2), d.machine]).toEqual(["8.12", null]);
    expect(entryCost("2", { payRate: null, multiplier: null, burdenPercent: null, machineRate: "5" }).labor).toBeNull();
  });

  it("hours between two times, to 4 places; short = order less the fewest good off a finished step", () => {
    const t = new Date("2026-12-11T08:00:00Z");
    expect(hoursBetween(t, new Date("2026-12-11T09:20:00Z")).toString()).toBe("1.3333");
    expect(hoursBetween(t, t).toString()).toBe("0");
    expect(shortBy(10, [{ status: "DONE", quantityDone: 10 }, { status: "DONE", quantityDone: 8 }, { status: "IN_PROGRESS", quantityDone: 2 }])).toBe(2);
    expect(shortBy(10, [{ status: "DONE", quantityDone: 12 }])).toBe(0);
    expect(shortBy(10, [{ status: "PENDING", quantityDone: 0 }])).toBe(0);
  });
});

describe("clocking time on job steps", () => {
  it("setup then production, with costs from the rates when stopped (rule 1)", async () => {
    const s = await shop();
    // Production before setup is refused on a step with planned setup
    await expect(clockOn(s.floor, s.ops[0].id, { badge: "7", pin: "4321", kind: "PRODUCTION" })).rejects.toThrow(/Finish the setup first/);
    const setup = await clockOn(s.floor, s.ops[0].id, { badge: "7", pin: "4321", kind: "SETUP" });
    expect((await getJob(s.ctx, s.job.id)).status).toBe("IN_PROGRESS");
    await backdate(setup.id, 1.5);
    // Stopped without ticking "complete": setup still open, production still refused
    await clockOff(s.floor, setup.id, { ...stop, scrap: "1", scrapReason: await reasonId(s.floor, "Setup piece") });
    await expect(clockOn(s.floor, s.ops[0].id, { badge: "7", pin: "4321", kind: "PRODUCTION" })).rejects.toThrow(/Finish the setup first/);
    const setup2 = await clockOn(s.floor, s.ops[0].id, { badge: "7", pin: "4321", kind: "SETUP" });
    await backdate(setup2.id, 0.5);
    await clockOff(s.floor, setup2.id, { ...stop, setupComplete: "on" });
    await expect(clockOn(s.floor, s.ops[0].id, { badge: "7", pin: "4321", kind: "SETUP" })).rejects.toThrow(/already marked complete/);
    const run = await clockOn(s.floor, s.ops[0].id, { badge: "7", pin: "4321", kind: "PRODUCTION" });
    await backdate(run.id, 0.25);
    await clockOff(s.floor, run.id, { ...stop, good: "10", finishStep: "on" });

    const op = (await getJob(s.ctx, s.job.id)).operations[0];
    expect([op.status, op.quantityDone, op.scrapQuantity, op.completedByName]).toEqual(["DONE", 10, 1, "Pat"]);
    const entries = await jobTimeEntries(s.ctx, s.job.id);
    expect(entries.map((e) => [e.kind, e.hours, e.good, e.scrap, e.scrapReason, e.setupComplete])).toEqual([
      ["SETUP", "1.50", 0, 1, "Setup piece", false],
      ["SETUP", "0.50", 0, 0, null, true],
      ["PRODUCTION", "0.25", 10, 0, null, false],
    ]);
    // Admin sees costs: 1.5 h × $20 × 1 × 1.25 = 37.50 labor, 1.5 × 30 = 45.00 machine
    expect([entries[0].laborCost, entries[0].machineCost, entries[0].rateClassName]).toEqual(["37.50", "45.00", "Regular"]);
    const actual = await jobActualLabor(s.ctx, s.job.id);
    // 2.25 h in all: labor 37.50 + 12.50 + 6.25; machine 45.00 + 15.00 + 7.50
    expect([actual.labor.toFixed(2), actual.machine.toFixed(2), actual.missing]).toEqual(["56.25", "67.50", 0]);
    // A later pay rise doesn't change a finished entry
    await updateEmployee(s.ctx, s.pat.id, { number: "7", name: "Pat", payRate: "30", workCenterIds: [s.mill.id, s.deburr.id] });
    expect((await jobActualLabor(s.ctx, s.job.id)).labor.toFixed(2)).toBe("56.25");
    // Office and Shop Floor never see the per-entry pay cost
    expect((await jobTimeEntries(s.floor, s.job.id))[0].laborCost).toBeNull();
  });

  it("a step with no planned setup can go straight to production; missing pay rate is flagged", async () => {
    const s = await shop();
    const e = await clockOn(s.floor, s.ops[1].id, { badge: "8", kind: "PRODUCTION" }); // Lee has no PIN
    await backdate(e.id, 2);
    await clockOff(s.floor, e.id, { good: "0", scrap: "0" });
    const [entry] = await jobTimeEntries(s.ctx, s.job.id);
    expect([entry.laborCost, entry.machineCost, entry.missingRate]).toEqual([null, "20.00", true]);
    expect((await jobActualLabor(s.ctx, s.job.id)).missing).toBe(1);
  });

  it("checks the badge and PIN, the work center list (manager can allow), and double clock-ons", async () => {
    const s = await shop();
    await expect(clockOn(s.floor, s.ops[1].id, { badge: "7", pin: "1111", kind: "PRODUCTION" })).rejects.toThrow(/don't match/);
    await expect(clockOn(s.floor, s.ops[1].id, { badge: "99", kind: "PRODUCTION" })).rejects.toThrow(/don't match/);
    // Lee isn't on Mill's list; Shop Floor can't override, a manager can
    await expect(clockOn(s.floor, s.ops[0].id, { badge: "8", kind: "SETUP" })).rejects.toThrow(/isn't on the list of people who run Mill/);
    await expect(clockOn(s.floor, s.ops[0].id, { badge: "8", kind: "SETUP", override: "on" })).rejects.toThrow(/isn't on the list/);
    const ok = await clockOn(s.ctx, s.ops[0].id, { badge: "8", kind: "SETUP", override: "on" });
    expect(ok.overridden).toBe(true);
    await expect(clockOn(s.ctx, s.ops[0].id, { badge: "8", kind: "SETUP", override: "on" })).rejects.toThrow(/already clocked on/);
    // Stopping needs the person's PIN on the tablet; a manager can stop it without
    const pat = await clockOn(s.floor, s.ops[1].id, { badge: "7", pin: "4321", kind: "PRODUCTION" });
    await expect(clockOff(s.floor, pat.id, { pin: "", good: "0", scrap: "0" })).rejects.toThrow(/Enter Pat's PIN/);
    await clockOff(s.ctx, pat.id, { good: "0", scrap: "0" });
    await expect(clockOff(s.ctx, pat.id, { good: "0", scrap: "0" })).rejects.toThrow(/already stopped/);
    // Outside steps aren't timed
    await expect(clockOn(s.floor, s.ops[2].id, { badge: "7", pin: "4321", kind: "PRODUCTION" })).rejects.toThrow(/in-house steps only/);
  });

  it("scrap needs a reason, and Other needs a note (rule 2)", async () => {
    const s = await shop();
    const e = await clockOn(s.floor, s.ops[1].id, { badge: "8", kind: "PRODUCTION" });
    await expect(clockOff(s.floor, e.id, { good: "0", scrap: "2" })).rejects.toThrow(/why the pieces were scrapped/);
    await expect(clockOff(s.floor, e.id, { good: "0", scrap: "2", scrapReason: await reasonId(s.floor, "Other") })).rejects.toThrow(/Say what happened/);
    await expect(clockOff(s.floor, e.id, { good: "0", scrap: "-1" })).rejects.toThrow(/whole number/);
    await clockOff(s.floor, e.id, { good: "0", scrap: "2", scrapReason: await reasonId(s.floor, "Other"), scrapNote: "Dropped" });
    const [entry] = await jobTimeEntries(s.ctx, s.job.id);
    expect([entry.scrap, entry.scrapReason, entry.scrapNote]).toEqual([2, "Other", "Dropped"]);
  });

  it("first step over the job quantity needs confirming; later steps can't pass on more than they got (rule 3)", async () => {
    const s = await shop();
    const setup = await clockOn(s.floor, s.ops[0].id, { badge: "7", pin: "4321", kind: "SETUP" });
    await clockOff(s.floor, setup.id, { ...stop, setupComplete: "on" });
    const run = await clockOn(s.floor, s.ops[0].id, { badge: "7", pin: "4321", kind: "PRODUCTION" });
    await expect(clockOff(s.floor, run.id, { ...stop, good: "12" })).rejects.toThrow(/over the job quantity \(10\) by 2/);
    await clockOff(s.floor, run.id, { ...stop, good: "12", confirmOver: "on", finishStep: "on" });
    // Deburr: the Mill passed on 12; 13 is refused, across two entries too
    const d1 = await clockOn(s.floor, s.ops[1].id, { badge: "8", kind: "PRODUCTION" });
    await clockOff(s.floor, d1.id, { good: "8", scrap: "0" });
    const d2 = await clockOn(s.floor, s.ops[1].id, { badge: "8", kind: "PRODUCTION" });
    await expect(clockOff(s.floor, d2.id, { good: "5", scrap: "0" })).rejects.toThrow(/Step 10 has passed on 12 good pieces/);
    await clockOff(s.floor, d2.id, { good: "4", scrap: "0", finishStep: "on" });
    expect((await getJob(s.ctx, s.job.id)).operations[1].quantityDone).toBe(12);
    // The outside step is capped the same way
    await expect(completeStep(s.floor, s.ops[2].id, "13")).rejects.toThrow(/Step 20 has passed on 12/);
  });

  it("a step can be finished short; the next expects the lower count and the job shows how short (rule 4)", async () => {
    const s = await shop();
    const setup = await clockOn(s.floor, s.ops[0].id, { badge: "7", pin: "4321", kind: "SETUP" });
    await clockOff(s.floor, setup.id, { ...stop, setupComplete: "on" });
    const run = await clockOn(s.floor, s.ops[0].id, { badge: "7", pin: "4321", kind: "PRODUCTION" });
    await clockOff(s.floor, run.id, { ...stop, good: "8", scrap: "2", scrapReason: await reasonId(s.floor, "Machining error"), finishStep: "on" });
    const queue = await shopFloorQueue(s.floor, undefined);
    expect(queue[0]).toMatchObject({ sequence: 20, suggestedQuantity: 8, previousGood: 8, job: { short: 2 } });
  });

  it("finishing a step: nobody may still be clocked on, and setup must be complete", async () => {
    const s = await shop();
    await expect(finishStep(s.floor, s.ops[0].id)).rejects.toThrow(/setup isn't marked complete/);
    const a = await clockOn(s.floor, s.ops[1].id, { badge: "7", pin: "4321", kind: "PRODUCTION" });
    const b = await clockOn(s.floor, s.ops[1].id, { badge: "8", kind: "PRODUCTION" });
    await expect(clockOff(s.floor, a.id, { ...stop, finishStep: "on" })).rejects.toThrow(/Lee is still clocked on/);
    await clockOff(s.floor, b.id, { good: "0", scrap: "0" });
    await expect(finishStep(s.floor, s.ops[1].id)).rejects.toThrow(/Pat is still clocked on/);
    await clockOff(s.floor, a.id, stop);
    await finishStep(s.floor, s.ops[1].id);
    expect((await getJob(s.ctx, s.job.id)).operations[1].status).toBe("DONE");
  });

  it("in-house steps are worked with time, not the old buttons, for Shop Floor users", async () => {
    const s = await shop();
    await expect(completeStep(s.floor, s.ops[1].id, "10")).rejects.toThrow(/Clock on with your badge/);
    // A manager may mark an untimed step done; once time exists, pieces come from the entries
    await completeStep(s.ctx, s.ops[1].id, "0");
    await reopenStep(s.ctx, s.ops[1].id);
    const e = await clockOn(s.floor, s.ops[1].id, { badge: "8", kind: "PRODUCTION" });
    await clockOff(s.floor, e.id, { good: "0", scrap: "0" });
    await expect(completeStep(s.ctx, s.ops[1].id, "0")).rejects.toThrow(/come from its time entries/);
  });

  it("only Admin and Office undo a finished step or correct and delete time (rule 5)", async () => {
    const s = await shop();
    const e = await clockOn(s.floor, s.ops[1].id, { badge: "7", pin: "4321", kind: "PRODUCTION" });
    await clockOff(s.floor, e.id, { ...stop, good: "0", finishStep: "on" });
    await expect(reopenStep(s.floor, s.ops[1].id)).rejects.toThrow(ForbiddenError);
    const fix = { kind: "PRODUCTION" as const, startedAt: "2026-12-11T08:00", endedAt: "2026-12-11T10:00", good: "0", scrap: "0" };
    await expect(correctEntry(s.floor, e.id, fix)).rejects.toThrow(ForbiddenError);
    await expect(deleteEntry(s.floor, e.id)).rejects.toThrow(ForbiddenError);

    // Office corrects to 2 hours on overtime: 2 × 20 × 1.5 × 1.25 = 75.00; machine 2 × 10 = 20.00
    const office = { ...s.ctx, role: "OFFICE" as const, userName: "Olive" };
    const overtime = (await listRateClasses(s.ctx)).find((c) => c.name === "Overtime")!;
    await correctEntry(office, e.id, { ...fix, rateClassId: overtime.id });
    const [entry] = await jobTimeEntries(s.ctx, s.job.id);
    expect([entry.hours, entry.laborCost, entry.machineCost, entry.rateClassName, entry.correctedByName]).toEqual(["2.00", "75.00", "20.00", "Overtime", "Olive"]);
    await expect(correctEntry(office, e.id, { ...fix, endedAt: "2026-12-11T07:00" })).rejects.toThrow(/after the start/);
    await reopenStep(office, s.ops[1].id);
    await deleteEntry(office, e.id);
    expect(await jobTimeEntries(s.ctx, s.job.id)).toEqual([]);
  });

  it("another company can't clock on to, stop, correct or see a company's time", async () => {
    const a = await shop("A");
    const b = await shop("B");
    const e = await clockOn(a.floor, a.ops[1].id, { badge: "8", kind: "PRODUCTION" });
    // B's badge 8 exists in B, but A's step isn't B's
    await expect(clockOn(b.floor, a.ops[1].id, { badge: "8", kind: "PRODUCTION" })).rejects.toThrow(/Step not found/);
    await expect(clockOff(b.ctx, e.id, { good: "0", scrap: "0" })).rejects.toThrow(/not found/);
    await expect(deleteEntry(b.ctx, e.id)).rejects.toThrow(/not found/);
    expect(await jobTimeEntries(b.ctx, a.job.id)).toEqual([]);
    expect((await jobActualLabor(b.ctx, a.job.id)).entries).toBe(0);
    expect(await jobTimeEntries(a.ctx, a.job.id)).toHaveLength(1);
  });
});

describe("job cost summary", () => {
  it("compares the estimate with time clocked and works out profit (hand-checked)", async () => {
    const s = await shop();
    // Mill: Pat sets up for 1 h, runs 0.5 h, 10 good. Deburr: Lee (no pay rate) 0.25 h, 10 good. Anodize done.
    const setup = await clockOn(s.floor, s.ops[0].id, { badge: "7", pin: "4321", kind: "SETUP" });
    await backdate(setup.id, 1);
    await clockOff(s.floor, setup.id, { ...stop, setupComplete: "on" });
    const run = await clockOn(s.floor, s.ops[0].id, { badge: "7", pin: "4321", kind: "PRODUCTION" });
    await backdate(run.id, 0.5);
    await clockOff(s.floor, run.id, { ...stop, good: "10", finishStep: "on" });
    const d = await clockOn(s.floor, s.ops[1].id, { badge: "8", kind: "PRODUCTION" });
    await backdate(d.id, 0.25);
    await clockOff(s.floor, d.id, { good: "10", scrap: "0", finishStep: "on" });
    await completeStep(s.floor, s.ops[2].id, "10");

    const r = await jobCostReport(s.ctx, s.job.id);
    // Estimate: Mill (1 + 5 × 10 ÷ 60) h × $95 = 174.1666…; Deburr (1 × 10 ÷ 60) h × $40 = 6.6666… → 180.83
    expect(r.steps.map((x) => [x.sequence, x.plannedHours, x.estimate, x.actualSetupHours, x.actualRunHours, x.actual])).toEqual([
      [10, "1.83", "174.17", "1.00", "0.50", "82.50"], // labor 25.00 + 12.50, machine 30.00 + 15.00
      [20, "0.17", "6.67", "0.00", "0.25", "2.50"], // no pay rate: machine 0.25 × 10 only
      [30, null, "0.00", null, null, "0.00"],
    ]);
    expect(r.rows.map((x) => [x.key, x.estimate, x.actual, x.variance])).toEqual([
      ["inHouse", "180.83", "85.00", "-95.83"],
      ["outside", "0.00", "0.00", "0.00"],
      ["material", "0.00", "0.00", "0.00"],
    ]);
    expect(r.actualSplit).toEqual({ labor: "37.50", machine: "47.50" });
    expect(r.totals).toMatchObject({ estimate: "180.83", actual: "85.00", variance: "-95.83", plannedHours: "2.00", actualHours: "1.75" });
    // Nothing shipped yet: revenue is the order, 10 × $50
    expect(r.revenue).toMatchObject({
      basis: "ordered",
      revenue: "500.00",
      estimatedProfit: "319.17",
      estimatedMargin: "63.8",
      actualProfit: "415.00",
      actualMargin: "83.0",
      perPieceEstimate: "18.08",
      perPieceActual: "8.50",
    });
    expect(r.warnings.join(" ")).toMatch(/1 time entry has no pay rate/);
    // Office may see it; Shop Floor may not; another company can't
    await expect(jobCostReport({ ...s.ctx, role: "OFFICE" }, s.job.id)).resolves.toBeTruthy();
    await expect(jobCostReport(s.floor, s.job.id)).rejects.toThrow(ForbiddenError);
    const other = await makeCompany("Other");
    await expect(jobCostReport(other, s.job.id)).rejects.toThrow(/Job not found/);
  });
});
