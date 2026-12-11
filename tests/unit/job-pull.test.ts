import { beforeEach, describe, expect, it } from "vitest";
import { createCustomer } from "@/server/services/customers";
import { createPart } from "@/server/services/parts";
import { createWorkCenter } from "@/server/services/work-centers";
import { addBomLine, addPartOperation } from "@/server/services/bom";
import { addJobMaterial, addJobOperation, cancelJob, createJob, getJob, removeJobOperation } from "@/server/services/jobs";
import { issueToJob } from "@/server/services/job-stock";
import { getPartStock, receiveStock } from "@/server/services/inventory";
import { createSupplier } from "@/server/services/suppliers";
import { getPurchaseOrder, markOrdered, receivePoLine } from "@/server/services/purchasing";
import { createPoFromRequirements, createRequirement, listRequirements } from "@/server/services/requirements";
import { getPullPlan, getPullTicket, pullMaterials } from "@/server/services/job-pull";
import { ForbiddenError } from "@/server/auth/permissions";
import { UserFacingError } from "@/server/services/errors";
import { makeCompany, resetDb } from "./helpers";

beforeEach(resetDb);

/**
 * Shaft job for 10: 6 in of bar each (60 in; 40 in HEAT A in bin A1 + 100 in HEAT B in bin B2),
 * 2 screws each (none in stock), a backflushed washer, and a typed-in fixture plate.
 */
async function shop(name = "A") {
  const ctx = { ...(await makeCompany(name)), userName: "Pat" };
  const customer = await createCustomer(ctx, { name: `${name} Customer`, paymentTerms: "NET_30" });
  const saw = await createWorkCenter(ctx, { name: "Saw", hourlyRate: "50" });
  const bar = await createPart(ctx, { type: "PURCHASED", partNumber: "BAR-1", description: "Bar", stockUnit: "in", unitCost: "0.60" });
  const screw = await createPart(ctx, { type: "PURCHASED", partNumber: "SCR-1", description: "Screw", unitCost: "0.10" });
  const washer = await createPart(ctx, { type: "PURCHASED", partNumber: "WSH-1", description: "Washer", unitCost: "0.05", issueMethod: "BACKFLUSH" });
  const shaft = await createPart(ctx, { customerId: customer.id, partNumber: "SHAFT", description: "Shaft" });
  await addPartOperation(ctx, shaft.id, { kind: "WORK_CENTER", workCenterId: saw.id, setupHours: "0", runMinutesPerPiece: "1" });
  await addBomLine(ctx, shaft.id, { componentPartId: bar.id, quantityPer: "6" });
  await addBomLine(ctx, shaft.id, { componentPartId: screw.id, quantityPer: "2" });
  await addBomLine(ctx, shaft.id, { componentPartId: washer.id, quantityPer: "1" });
  await receiveStock(ctx, bar.id, { quantity: "40", unitCost: "0.50", lotNumber: "HEAT A", location: "A1", receivedAt: new Date("2026-01-01") });
  await receiveStock(ctx, bar.id, { quantity: "100", unitCost: "0.80", lotNumber: "HEAT B", location: "B2", receivedAt: new Date("2026-02-01") });
  await receiveStock(ctx, washer.id, { quantity: "50", unitCost: "0.05", lotNumber: "BAG 1", location: "C3" });
  const job = await createJob(ctx, { customerId: customer.id, partId: shaft.id, quantity: "10", unitPrice: "50", dueDate: "2027-03-01" });
  await addJobMaterial(ctx, job.id, { description: "Fixture plate", quantityPer: "0.1", unit: "ea", unitCost: "30" });
  return { ctx, customer, shaft, bar, screw, washer, job };
}

const byDesc = <T extends { description: string }>(rows: T[], start: string) => rows.find((r) => r.description.startsWith(start))!;

