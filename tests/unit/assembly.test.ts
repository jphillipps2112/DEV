import { beforeEach, describe, expect, it } from "vitest";
import { createCustomer } from "@/server/services/customers";
import { createPart, partLabel } from "@/server/services/parts";
import { createWorkCenter } from "@/server/services/work-centers";
import { addBomLine, addPartOperation } from "@/server/services/bom";
import { addLine, addQuantity, createQuote, setQuoteStatus } from "@/server/services/quotes";
import {
  addJobMaterial, addJobOperation, cancelJob, createJob, getJob, jobNumberLabel, listJobs,
  removeJobMaterial, reopenJob, updateJobMaterial,
} from "@/server/services/jobs";
import { createShipment, shippingCandidates } from "@/server/services/shipping";
import { completeStep } from "@/server/services/shop-floor";
import { saveJobAsPart } from "@/server/services/save-as-part";
import { getPartStructure } from "@/server/services/bom";
import { plannedCost, toCents } from "@/server/services/job-cost";
import { subJobQuantity } from "@/server/services/job-plan";
import { Prisma } from "@/generated/prisma/client";
import { ForbiddenError } from "@/server/auth/permissions";
import { UserFacingError } from "@/server/services/errors";
import { createJobsFromQuote } from "@/server/services/sales-orders";
import { makeCompany, resetDb } from "./helpers";

beforeEach(resetDb);

/**
 * The owner's example: PART A (assembly) = 1 × PART B + 2 × PART C.
 *   PART B is made from 6 in of bar ($86.40 per 144 in bar = $0.60/in) on the lathe.
 *   PART C is made from 0.25 sheet ($120/sheet) on the laser, then painted outside.
 *   PART A is assembled at the bench.
 */
async function ownerExample(name = "A") {
  const ctx = await makeCompany(name);
  const customer = await createCustomer(ctx, { name: `${name} Customer`, paymentTerms: "NET_30" });
  const lathe = await createWorkCenter(ctx, { name: "Lathe", hourlyRate: "80" });
  const laser = await createWorkCenter(ctx, { name: "Laser", hourlyRate: "120" });
  const bench = await createWorkCenter(ctx, { name: "Bench", hourlyRate: "60" });
  const bar = await createPart(ctx, { type: "PURCHASED", partNumber: "BAR-1", description: "1 in bar", stockUnit: "in", buyUnit: "bar", buyToStockFactor: "144", unitCost: "86.40" });
  const sheet = await createPart(ctx, { type: "PURCHASED", partNumber: "SH-10", description: "10 ga sheet", stockUnit: "sheet", unitCost: "120" });
  const B = await createPart(ctx, { partNumber: "PART-B", description: "Shaft" });
  const C = await createPart(ctx, { partNumber: "PART-C", description: "Bracket" });
  const A = await createPart(ctx, { customerId: customer.id, partNumber: "PART-A", description: "Assembly" });
  await addBomLine(ctx, B.id, { componentPartId: bar.id, quantityPer: "6" });
  await addBomLine(ctx, C.id, { componentPartId: sheet.id, quantityPer: "0.25" });
  await addBomLine(ctx, A.id, { componentPartId: B.id, quantityPer: "1" });
  await addBomLine(ctx, A.id, { componentPartId: C.id, quantityPer: "2" });
  await addPartOperation(ctx, B.id, { kind: "WORK_CENTER", workCenterId: lathe.id, setupHours: "1", runMinutesPerPiece: "6", description: "Turn" });
  await addPartOperation(ctx, C.id, { kind: "WORK_CENTER", workCenterId: laser.id, setupHours: "0.25", runMinutesPerPiece: "2", description: "Cut" });
  await addPartOperation(ctx, C.id, { kind: "OUTSIDE", description: "Paint", vendor: "PaintCo", costPerPiece: "1.50", lotCharge: "25", setupHours: "", runMinutesPerPiece: "" });
  await addPartOperation(ctx, A.id, { kind: "WORK_CENTER", workCenterId: bench.id, setupHours: "0.5", runMinutesPerPiece: "3", description: "Assemble" });
  return { ctx, customer, A, B, C, bar, sheet, lathe, laser, bench };
}

