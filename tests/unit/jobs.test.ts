import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db/client";
import { createCustomer } from "@/server/services/customers";
import { createPart } from "@/server/services/parts";
import { createWorkCenter } from "@/server/services/work-centers";
import {
  addLine, addOperation, addOutsideService, addQuantity, createQuote, getQuote, setQuantityOverride,
  setQuoteStatus, updateLineCosts,
} from "@/server/services/quotes";
import {
  addJobOperation, cancelJob, createJob, getJob, isLate, jobsForQuote, listJobs,
  removeJobOperation, reopenJob, updateJobDetails, updateJobOperation,
} from "@/server/services/jobs";
import { ForbiddenError } from "@/server/auth/permissions";
import { UserFacingError } from "@/server/services/errors";
import { createJobsFromQuote } from "@/server/services/sales-orders";
import { makeCompany, resetDb } from "./helpers";

beforeEach(resetDb);

async function wonQuote(name = "A") {
  const ctx = await makeCompany(name);
  const customer = await createCustomer(ctx, { name: `${name} Customer`, paymentTerms: "NET_30" });
  const part = await createPart(ctx, { customerId: customer.id, partNumber: "VB-1", revision: "A", description: "Valve body" });
  const part2 = await createPart(ctx, { customerId: customer.id, partNumber: "SH-2", description: "Shaft" });
  const mill = await createWorkCenter(ctx, { name: "Mill", hourlyRate: "95" });
  const deburr = await createWorkCenter(ctx, { name: "Deburr", hourlyRate: "40" });
  const quote = await createQuote(ctx, customer.id);
  const line = await addLine(ctx, quote.id, part.id);
  await updateLineCosts(ctx, line.id, { materialCostPerPiece: "12.3456", markupPercent: "25" });
  await addOperation(ctx, line.id, { workCenterId: mill.id, setupHours: "1.5", runMinutesPerPiece: "6", description: "Mill complete" });
  await addOperation(ctx, line.id, { workCenterId: deburr.id, setupHours: "0", runMinutesPerPiece: "1.5" });
  await addOutsideService(ctx, line.id, { description: "Anodize", vendor: "Plating Co", costPerPiece: "2.25", lotCharge: "75" });
  await addQuantity(ctx, line.id, { quantity: "10" });
  await addQuantity(ctx, line.id, { quantity: "100" });
  const line2 = await addLine(ctx, quote.id, part2.id);
  await addQuantity(ctx, line2.id, { quantity: "5" });
  await setQuoteStatus(ctx, quote.id, "SENT");
  await setQuoteStatus(ctx, quote.id, "WON");
  return { ctx, customer, part, part2, mill, deburr, quote, line, line2 };
}

describe("creating jobs from a won quote", () => {
  it("creates one job per chosen part with the routing, outside services and quoted price", async () => {
    const s = await wonQuote();
    const jobs = await createJobsFromQuote(s.ctx, s.quote.id, {
      customerPo: "PO-778",
      lines: [
        { lineId: s.line.id, quantity: "10", dueDate: "2027-01-15" },
        { lineId: s.line2.id, quantity: "5", dueDate: "2027-01-20" },
      ],
    });
    expect(jobs.map((j) => j.number)).toEqual([1001, 1002]);

    const j = await getJob(s.ctx, jobs[0].id);
    expect(j).toMatchObject({
      status: "OPEN", quantity: 10, unitPrice: "58.56", total: "585.60", customerPo: "PO-778",
      quote: { number: 1001 }, part: { partNumber: "VB-1" },
    });
    expect(j.dueDate.toISOString().slice(0, 10)).toBe("2027-01-15");
    expect(j.operations.map((o) => [o.sequence, o.kind, o.workCenter?.name ?? o.vendor, o.description])).toEqual([
      [10, "WORK_CENTER", "Mill", "Mill complete"],
      [20, "WORK_CENTER", "Deburr", null],
      [30, "OUTSIDE", "Plating Co", "Anodize"],
    ]);
    expect((await jobsForQuote(s.ctx, s.quote.id)).map((x) => x.number)).toEqual([1001, 1002]);
  });

  it("uses the price override for a quoted quantity, and prices other quantities fresh", async () => {
    const s = await wonQuote();
    // Override must be set while the quote is a draft
    await setQuoteStatus(s.ctx, s.quote.id, "SENT");
    await setQuoteStatus(s.ctx, s.quote.id, "DRAFT");
    const q = await getQuote(s.ctx, s.quote.id);
    await setQuantityOverride(s.ctx, q.lines[0].quantities[0].id, "60");
    await setQuoteStatus(s.ctx, s.quote.id, "SENT");
    await setQuoteStatus(s.ctx, s.quote.id, "WON");

    const [ten] = await createJobsFromQuote(s.ctx, s.quote.id, { lines: [{ lineId: s.line.id, quantity: "10", dueDate: "2027-01-15" }] });
    expect((await getJob(s.ctx, ten.id)).unitPrice).toBe("60.00");
    const [fifty] = await createJobsFromQuote(s.ctx, s.quote.id, { lines: [{ lineId: s.line.id, quantity: "50", dueDate: "2027-01-15" }] });
    // cost at 50 = 617.28 + 142.50 + 525 + 187.50 = 1472.28 × 1.25 / 50 = 36.807 -> 36.81
    expect((await getJob(s.ctx, fifty.id)).unitPrice).toBe("36.81");
  });

  it("refuses quotes that are not won, bad input, and lines from other quotes", async () => {
    const s = await wonQuote();
    const draft = await createQuote(s.ctx, s.customer.id);
    await expect(createJobsFromQuote(s.ctx, draft.id, { lines: [{ lineId: s.line.id, quantity: "1", dueDate: "2027-01-01" }] }))
      .rejects.toThrow("Only won quotes");
    await expect(createJobsFromQuote(s.ctx, s.quote.id, { lines: [] })).rejects.toThrow();
    await expect(createJobsFromQuote(s.ctx, s.quote.id, { lines: [{ lineId: s.line.id, quantity: "0", dueDate: "2027-01-01" }] })).rejects.toThrow();
    await expect(createJobsFromQuote(s.ctx, s.quote.id, { lines: [{ lineId: s.line.id, quantity: "1", dueDate: "2027-02-30" }] })).rejects.toThrow();
    const otherQuote = await createQuote(s.ctx, s.customer.id);
    const otherLine = await addLine(s.ctx, otherQuote.id, s.part.id);
    await expect(createJobsFromQuote(s.ctx, s.quote.id, { lines: [{ lineId: otherLine.id, quantity: "1", dueDate: "2027-01-01" }] }))
      .rejects.toThrow("not on this quote");
    expect(await listJobs(s.ctx)).toHaveLength(0); // nothing half-created
  });
});