describe("pulling material for a job", () => {
  it("making the job reserves stock and asks Purchasing for the rest; the pull screen takes the reserved stock (oldest lot + bin)", async () => {
    const { ctx, job } = await shop();
    const plan = await getPullPlan(ctx, job.id);
    // [material, needed, reserved, coming (requested), still needed, to pull, on hand, default]
    expect(plan.lines.map((l) => [l.description.slice(0, 5), l.needed, l.reserved, l.pending, l.left, l.toPull, l.onHand, l.defaultAction])).toEqual([
      ["BAR-1", "60", "60", "0", "0", "60", "140", "TAKE"],
      ["SCR-1", "20", "0", "20", "0", "0", "0", null], // none in stock: a requirement was made with the job
      ["WSH-1", "10", "10", "0", "0", "10", "50", "LEAVE"], // reserved, backflushed later
      ["Fixtu", "1", "0", "1", "0", "0", null, null], // typed in: always bought
    ]);
    expect((await listRequirements(ctx)).map((r) => [r.description.slice(0, 5), r.toBuy, r.note])).toEqual([
      ["SCR-1", "20", "Not in stock when the job was made"],
      ["Fixtu", "1", "Typed-in material to buy"],
    ]);
    expect(byDesc(plan.lines, "BAR-1").preview).toEqual([
      { lotNumber: "HEAT A", location: "A1", quantity: "40" },
      { lotNumber: "HEAT B", location: "B2", quantity: "20" },
    ]);
  });

  it("pulling with the defaults issues from stock and sends the rest to purchasing; the ticket shows lot and bin", async () => {
    const { ctx, bar, job } = await shop();
    const plan = await getPullPlan(ctx, job.id);
    await pullMaterials(ctx, job.id, plan.lines.filter((l) => l.defaultAction).map((l) => ({ materialId: l.id, action: l.defaultAction!, quantity: l.toPull })));
    const j = await getJob(ctx, job.id);
    expect(byDesc(j.materials, "BAR-1").issued).toBe("60");
    expect(byDesc(j.materials, "WSH-1").issued).toBe("0"); // left for backflush
    expect((await getPartStock(ctx, bar.id)).onHand).toBe("80");
    const reqs = await listRequirements(ctx);
    expect(reqs.map((r) => [r.description.slice(0, 5), r.toBuy])).toEqual([["SCR-1", "20"], ["Fixtu", "1"]]);

    const again = await getPullPlan(ctx, job.id);
    expect(again.lines.map((l) => [l.description.slice(0, 5), l.reserved, l.toPull, l.defaultAction])).toEqual([
      ["BAR-1", "0", "0", null], // pulled: no longer reserved
      ["SCR-1", "0", "0", null], // requested, coming
      ["WSH-1", "10", "10", "LEAVE"],
      ["Fixtu", "0", "0", null],
    ]);
    await expect(createRequirement(ctx, byDesc(j.materials, "SCR-1").id)).rejects.toThrow("Nothing left to buy");

    // Shop floor can read the pull ticket (no prices on it), but can't pull.
    const floor = { ...ctx, role: "SHOP_FLOOR" as const };
    const ticket = await getPullTicket(floor, job.id);
    expect(byDesc(ticket.lines, "BAR-1").lots).toEqual([
      { lotNumber: "HEAT A", location: "A1", certNote: null, quantity: "40" },
      { lotNumber: "HEAT B", location: "B2", certNote: null, quantity: "20" },
    ]);
    expect(byDesc(ticket.lines, "SCR-1")).toMatchObject({ lots: [], coming: "20", left: null });
    await expect(pullMaterials(floor, job.id, [])).rejects.toThrow(ForbiddenError);
    await expect(getPullPlan(floor, job.id)).rejects.toThrow(ForbiddenError);
  });

  it("a second job gets only stock the first doesn't hold; held stock can't be issued to another job", async () => {
    const { ctx, customer, shaft, bar, washer, job } = await shop();
    // Needs 180 in of bar: 140 on hand, 60 held for J-1001, so 80 is reserved and 100 goes to Purchasing.
    const big = await createJob(ctx, { customerId: customer.id, partId: shaft.id, quantity: "30", unitPrice: "50", dueDate: "2027-04-01" });
    let plan = await getPullPlan(ctx, big.id);
    expect(byDesc(plan.lines, "BAR-1")).toMatchObject({ reserved: "80", pending: "100", left: "0", toPull: "80", defaultAction: "TAKE", short: null });
    expect(byDesc(plan.lines, "WSH-1")).toMatchObject({ reserved: "30" }); // 50 on hand, 10 held for J-1001
    expect((await listRequirements(ctx)).map((r) => [r.job.label, r.description.slice(0, 5), r.toBuy])).toEqual([
      ["J-1001", "SCR-1", "20"],
      ["J-1001", "Fixtu", "1"],
      ["J-1002", "BAR-1", "100"],
      ["J-1002", "SCR-1", "60"],
    ]);
    // Issuing by hand can't take J-1001's stock.
    const bigBar = byDesc((await getJob(ctx, big.id)).materials, "BAR-1");
    await expect(issueToJob(ctx, bigBar.id, { quantity: "81" })).rejects.toThrow("Only 80 in is free: 60 of the 140 on hand is held for other jobs.");
    await issueToJob(ctx, bigBar.id, { quantity: "30" });
    plan = await getPullPlan(ctx, big.id);
    expect(byDesc(plan.lines, "BAR-1")).toMatchObject({ issued: "30", reserved: "50", toPull: "50" });
    // Pulling asks for more than is free: it takes the free 50 and sends the rest to Purchasing.
    await pullMaterials(ctx, big.id, [{ materialId: bigBar.id, action: "TAKE", quantity: "60" }]);
    expect((await getPartStock(ctx, bar.id)).onHand).toBe("60"); // J-1001's 60 is still on the shelf
    expect((await listRequirements(ctx)).map((r) => [r.job.label, r.description.slice(0, 5), r.toBuy]).at(-1)).toEqual(["J-1002", "BAR-1", "10"]);
    // J-1001 still gets its reserved bar.
    const first = await getPullPlan(ctx, job.id);
    await pullMaterials(ctx, job.id, [{ materialId: byDesc(first.lines, "BAR-1").id, action: "TAKE" }]);
    expect((await getPartStock(ctx, bar.id)).onHand).toBe("0");
    expect(byDesc((await getJob(ctx, job.id)).materials, "BAR-1").issued).toBe("60");
    // A cancelled job lets go of what it held.
    await cancelJob(ctx, big.id);
    const third = await createJob(ctx, { customerId: customer.id, partId: shaft.id, quantity: "40", unitPrice: "50", dueDate: "2027-06-01" });
    // 50 washers on hand, 10 still held for J-1001; J-1002's 30 were let go.
    expect(byDesc((await getPullPlan(ctx, third.id)).lines, "WSH-1")).toMatchObject({ reserved: "40", pending: "0" });
    expect((await getPartStock(ctx, washer.id)).onHand).toBe("50");
  });

  it("outside-service steps become job requirements, priced from the step when bought", async () => {
    const { ctx, customer, shaft } = await shop();
    await addPartOperation(ctx, shaft.id, { kind: "OUTSIDE", vendor: "Heat Co", description: "Heat treat", costPerPiece: "2", lotCharge: "50", setupHours: "0", runMinutesPerPiece: "0" });
    const j = await createJob(ctx, { customerId: customer.id, partId: shaft.id, quantity: "25", unitPrice: "50", dueDate: "2027-05-01" });
    const ht = (await listRequirements(ctx)).find((r) => r.job.label === "J-1002" && r.description.includes("Heat treat"))!;
    expect([ht.description, ht.quantity, ht.unit, ht.note]).toEqual(["Step 20: Heat treat (Heat Co)", "25", "ea", "Outside service"]);
    const supplier = await createSupplier(ctx, { name: "Heat Co" });
    const poId = await createPoFromRequirements(ctx, { supplierId: supplier.id, requirementIds: [ht.id] });
    const po = await getPurchaseOrder(ctx, poId);
    expect(po.lines.map((l) => [l.description, l.quantity, l.unit, l.unitPrice, l.forJobs[0]?.label])).toEqual([
      ["Step 20: Heat treat (Heat Co)", "25", "ea", "4", "J-1002"], // 2 + 50 ÷ 25
    ]);
    // A step added later is asked for too; removing a step withdraws its open request.
    const step = await addJobOperation(ctx, j.id, { kind: "OUTSIDE", vendor: "Plate Co", description: "Zinc plate", outsideCostPerPiece: "1", setupHours: "0", runMinutesPerPiece: "0" });
    expect((await listRequirements(ctx)).some((r) => r.description === `Step ${step.sequence}: Zinc plate (Plate Co)`)).toBe(true);
    await removeJobOperation(ctx, step.id);
    expect((await listRequirements(ctx)).some((r) => r.description.includes("Zinc plate"))).toBe(false);
  });

  it("material bought for the job and received counts once (not also as still to buy)", async () => {
    const { ctx, job } = await shop();
    const supplier = await createSupplier(ctx, { name: "Steel Co" });
    const poId = await createPoFromRequirements(ctx, { supplierId: supplier.id, requirementIds: (await listRequirements(ctx)).map((r) => r.id) });
    await markOrdered(ctx, poId);
    const po = await getPurchaseOrder(ctx, poId);
    await receivePoLine(ctx, po.lines[0].id, { quantity: "20", lotNumber: "BOX 7", location: "D4" });
    const p = await getPullPlan(ctx, job.id);
    expect(byDesc(p.lines, "SCR-1")).toMatchObject({ issued: "20", pending: "0", left: "0", defaultAction: null });
    const ticket = await getPullTicket(ctx, job.id);
    expect(byDesc(ticket.lines, "SCR-1").lots).toEqual([{ lotNumber: "BOX 7", location: "D4", certNote: null, quantity: "20" }]);
  });

  it("another company can't see or pull a job's material", async () => {
    const a = await shop("A");
    const b = await shop("B");
    const plan = await getPullPlan(a.ctx, a.job.id);
    await expect(getPullPlan(b.ctx, a.job.id)).rejects.toThrow(UserFacingError);
    await expect(getPullTicket(b.ctx, a.job.id)).rejects.toThrow(UserFacingError);
    await expect(pullMaterials(b.ctx, a.job.id, [{ materialId: plan.lines[0].id, action: "TAKE" }])).rejects.toThrow(UserFacingError);
    // A's material line id on B's own job is not found either
    await expect(pullMaterials(b.ctx, b.job.id, [{ materialId: plan.lines[0].id, action: "TAKE" }])).rejects.toThrow("Material not found");
    expect((await getPartStock(a.ctx, a.bar.id)).onHand).toBe("140");
  });
});