const newJob = (customerId: string, partId: string, assemblyMode?: "ONE_JOB" | "SUB_JOBS", quantity = "10") => ({
  customerId, partId, quantity, unitPrice: "150", dueDate: "2027-03-01", ...(assemblyMode ? { assemblyMode } : {}),
});

describe("planned job cost (hand-checked)", () => {
  it("adds labor, outside and bought-in material; made-in-house and unknown costs are handled", () => {
    const c = plannedCost(
      10,
      [
        // (1 h + 6 min × 10 ÷ 60) × $80 = 2 h × 80 = $160
        { kind: "WORK_CENTER", setupHours: "1", runMinutesPerPiece: "6", hourlyRate: "80", outsideCostPerPiece: "0", outsideLotCharge: "0" },
        // $1.50 × 10 + $25 = $40
        { kind: "OUTSIDE", setupHours: "0", runMinutesPerPiece: "0", hourlyRate: null, outsideCostPerPiece: "1.50", outsideLotCharge: "25" },
        // no rate: counted as missing
        { kind: "WORK_CENTER", setupHours: "1", runMinutesPerPiece: "1", hourlyRate: null, outsideCostPerPiece: "0", outsideLotCharge: "0" },
      ],
      [
        { quantityPer: "6", unitCost: "0.6" }, // 6 × 10 × 0.60 = $36
        { quantityPer: "1", unitCost: null, madeInHouse: true }, // skipped
        { quantityPer: "2", unitCost: null }, // missing
      ],
    );
    expect([toCents(c.labor), toCents(c.outside), toCents(c.material), toCents(c.total), c.missing]).toEqual(["160.00", "40.00", "36.00", "236.00", 2]);
  });

  it("keeps exact decimals and rounds half up only for display", () => {
    // 1 min × 1 ÷ 60 × $95 = 1.58333… → $1.58; 0.005 → $0.01
    const c = plannedCost(1, [{ kind: "WORK_CENTER", setupHours: "0", runMinutesPerPiece: "1", hourlyRate: "95", outsideCostPerPiece: "0", outsideLotCharge: "0" }], []);
    expect(toCents(c.total)).toBe("1.58");
    expect(toCents(new Prisma.Decimal("0.005"))).toBe("0.01");
  });

  it("sub-job quantities round up", () => {
    expect(subJobQuantity(new Prisma.Decimal("2"), 10)).toBe(20);
    expect(subJobQuantity(new Prisma.Decimal("0.5"), 3)).toBe(2);
  });
});

describe("assembly jobs: one job for everything", () => {
  it("puts every step and every bought-in material on one job", async () => {
    const { ctx, customer, A, B, C } = await ownerExample();
    const job = await createJob(ctx, newJob(customer.id, A.id, "ONE_JOB"));
    const j = await getJob(ctx, job.id);
    expect(j.label).toBe("J-1001");
    expect(j.subJobs).toEqual([]);
    // Components first, then the assembly's own steps
    expect(j.operations.map((o) => [o.sequence, o.workCenter?.name ?? o.description, o.forPart, o.runMinutesPerPiece])).toEqual([
      [10, "Lathe", partLabel(B), "6"],
      [20, "Laser", `${partLabel(C)} ×2 per piece`, "4"], // 2 brackets per assembly: 2 min × 2
      [30, "Paint", `${partLabel(C)} ×2 per piece`, "0"],
      [40, "Bench", null, "3"],
    ]);
    expect(j.materials.map((m) => [m.description.split(" — ")[0], m.quantityPer, m.required, m.unit, m.forPart])).toEqual([
      ["BAR-1", "6", "60", "in", partLabel(B)],
      ["SH-10", "0.5", "5", "sheet", partLabel(C)],
    ]);
    // Labor: lathe (1 + 6×10/60) × 80 = 160; laser (0.25 + 4×10/60) × 120 = 110; bench (0.5 + 3×10/60) × 60 = 60
    // Outside: paint 3.00 × 10 + 25 = 55. Material: bar 60 in × 0.60 = 36; sheet 5 × 120 = 600.
    expect(j.plannedCost).toEqual({ labor: "330.00", outside: "55.00", material: "636.00", total: "1021.00", perPiece: "102.10", missing: 0 });
    expect(j.plannedRollUp).toBeNull();
  });

  it("is the default when no choice is given", async () => {
    const { ctx, customer, A } = await ownerExample();
    const job = await createJob(ctx, newJob(customer.id, A.id));
    expect((await getJob(ctx, job.id)).subJobs).toHaveLength(0);
  });
});