describe("jobs without a quote, and changes", () => {
  it("creates a repeat-order job, edits it, adds and removes steps", async () => {
    const s = await wonQuote();
    const job = await createJob(s.ctx, {
      customerId: s.customer.id, partId: s.part.id, quantity: "25", unitPrice: "40", dueDate: "2027-03-01",
    });
    expect(job.number).toBe(1001);
    await addJobOperation(s.ctx, job.id, { kind: "WORK_CENTER", workCenterId: s.mill.id, setupHours: "1", runMinutesPerPiece: "5" });
    await addJobOperation(s.ctx, job.id, { kind: "OUTSIDE", description: "Heat treat", vendor: "HT Inc", setupHours: "", runMinutesPerPiece: "" });
    await expect(addJobOperation(s.ctx, job.id, { kind: "WORK_CENTER", setupHours: "", runMinutesPerPiece: "" })).rejects.toThrow();
    await expect(addJobOperation(s.ctx, job.id, { kind: "OUTSIDE", setupHours: "", runMinutesPerPiece: "" })).rejects.toThrow();
    let j = await getJob(s.ctx, job.id);
    expect(j.operations.map((o) => [o.sequence, o.kind])).toEqual([[10, "WORK_CENTER"], [20, "OUTSIDE"]]);
    expect(j.total).toBe("1000.00");

    await updateJobDetails(s.ctx, job.id, { dueDate: "2027-03-15", customerPo: "PO-9", notes: "Rush" });
    await removeJobOperation(s.ctx, j.operations[1].id);
    j = await getJob(s.ctx, job.id);
    expect(j).toMatchObject({ customerPo: "PO-9", notes: "Rush" });
    expect(j.operations).toHaveLength(1);

    await expect(createJob(s.ctx, { customerId: s.customer.id, partId: "nope", quantity: "1", unitPrice: "1", dueDate: "2027-01-01" }))
      .rejects.toThrow(UserFacingError);
  });

  it("edits steps in place (the routing grid): only the fields sent, only fields of that kind, not done steps", async () => {
    const s = await wonQuote();
    const [job] = await createJobsFromQuote(s.ctx, s.quote.id, { lines: [{ lineId: s.line.id, quantity: "10", dueDate: "2027-01-15" }] });
    let j = await getJob(s.ctx, job.id);
    const [mill, , outside] = j.operations;
    await updateJobOperation(s.ctx, mill.id, { runMinutesPerPiece: "7.25" });
    await updateJobOperation(s.ctx, outside.id, { vendor: "Anodize Inc", outsideCostPerPiece: "2.5", outsideLotCharge: "" });
    // Fields that don't belong to the step's kind are ignored
    await updateJobOperation(s.ctx, mill.id, { vendor: "Nope", outsideCostPerPiece: "9" });
    await updateJobOperation(s.ctx, outside.id, { setupHours: "4" });
    j = await getJob(s.ctx, job.id);
    expect(j.operations[0]).toMatchObject({ description: "Mill complete", setupHours: "1.5", runMinutesPerPiece: "7.25", vendor: null });
    expect(j.operations[2]).toMatchObject({ description: "Anodize", vendor: "Anodize Inc", outsideCostPerPiece: "2.5", outsideLotCharge: "0.00", setupHours: "0" });
    await expect(updateJobOperation(s.ctx, outside.id, { description: "" })).rejects.toThrow("Describe the outside service.");
    await expect(updateJobOperation(s.ctx, mill.id, { setupHours: "abc" })).rejects.toThrow();
    await db.jobOperation.update({ where: { id: mill.id }, data: { status: "DONE" } });
    await expect(updateJobOperation(s.ctx, mill.id, { setupHours: "2" })).rejects.toThrow("undo it first");
  });

  it("started steps can't be removed", async () => {
    const s = await wonQuote();
    const [job] = await createJobsFromQuote(s.ctx, s.quote.id, { lines: [{ lineId: s.line.id, quantity: "10", dueDate: "2027-01-15" }] });
    const j = await getJob(s.ctx, job.id);
    await db.jobOperation.update({ where: { id: j.operations[0].id }, data: { status: "IN_PROGRESS" } });
    await expect(removeJobOperation(s.ctx, j.operations[0].id)).rejects.toThrow("started");
  });

  it("cancels and reopens; cancelled jobs are locked", async () => {
    const s = await wonQuote();
    const [job] = await createJobsFromQuote(s.ctx, s.quote.id, { lines: [{ lineId: s.line.id, quantity: "10", dueDate: "2027-01-15" }] });
    await cancelJob(s.ctx, job.id);
    expect((await getJob(s.ctx, job.id)).status).toBe("CANCELLED");
    await expect(updateJobDetails(s.ctx, job.id, { dueDate: "2027-01-01" })).rejects.toThrow("cancelled");
    await expect(addJobOperation(s.ctx, job.id, { kind: "OUTSIDE", description: "X", setupHours: "", runMinutesPerPiece: "" })).rejects.toThrow("cancelled");
    await reopenJob(s.ctx, job.id);
    expect((await getJob(s.ctx, job.id)).status).toBe("OPEN");
    await expect(reopenJob(s.ctx, job.id)).rejects.toThrow(UserFacingError);
  });

  it("lists by due date, filters late and active jobs, and searches", async () => {
    const s = await wonQuote();
    await createJob(s.ctx, { customerId: s.customer.id, partId: s.part.id, quantity: "1", unitPrice: "1", dueDate: "2020-01-01", customerPo: "OLD-PO" });
    await createJob(s.ctx, { customerId: s.customer.id, partId: s.part2.id, quantity: "1", unitPrice: "1", dueDate: "2099-01-01" });
    const all = await listJobs(s.ctx);
    expect(all.map((j) => j.number)).toEqual([1001, 1002]);
    expect(all.map((j) => j.late)).toEqual([true, false]);
    expect((await listJobs(s.ctx, { status: "LATE" })).map((j) => j.number)).toEqual([1001]);
    expect((await listJobs(s.ctx, { search: "old-po" })).map((j) => j.number)).toEqual([1001]);
    expect((await listJobs(s.ctx, { search: "SH-2" })).map((j) => j.number)).toEqual([1002]);
    expect((await listJobs(s.ctx, { search: "j-1002" })).map((j) => j.number)).toEqual([1002]);
    await cancelJob(s.ctx, all[0].id);
    expect((await listJobs(s.ctx, { status: "ACTIVE" })).map((j) => j.number)).toEqual([1002]);
  });

  it("knows when a job is late", () => {
    const now = new Date("2027-01-10T15:00:00Z");
    const due = (d: string) => new Date(`${d}T00:00:00Z`);
    expect(isLate({ status: "OPEN", dueDate: due("2027-01-09") }, "UTC", now)).toBe(true);
    expect(isLate({ status: "OPEN", dueDate: due("2027-01-10") }, "UTC", now)).toBe(false); // due today is not late yet
    expect(isLate({ status: "COMPLETE", dueDate: due("2027-01-01") }, "UTC", now)).toBe(false);
    expect(isLate({ status: "IN_PROGRESS", dueDate: due("2027-01-01") }, "UTC", now)).toBe(true);
  });

  it("uses the shop's time zone for 'today'", () => {
    // 9 pm on Jan 10 in Chicago is already Jan 11 in UTC
    const evening = new Date("2027-01-11T03:00:00Z");
    const dueJan10 = { status: "OPEN" as const, dueDate: new Date("2027-01-10T00:00:00Z") };
    expect(isLate(dueJan10, "UTC", evening)).toBe(true);
    expect(isLate(dueJan10, "America/Chicago", evening)).toBe(false);
  });
});

