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

/** A shaft job for 10 pcs: 6 in of bar each (60 in), 2 screws each. 140 in of bar in stock (avg cost). */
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
  await receiveStock(ctx, bar.id, { quantity: "40", unitCost: "0.50", lotNumber: "HEAT A" });
  await receiveStock(ctx, bar.id, { quantity: "100", unitCost: "0.80", lotNumber: "HEAT B" });
  const job = await createJob(ctx, { customerId: customer.id, partId: shaft.id, quantity: "10", unitPrice: "50", dueDate: "2027-03-01" });
  const supplier = await createSupplier(ctx, { name: "Steel Co" });
  return { ctx, customer, shaft, bar, screw, job, supplier };
}

describe("job requirements and PO lines split between jobs and stock", () => {
  it("buy for a job → PO from requirements → extra for stock; receiving puts the job's part on the job, the rest in stock", async () => {
    const { ctx, bar, job, supplier } = await shop();
    const barLine = (await getJob(ctx, job.id)).materials[0];
    const req = await createRequirement(ctx, barLine.id); // blank = what's still needed
    expect(req.quantity.toString()).toBe("60");
    expect(req.neededBy?.toISOString().slice(0, 10)).toBe("2027-03-01");
    await expect(createRequirement(ctx, barLine.id)).rejects.toThrow("Nothing left to buy");

    let list = await listRequirements(ctx);
    expect(list.map((r) => [r.job.label, r.toBuy, r.unit])).toEqual([["J-1001", "60", "in"]]);

    const poId = await createPoFromRequirements(ctx, { supplierId: supplier.id, requirementIds: [req.id] });
    let po = await getPurchaseOrder(ctx, poId);
    expect(po.lines.map((l) => [l.quantity, l.unit, l.unitPrice, l.forStock])).toEqual([["60", "in", "0.6", "0"]]);
    expect(po.lines[0].forJobs.map((j) => [j.label, j.quantity])).toEqual([["J-1001", "60"]]);
    expect(await listRequirements(ctx)).toEqual([]); // nothing left to buy
    list = await listRequirements(ctx, { show: "OPEN" });
    expect(list.map((r) => [r.ordered, r.toBuy, r.pos.map((p) => p.label)])).toEqual([["60", "0", ["PO-1001"]]]);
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
      await addJobMaterial(ctx, j.id, { partId: rod.id, quantityPer: "2.5" });
      const m = (await getJob(ctx, j.id)).materials.find((x) => x.partId === rod.id)!;
      jobs.push({ job: j, req: await createRequirement(ctx, m.id) });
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
    const m = (await getJob(ctx, job.id)).materials.find((x) => x.description === "Fixture plate")!;
    const req = await createRequirement(ctx, m.id);
    const poId = await createPoFromRequirements(ctx, { supplierId: supplier.id, requirementIds: [req.id] });
    const po = await getPurchaseOrder(ctx, poId);
    expect(po.lines.map((l) => [l.description, l.quantity, l.unit, l.unitPrice])).toEqual([["Fixture plate", "1", "ea", "30"]]);
    await markOrdered(ctx, poId);
    await receivePoLine(ctx, po.lines[0].id, { quantity: "1", unitPrice: "32" });
    expect((await getJob(ctx, job.id)).actualMaterial).toBe("32.00");
  });

  it("adding to an existing draft; removing a requirement or the material withdraws it", async () => {
    const { ctx, job, supplier } = await shop();
    const [barLine, screwLine] = (await getJob(ctx, job.id)).materials;
    const r1 = await createRequirement(ctx, barLine.id, { quantity: "10" });
    const poId = await createPoFromRequirements(ctx, { supplierId: supplier.id, requirementIds: [r1.id] });
    const r2 = await createRequirement(ctx, screwLine.id);
    expect(r2.quantity.toString()).toBe("20");
    expect(await createPoFromRequirements(ctx, { supplierId: supplier.id, poId, requirementIds: [r2.id] })).toBe(poId);
    expect((await getPurchaseOrder(ctx, poId)).lines.length).toBe(2);
    const other = await createSupplier(ctx, { name: "Other" });
    const r3 = await createRequirement(ctx, barLine.id, { quantity: "5" });
    await expect(createPoFromRequirements(ctx, { supplierId: other.id, poId, requirementIds: [r3.id] })).rejects.toThrow("not found");
    await cancelRequirement(ctx, r3.id);
    expect((await listRequirements(ctx, { show: "OPEN" })).map((r) => r.id)).not.toContain(r3.id);
    // A material with nothing issued can be removed; its open requirements go with it, the PO keeps buying for the job.
    await removeJobMaterial(ctx, screwLine.id);
    expect((await listRequirements(ctx, { show: "OPEN" })).map((r) => r.id)).toEqual([r1.id]);
    expect((await getPurchaseOrder(ctx, poId)).lines[1].forJobs[0].label).toBe("J-1001");
  });

  it("another company can't see, request, buy or allocate against a company's jobs and lines", async () => {
    const a = await shop("A");
    const b = await shop("B");
    const aBar = (await getJob(a.ctx, a.job.id)).materials[0];
    const req = await createRequirement(a.ctx, aBar.id);
    expect(await listRequirements(b.ctx)).toEqual([]);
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