describe("assembly jobs: main job + sub-jobs", () => {
  it("makes J-1001 for the assembly and J-1001-01, J-1001-02 for the made parts, each with its own cost", async () => {
    const { ctx, customer, A, B, C } = await ownerExample();
    const job = await createJob(ctx, newJob(customer.id, A.id, "SUB_JOBS"));
    const main = await getJob(ctx, job.id);
    expect(main.label).toBe("J-1001");
    expect(main.operations.map((o) => o.workCenter?.name)).toEqual(["Bench"]);
    expect(main.materials.map((m) => [m.description.split(" — ")[0], m.quantityPer, m.madeInHouse, m.notes])).toEqual([
      ["PART-B", "1", true, "Made on J-1001-01"],
      ["PART-C", "2", true, "Made on J-1001-02"],
    ]);
    expect(main.subJobs.map((s) => [s.label, s.part.partNumber, s.quantity, s.plannedTotal])).toEqual([
      ["J-1001-01", "PART-B", 10, "196.00"], // lathe 160 + bar 36
      ["J-1001-02", "PART-C", 20, "765.00"], // laser (0.25 + 2×20/60) × 120 = 110; paint 1.50 × 20 + 25 = 55; sheet 5 × 120 = 600
    ]);
    expect(main.plannedCost?.total).toBe("60.00"); // bench only; B and C are costed on their sub-jobs
    expect(main.plannedRollUp).toBe("1021.00"); // same total as one job, split per part

    const sub = await getJob(ctx, main.subJobs[1].id);
    expect(sub.parentJob).toEqual({ id: job.id, label: "J-1001" });
    expect(sub.part.id).toBe(C.id);
    expect(sub.unitPrice).toBe("0.00");
    expect(sub.operations.map((o) => o.forPart)).toEqual([null, null]);
    expect((await getJob(ctx, main.subJobs[0].id)).part.id).toBe(B.id);

    // The next job number skips past the sub-jobs
    const next = await createJob(ctx, newJob(customer.id, A.id, "ONE_JOB"));
    expect((await getJob(ctx, next.id)).label).toBe("J-1002");
  });

  it("works from a won quote, per line, keeping the quoted steps on the main job", async () => {
    const { ctx, customer, A } = await ownerExample();
    const quote = await createQuote(ctx, customer.id);
    const line = await addLine(ctx, quote.id, A.id);
    await addQuantity(ctx, line.id, { quantity: "10" });
    await setQuoteStatus(ctx, quote.id, "SENT");
    await setQuoteStatus(ctx, quote.id, "WON");
    const [job] = await createJobsFromQuote(ctx, quote.id, {
      lines: [{ lineId: line.id, quantity: "10", dueDate: "2027-03-01", assemblyMode: "SUB_JOBS" }],
    });
    const j = await getJob(ctx, job.id);
    expect(j.operations.map((o) => o.workCenter?.name)).toEqual(["Bench"]);
    expect(j.subJobs.map((s) => s.label)).toEqual(["J-1001-01", "J-1001-02"]);
    expect((await getJob(ctx, j.subJobs[0].id)).quote?.id).toBe(quote.id);
  });

  it("lists sub-jobs as jobs, hides finished sub-jobs from Active, and never ships them", async () => {
    const { ctx, customer, A } = await ownerExample();
    const job = await createJob(ctx, newJob(customer.id, A.id, "SUB_JOBS"));
    const main = await getJob(ctx, job.id);
    expect((await listJobs(ctx, { status: "ACTIVE" })).map((x) => x.label)).toEqual(["J-1001", "J-1001-01", "J-1001-02"]);

    // Finish sub-job 01: it drops off Active (the main job still needs it, but it's done)
    const sub1 = await getJob(ctx, main.subJobs[0].id);
    for (const op of sub1.operations) await completeStep(ctx, op.id, "10");
    expect((await getJob(ctx, sub1.id)).status).toBe("COMPLETE");
    expect((await listJobs(ctx, { status: "ACTIVE" })).map((x) => x.label)).toEqual(["J-1001", "J-1001-02"]);

    const candidates = await shippingCandidates(ctx, customer.id);
    expect(candidates.jobs.map((x) => x.id)).toEqual([job.id]);
    await expect(
      createShipment(ctx, { customerId: customer.id, shipDate: "2027-03-01", shipToName: "Dock", lines: [{ jobId: sub1.id, quantity: "10" }] }),
    ).rejects.toThrow("Sub-jobs aren't shipped");
  });

  it("cancelling the main job cancels its unfinished sub-jobs; reopening brings them back", async () => {
    const { ctx, customer, A } = await ownerExample();
    const job = await createJob(ctx, newJob(customer.id, A.id, "SUB_JOBS"));
    const main = await getJob(ctx, job.id);
    const sub1 = await getJob(ctx, main.subJobs[0].id);
    for (const op of sub1.operations) await completeStep(ctx, op.id, "10");

    await cancelJob(ctx, job.id);
    const after = await getJob(ctx, job.id);
    expect(after.status).toBe("CANCELLED");
    expect(after.subJobs.map((s) => s.status)).toEqual(["COMPLETE", "CANCELLED"]); // finished work stays finished

    await expect(reopenJob(ctx, after.subJobs[1].id)).rejects.toThrow("Reopen the main job first.");
    await reopenJob(ctx, job.id);
    expect((await getJob(ctx, job.id)).subJobs.map((s) => s.status)).toEqual(["COMPLETE", "OPEN"]);
  });
});