describe("job permissions", () => {
  it("Shop Floor can view jobs without prices, but can't create or change them", async () => {
    const s = await wonQuote();
    const [job] = await createJobsFromQuote(s.ctx, s.quote.id, { lines: [{ lineId: s.line.id, quantity: "10", dueDate: "2027-01-15" }] });
    const floor = { ...s.ctx, role: "SHOP_FLOOR" as const };
    const j = await getJob(floor, job.id);
    expect(j.unitPrice).toBeNull();
    expect(j.total).toBeNull();
    expect((await listJobs(floor))[0].unitPrice).toBeNull();
    await expect(createJobsFromQuote(floor, s.quote.id, { lines: [{ lineId: s.line.id, quantity: "1", dueDate: "2027-01-01" }] }))
      .rejects.toThrow(ForbiddenError);
    await expect(updateJobDetails(floor, job.id, { dueDate: "2027-01-01" })).rejects.toThrow(ForbiddenError);
    await expect(cancelJob(floor, job.id)).rejects.toThrow(ForbiddenError);
  });
});

describe("job data isolation", () => {
  it("a company cannot see, change or create jobs from another company's records", async () => {
    const a = await wonQuote("A");
    const b = await wonQuote("B");
    const [jobB] = await createJobsFromQuote(b.ctx, b.quote.id, { lines: [{ lineId: b.line.id, quantity: "10", dueDate: "2027-01-15" }] });
    const jb = await getJob(b.ctx, jobB.id);

    expect(await listJobs(a.ctx)).toHaveLength(0);
    await expect(getJob(a.ctx, jobB.id)).rejects.toThrow(UserFacingError);
    await expect(updateJobDetails(a.ctx, jobB.id, { dueDate: "2027-01-01" })).rejects.toThrow(UserFacingError);
    await expect(cancelJob(a.ctx, jobB.id)).rejects.toThrow(UserFacingError);
    await expect(addJobOperation(a.ctx, jobB.id, { kind: "OUTSIDE", description: "X", setupHours: "", runMinutesPerPiece: "" })).rejects.toThrow(UserFacingError);
    await expect(removeJobOperation(a.ctx, jb.operations[0].id)).rejects.toThrow(UserFacingError);
    await expect(updateJobOperation(a.ctx, jb.operations[0].id, { description: "Mine now" })).rejects.toThrow(UserFacingError);
    await expect(createJobsFromQuote(a.ctx, b.quote.id, { lines: [{ lineId: b.line.id, quantity: "1", dueDate: "2027-01-01" }] })).rejects.toThrow(UserFacingError);
    // A's quote can't pull in B's quote line; A's job can't use B's part or work center
    await expect(createJobsFromQuote(a.ctx, a.quote.id, { lines: [{ lineId: b.line.id, quantity: "1", dueDate: "2027-01-01" }] })).rejects.toThrow(UserFacingError);
    await expect(createJob(a.ctx, { customerId: a.customer.id, partId: b.part.id, quantity: "1", unitPrice: "1", dueDate: "2027-01-01" })).rejects.toThrow(UserFacingError);
    const ja = await createJob(a.ctx, { customerId: a.customer.id, partId: a.part.id, quantity: "1", unitPrice: "1", dueDate: "2027-01-01" });
    await expect(addJobOperation(a.ctx, ja.id, { kind: "WORK_CENTER", workCenterId: b.mill.id, setupHours: "", runMinutesPerPiece: "" })).rejects.toThrow(UserFacingError);

    expect((await getJob(b.ctx, jobB.id))).toMatchObject({ status: "OPEN", quantity: 10 });
  });

  it("the database refuses job rows linked across companies", async () => {
    const a = await wonQuote("A");
    const b = await wonQuote("B");
    const base = { companyId: a.ctx.companyId, number: 9000, quantity: 1, unitPrice: "1", dueDate: new Date() };
    await expect(db.job.create({ data: { ...base, customerId: b.customer.id, partId: a.part.id } })).rejects.toThrow(/foreign key/i);
    await expect(db.job.create({ data: { ...base, customerId: a.customer.id, partId: b.part.id } })).rejects.toThrow(/foreign key/i);
    await expect(db.job.create({ data: { ...base, customerId: a.customer.id, partId: a.part.id, quoteId: b.quote.id } })).rejects.toThrow(/foreign key/i);
    const ja = await db.job.create({ data: { ...base, customerId: a.customer.id, partId: a.part.id } });
    await expect(
      db.jobOperation.create({ data: { companyId: a.ctx.companyId, jobId: ja.id, sequence: 10, kind: "WORK_CENTER", workCenterId: b.mill.id } }),
    ).rejects.toThrow(/foreign key/i);
  });
});
