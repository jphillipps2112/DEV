import { beforeEach, describe, expect, it } from "vitest";
import { createCustomer } from "@/server/services/customers";
import { createPart } from "@/server/services/parts";
import { createWorkCenter } from "@/server/services/work-centers";
import { addBomLine, addPartOperation } from "@/server/services/bom";
import { addJobMaterial, createJob, getJob, removeJobMaterial } from "@/server/services/jobs";
import { getPartStock, receiveStock } from "@/server/services/inventory";
import { createSupplier } from "@/server/services/suppliers";
import {
  addAllocation, addPoLine, getPurchaseOrder, markOrdered, receivePoLine, removeAllocation, updatePoLine, createPurchaseOrder,
} from "@/server/services/purchasing";
import { cancelRequirement, createPoFromRequirements, createRequirement, listRequirements, materialSupply } from "@/server/services/requirements";
import { UserFacingError } from "@/server/services/errors";
import { makeCompany, resetDb } from "./helpers";

beforeEach(resetDb);

/**
 * A shaft job for 10 pcs: 6 in of bar each (60 in), 2 screws each. The job is made before the bar
 * arrives, so both become job requirements automatically; then 140 in of bar comes into stock (avg cost).
 */
async function shop(name = "A") {
  const ctx = { ...(await makeCompany(name)), userName: "Pat" };
  const customer = await createCustomer(ctx, { name: `${name} Customer`, paymentTerms: "NET_30" });
  const saw = await createWorkCenter(ctx, { name: "Saw", hourlyRate: "50" });
  const bar = await createPart(ctx, { type: "PURCHASED", partNumber: "BAR-1", description: "Bar", stockUnit: "in", unitCost: "0.60" });
  const screw = await createPart(ctx, { type: "PURCHASED", partNumber: "SCR-1", description: "Screw", unitCost: "0.10" });
  const shaft = await createPart(ctx, { customerId: customer.id, partNumber: "SHAFT", description: "Shaft" });
  await addPartOperation(ctx, shaft.id, { kind: "WORK_CENTER", workCenterId: saw.id, setupHours: "0", runMinutesPerPiece: "1" });
  await addBomLine(ctx, shaft.id, { componentPartId: bar.id, quantityPer: "6" });
  await addBomLine(ctx, shaft.id, { componentPartId: screw.id, quantityPer: "2" });
  const job = await createJob(ctx, { customerId: customer.id, partId: shaft.id, quantity: "10", unitPrice: "50", dueDate: "2027-03-01" });
  await receiveStock(ctx, bar.id, { quantity: "40", unitCost: "0.50", lotNumber: "HEAT A" });
  await receiveStock(ctx, bar.id, { quantity: "100", unitCost: "0.80", lotNumber: "HEAT B" });
  const supplier = await createSupplier(ctx, { name: "Steel Co" });
  return { ctx, customer, shaft, bar, screw, job, supplier };
}

type C = Awaited<ReturnType<typeof shop>>["ctx"];
/** The open requirement made automatically for a material (by part number or description, and job). */
async function autoReq(ctx: C, start: string, job = "J-1001") {
  const r = (await listRequirements(ctx, { show: "OPEN" })).find((x) => x.description.startsWith(start) && x.job.label === job);
  if (!r) throw new Error(`no requirement for ${start} on ${job}`);
  return r;
}