describe("job materials", () => {
  it("adds a part (unit and cost filled in) or a typed material, changes and removes it", async () => {
    const { ctx, customer, bar } = await ownerExample();
    const job = await createJob(ctx, { customerId: customer.id, freeformDescription: "Pin", quantity: "4", unitPrice: "20", dueDate: "2027-03-01" });
    await addJobMaterial(ctx, job.id, { partId: bar.id, quantityPer: "2.5" });
    await addJobMaterial(ctx, job.id, { description: "Loctite 242", quantityPer: "0.01", unit: "bottle", unitCost: "18" });
    let j = await getJob(ctx, job.id);
    expect(j.materials.map((m) => [m.description, m.quantityPer, m.required, m.unit, m.unitCost])).toEqual([
      [`${partLabel(bar)} — 1 in bar`, "2.5", "10", "in", "0.6"],
      ["Loctite 242", "0.01", "0.04", "bottle", "18"],
    ]);
    // 10 in × 0.60 = 6.00; 0.04 × 18 = 0.72
    expect(j.plannedCost?.material).toBe("6.72");

    await updateJobMaterial(ctx, j.materials[1].id, { quantityPer: "0.02", unitCost: "" });
    j = await getJob(ctx, job.id);
    expect([j.materials[1].quantityPer, j.materials[1].unitCost, j.plannedCost?.missing]).toEqual(["0.02", null, 1]);

    await removeJobMaterial(ctx, j.materials[0].id);
    expect((await getJob(ctx, job.id)).materials).toHaveLength(1);

    await expect(addJobMaterial(ctx, job.id, { quantityPer: "1" })).rejects.toThrow();
    await expect(addJobMaterial(ctx, job.id, { description: "x", quantityPer: "0" })).rejects.toThrow();
  });

  it("only Admin and Office change materials, and only on open jobs", async () => {
    const { ctx, customer, A } = await ownerExample();
    const job = await createJob(ctx, newJob(customer.id, A.id, "ONE_JOB"));
    const m = (await getJob(ctx, job.id)).materials[0];
    const floor = { ...ctx, role: "SHOP_FLOOR" as const };
    await expect(addJobMaterial(floor, job.id, { description: "x", quantityPer: "1" })).rejects.toThrow(ForbiddenError);
    await expect(removeJobMaterial(floor, m.id)).rejects.toThrow(ForbiddenError);
    // Shop Floor sees the materials list but no costs
    const seen = await getJob(floor, job.id);
    expect(seen.materials[0].unitCost).toBeNull();
    expect(seen.plannedCost).toBeNull();

    await cancelJob(ctx, job.id);
    await expect(removeJobMaterial(ctx, m.id)).rejects.toThrow(UserFacingError);
  });

  it("added steps remember the work center's rate, and outside steps can carry a cost", async () => {
    const { ctx, customer, lathe } = await ownerExample();
    const job = await createJob(ctx, { customerId: customer.id, freeformDescription: "Pin", quantity: "10", unitPrice: "20", dueDate: "2027-03-01" });
    await addJobOperation(ctx, job.id, { kind: "WORK_CENTER", workCenterId: lathe.id, setupHours: "1", runMinutesPerPiece: "6" });
    await addJobOperation(ctx, job.id, { kind: "OUTSIDE", description: "Plate", setupHours: "", runMinutesPerPiece: "", outsideCostPerPiece: "0.50", outsideLotCharge: "20" });
    const j = await getJob(ctx, job.id);
    expect(j.operations.map((o) => o.hourlyRate)).toEqual(["80.00", null]);
    expect(j.plannedCost).toMatchObject({ labor: "160.00", outside: "25.00", total: "185.00" });
  });

  it("saving a quick job as a part turns its part materials into the bill of materials", async () => {
    const { ctx, customer, bar, lathe } = await ownerExample();
    const job = await createJob(ctx, { customerId: customer.id, freeformDescription: "Pin", quantity: "4", unitPrice: "20", dueDate: "2027-03-01" });
    await addJobOperation(ctx, job.id, { kind: "WORK_CENTER", workCenterId: lathe.id, setupHours: "1", runMinutesPerPiece: "6" });
    await addJobMaterial(ctx, job.id, { partId: bar.id, quantityPer: "2.5" });
    await addJobMaterial(ctx, job.id, { description: "Loctite", quantityPer: "0.01", unit: "bottle" });
    const part = await saveJobAsPart(ctx, job.id, { partNumber: "PIN-1", description: "Pin" });
    const s = await getPartStructure(ctx, part.id);
    expect(s.operations).toHaveLength(1);
    expect(s.bomLines.map((b) => [b.component.partNumber, b.quantityPer.toString()])).toEqual([["BAR-1", "2.5"]]);
  });
});

describe("assembly jobs: company isolation", () => {
  it("another company can't see sub-jobs or touch job materials", async () => {
    const a = await ownerExample("A");
    const b = await ownerExample("B");
    const job = await createJob(a.ctx, newJob(a.customer.id, a.A.id, "SUB_JOBS"));
    const main = await getJob(a.ctx, job.id);
    await expect(getJob(b.ctx, main.subJobs[0].id)).rejects.toThrow(UserFacingError);
    expect((await listJobs(b.ctx)).length).toBe(0);
    const m = main.materials[0];
    await expect(removeJobMaterial(b.ctx, m.id)).rejects.toThrow(UserFacingError);
    await expect(updateJobMaterial(b.ctx, m.id, { quantityPer: "5" })).rejects.toThrow(UserFacingError);
    await expect(addJobMaterial(b.ctx, job.id, { description: "x", quantityPer: "1" })).rejects.toThrow(UserFacingError);
    // B's part can't be added to A's job
    await expect(addJobMaterial(a.ctx, job.id, { partId: b.bar.id, quantityPer: "1" })).rejects.toThrow("Part not found.");
    expect((await getJob(a.ctx, job.id)).materials).toHaveLength(2);
    // Each company numbers its own jobs
    const bJob = await createJob(b.ctx, newJob(b.customer.id, b.A.id, "SUB_JOBS"));
    expect((await getJob(b.ctx, bJob.id)).subJobs.map((s) => s.label)).toEqual(["J-1001-01", "J-1001-02"]);
    expect(jobNumberLabel(1001, 2)).toBe("J-1001-02");
  });
});