describe("job requirements and PO lines split between jobs and stock", () => {
  it("buy for a job → PO from requirements → extra for stock; receiving puts the job's part on the job, the rest in stock", async () => {
    const { ctx, bar, job, supplier } = await shop();
    const barLine = (await getJob(ctx, job.id)).materials[0];
    // Made with the job: no bar in stock then, so all 60 in is to buy, needed by the job's due date.
    const req = await autoReq(ctx, "BAR-1");
    expect([req.quantity, req.note]).toEqual(["60", "Not in stock when the job was made"]);
    expect(req.neededBy?.toISOString().slice(0, 10)).toBe("2027-03-01");
    await expect(createRequirement(ctx, barLine.id)).rejects.toThrow("Nothing left to buy");

    let list = await listRequirements(ctx);
    expect(list.map((r) => [r.job.label, r.description.slice(0, 5), r.toBuy, r.unit])).toEqual([
      ["J-1001", "BAR-1", "60", "in"],
      ["J-1001", "SCR-1", "20", "ea"],
    ]);

    const poId = await createPoFromRequirements(ctx, { supplierId: supplier.id, requirementIds: [req.id] });
    let po = await getPurchaseOrder(ctx, poId);
    expect(po.lines.map((l) => [l.quantity, l.unit, l.unitPrice, l.forStock])).toEqual([["60", "in", "0.6", "0"]]);
    expect(po.lines[0].forJobs.map((j) => [j.label, j.quantity])).toEqual([["J-1001", "60"]]);
    expect((await listRequirements(ctx)).map((r) => r.description.slice(0, 5))).toEqual(["SCR-1"]); // the bar is on order
    list = await listRequirements(ctx, { show: "OPEN" });
    expect(list.map((r) => [r.ordered, r.toBuy, r.pos.map((p) => p.label)])).toEqual([["60", "0", ["PO-1001"]], ["0", "20", []]]);
    expect((await materialSupply(ctx, job.id)).get(barLine.id)).toEqual({ toBuy: "0", onOrder: "60", pos: [{ id: poId, label: "PO-1001" }] });

    // Buy 40 more on the same line for stock; can't cut the line below what the job needs.
    await expect(updatePoLine(ctx, po.lines[0].id, { quantity: "50", unitPrice: "0.70" })).rejects.toThrow("is for jobs");
    await updatePoLine(ctx, po.lines[0].id, { quantity: "100", unitPrice: "0.70" });
    po = await getPurchaseOrder(ctx, poId);
    expect(po.lines[0].forStock).toBe("40");

    await markOrdered(ctx, poId);
    await receivePoLine(ctx, po.lines[0].id, { quantity: "100", lotNumber: "HEAT C", location: "Rack 2" });
    const j = await getJob(ctx, job.id);
    expect(j.materials[0].issued).toBe("60");
    expect(j.actualMaterial).toBe("42.00"); // 60 × 0.70, the price paid
    const s = await getPartStock(ctx, bar.id);
    expect(s.onHand).toBe("180"); // 140 + the 40 for stock
    expect(s.value).toBe("128.00"); // 100.00 already there + 40 × 0.70
    expect(s.lots.find((l) => l.lotNumber === "HEAT C")).toMatchObject({ quantityRemaining: "40", location: "Rack 2" });
    expect((await getPurchaseOrder(ctx, poId)).lines[0].forJobs[0].received).toBe("60");
    expect((await materialSupply(ctx, job.id)).get(barLine.id)).toMatchObject({ toBuy: "0", onOrder: "0" });
  });

  it("rounds up to whole buy units and the minimum order; partial receipts fill the oldest job first", async () => {
    const { ctx, customer, shaft, supplier } = await shop();
    const rod = await createPart(ctx, {
      type: "PURCHASED", partNumber: "ROD", description: "Rod", stockUnit: "ft", buyUnit: "bar", buyToStockFactor: "12", minOrderQty: "3", unitCost: "24",
    });
    const jobs = [];
    for (const due of ["2027-01-01", "2027-02-01"]) {
      const j = await createJob(ctx, { customerId: customer.id, partId: shaft.id, quantity: "10", unitPrice: "50", dueDate: due });
      await addJobMaterial(ctx, j.id, { partId: rod.id, quantityPer: "2.5" }); // none in stock: a requirement for 25 ft
      jobs.push({ job: j, req: await autoReq(ctx, "ROD", `J-${j.number}`) });
    }
    const poId = await createPoFromRequirements(ctx, { supplierId: supplier.id, requirementIds: jobs.map((x) => x.req.id) });
    let po = await getPurchaseOrder(ctx, poId);
    // 50 ft needed = 4.17 bars → 5 bars; 10 ft extra for stock
    expect(po.lines.map((l) => [l.quantity, l.unit, l.unitPrice, l.forStock])).toEqual([["5", "bar", "24", "0.8333"]]);
    expect(po.lines[0].forJobs.map((j) => [j.label, j.quantity])).toEqual([["J-1002", "2.0833"], ["J-1003", "2.0833"]]);

    await markOrdered(ctx, poId);
    await receivePoLine(ctx, po.lines[0].id, { quantity: "3" }); // 36 ft: 25 to J-1002, 11 to J-1003
    let issued = await Promise.all(jobs.map(async (x) => (await getJob(ctx, x.job.id)).materials.find((m) => m.partId === rod.id)!.issued));
    expect(issued).toEqual(["25", "11"]);
    expect((await getPartStock(ctx, rod.id)).onHand).toBe("0");
    await receivePoLine(ctx, po.lines[0].id, { quantity: "2" }); // 24 ft: 14 to J-1003, 10 to stock
    issued = await Promise.all(jobs.map(async (x) => (await getJob(ctx, x.job.id)).materials.find((m) => m.partId === rod.id)!.issued));
    expect(issued).toEqual(["25", "25"]);
    expect((await getPartStock(ctx, rod.id)).onHand).toBe("10");
    po = await getPurchaseOrder(ctx, poId);
    expect(po.status).toBe("RECEIVED");
  });

  it("a hand-added line can be part job, part stock; jobs can be added to and taken off an open line", async () => {
    const { ctx, customer, shaft, bar, job, supplier } = await shop();
    const po = await createPurchaseOrder(ctx, { supplierId: supplier.id });
    await expect(addPoLine(ctx, po.id, { partId: bar.id, quantity: "100", jobId: job.id, jobQuantity: "120" })).rejects.toThrow();
    const line = await addPoLine(ctx, po.id, { partId: bar.id, quantity: "100", jobId: job.id, jobQuantity: "30" });
    const job2 = await createJob(ctx, { customerId: customer.id, partId: shaft.id, quantity: "5", unitPrice: "50", dueDate: "2027-03-01" });
    await expect(addAllocation(ctx, line.id, { jobId: job2.id, quantity: "71" })).rejects.toThrow("Only 70 in of this line is still free");
    await addAllocation(ctx, line.id, { jobId: job2.id, quantity: "30" });
    let view = (await getPurchaseOrder(ctx, po.id)).lines[0];
    expect([view.forJobs.map((j) => [j.label, j.quantity]), view.forStock]).toEqual([[["J-1001", "30"], ["J-1002", "30"]], "40"]);
    await removeAllocation(ctx, view.forJobs[1].id);
    view = (await getPurchaseOrder(ctx, po.id)).lines[0];
    expect(view.forStock).toBe("70");

    await markOrdered(ctx, po.id);
    await receivePoLine(ctx, line.id, { quantity: "50", unitPrice: "0.60" });
    view = (await getPurchaseOrder(ctx, po.id)).lines[0];
    await expect(removeAllocation(ctx, view.forJobs[0].id)).rejects.toThrow("already been received");
    // Only what is still to arrive can go to a job now: 50 to come.
    await expect(addAllocation(ctx, line.id, { jobId: job2.id, quantity: "51" })).rejects.toThrow("Only 50 in");
  });

  it("typed-in material: requirement → PO line → charged to the job at the price paid", async () => {
    const { ctx, job, supplier } = await shop();
    await addJobMaterial(ctx, job.id, { description: "Fixture plate", quantityPer: "0.1", unit: "ea", unitCost: "30" });
    const req = await autoReq(ctx, "Fixture plate"); // typed-in material is always bought
    expect(req.note).toBe("Typed-in material to buy");
    const poId = await createPoFromRequirements(ctx, { supplierId: supplier.id, requirementIds: [req.id] });
    const po = await getPurchaseOrder(ctx, poId);
    expect(po.lines.map((l) => [l.description, l.quantity, l.unit, l.unitPrice])).toEqual([["Fixture plate", "1", "ea", "30"]]);
    await markOrdered(ctx, poId);
    await receivePoLine(ctx, po.lines[0].id, { quantity: "1", unitPrice: "32" });
    expect((await getJob(ctx, job.id)).actualMaterial).toBe("32.00");
  });

  it("SEARCH JOB REQUIREMENTS onto a draft that already buys the part: the jobs join that line, which grows only as needed", async () => {
    const { ctx, customer, shaft, supplier } = await shop();
    const rod = await createPart(ctx, {
      type: "PURCHASED", partNumber: "ROD", description: "Rod", stockUnit: "ft", buyUnit: "bar", buyToStockFactor: "12", unitCost: "24",
    });
    const po = await createPurchaseOrder(ctx, { supplierId: supplier.id });
    await addPoLine(ctx, po.id, { partId: rod.id, quantity: "4" }); // 4 bars (48 ft) for stock, from PART SEARCH
    const reqs = [];
    for (const due of ["2027-01-01", "2027-02-01"]) {
      const j = await createJob(ctx, { customerId: customer.id, partId: shaft.id, quantity: "10", unitPrice: "50", dueDate: due });
      await addJobMaterial(ctx, j.id, { partId: rod.id, quantityPer: "2.5" }); // 25 ft each
      reqs.push(await autoReq(ctx, "ROD", `J-${j.number}`));
    }
    await createPoFromRequirements(ctx, { supplierId: supplier.id, poId: po.id, requirementIds: [reqs[0].id] });
    let view = await getPurchaseOrder(ctx, po.id);
    // 25 ft fits in the 48 ft already on the line: still 4 bars, one line.
    expect(view.lines.map((l) => [l.quantity, l.forStock])).toEqual([["4", "1.9167"]]);
    await createPoFromRequirements(ctx, { supplierId: supplier.id, poId: po.id, requirementIds: [reqs[1].id] });
    view = await getPurchaseOrder(ctx, po.id);
    // 50 ft for the jobs → 5 bars; 10 ft extra for stock.
    expect(view.lines.map((l) => [l.quantity, l.forStock])).toEqual([["5", "0.8333"]]);
    expect(view.lines[0].forJobs.map((j) => [j.label, j.quantity])).toEqual([["J-1002", "2.0833"], ["J-1003", "2.0833"]]);
    expect((await listRequirements(ctx)).map((r) => r.description.slice(0, 3))).not.toContain("ROD");
  });

  it("adding to an existing draft; removing a requirement or the material withdraws it", async () => {
    const { ctx, job, supplier } = await shop();
    const [barLine, screwLine] = (await getJob(ctx, job.id)).materials;
    const r1 = await createRequirement(ctx, barLine.id, { quantity: "10" });
    const poId = await createPoFromRequirements(ctx, { supplierId: supplier.id, requirementIds: [r1.id] });
    const r2 = await autoReq(ctx, "SCR-1");
    expect(r2.quantity).toBe("20");
    expect(await createPoFromRequirements(ctx, { supplierId: supplier.id, poId, requirementIds: [r2.id] })).toBe(poId);
    expect((await getPurchaseOrder(ctx, poId)).lines.length).toBe(2);
    const other = await createSupplier(ctx, { name: "Other" });
    const r3 = await createRequirement(ctx, barLine.id, { quantity: "5" });
    await expect(createPoFromRequirements(ctx, { supplierId: other.id, poId, requirementIds: [r3.id] })).rejects.toThrow("not found");
    await cancelRequirement(ctx, r3.id);
    expect((await listRequirements(ctx, { show: "OPEN" })).map((r) => r.id)).not.toContain(r3.id);
    // A material with nothing issued can be removed; its open requirements go with it, the PO keeps buying for the job.
    await removeJobMaterial(ctx, screwLine.id);
    const open = (await listRequirements(ctx, { show: "OPEN" })).map((r) => r.id);
    expect(open).toContain(r1.id);
    expect(open).not.toContain(r2.id);
    expect((await getPurchaseOrder(ctx, poId)).lines[1].forJobs[0].label).toBe("J-1001");
  });

  it("another company can't see, request, buy or allocate against a company's jobs and lines", async () => {
    const a = await shop("A");
    const b = await shop("B");
    const aBar = (await getJob(a.ctx, a.job.id)).materials[0];
    const req = await createRequirement(a.ctx, aBar.id, { quantity: "5" });
    expect((await listRequirements(b.ctx)).every((r) => r.job.label === "J-1001" && r.id !== req.id)).toBe(true);
    expect((await listRequirements(b.ctx, { show: "OPEN" })).map((r) => r.id)).not.toContain(req.id);
    await expect(createRequirement(b.ctx, aBar.id)).rejects.toThrow(UserFacingError);
    await expect(cancelRequirement(b.ctx, req.id)).rejects.toThrow(UserFacingError);
    await expect(createPoFromRequirements(b.ctx, { supplierId: b.supplier.id, requirementIds: [req.id] })).rejects.toThrow(UserFacingError);
    const bPo = await createPurchaseOrder(b.ctx, { supplierId: b.supplier.id });
    await expect(addPoLine(b.ctx, bPo.id, { partId: b.bar.id, quantity: "10", jobId: a.job.id })).rejects.toThrow("Job not found");
    const bLine = await addPoLine(b.ctx, bPo.id, { partId: b.bar.id, quantity: "10" });
    await expect(addAllocation(b.ctx, bLine.id, { jobId: a.job.id, quantity: "1" })).rejects.toThrow("Job not found");
    const aPo = await createPurchaseOrder(a.ctx, { supplierId: a.supplier.id });
    const aLine = await addPoLine(a.ctx, aPo.id, { partId: a.bar.id, quantity: "10", jobId: a.job.id });
    await expect(addAllocation(b.ctx, aLine.id, { jobId: b.job.id, quantity: "1" })).rejects.toThrow("Line not found");
    const alloc = (await getPurchaseOrder(a.ctx, aPo.id)).lines[0].forJobs[0];
    await expect(removeAllocation(b.ctx, alloc.id)).rejects.toThrow("Not found");
    expect((await materialSupply(b.ctx, a.job.id)).size).toBe(0);
  });
});
