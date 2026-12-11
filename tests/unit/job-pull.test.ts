import { beforeEach, describe, expect, it } from "vitest";
import { createCustomer } from "@/server/services/customers";
import { createPart } from "@/server/services/parts";
import { createWorkCenter } from "@/server/services/work-centers";
import { addBomLine, addPartOperation } from "@/server/services/bom";
import { addJobMaterial, createJob, getJob } from "@/server/services/jobs";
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
  it("checks stock and suggests: take from stock (oldest lot + bin), buy what isn't stocked, leave backflush", async () => {
    const { ctx, job } = await shop();
    const plan = await getPullPlan(ctx, job.id);
    expect(plan.lines.map((l) => [l.description.slice(0, 5), l.needed, l.left, l.onHand, l.defaultAction])).toEqual([
      ["BAR-1", "60", "60", "140", "TAKE"],
      ["SCR-1", "20", "20", "0", "BUY"],
      ["WSH-1", "10", "10", "50", "LEAVE"],
      ["Fixtu", "1", "1", null, "BUY"],
    ]);
    expect(byDesc(plan.lines, "BAR-1").preview).toEqual([
      { lotNumber: "HEAT A", location: "A1", quantity: "40" },
      { lotNumber: "HEAT B", location: "B2", quantity: "20" },
    ]);
  });

  it("pulling with the defaults issues from stock and sends the rest to purchasing; the ticket shows lot and bin", async () => {
    const { ctx, bar, job } = await shop();
    const plan = await getPullPlan(ctx, job.id);
    await pullMaterials(ctx, job.id, plan.lines.map((l) => ({ materialId: l.id, action: l.defaultAction!, quantity: l.left })));
    const j = await getJob(ctx, job.id);
    expect(byDesc(j.materials, "BAR-1").issued).toBe("60");
    expect(byDesc(j.materials, "WSH-1").issued).toBe("0"); // left for backflush
    expect((await getPartStock(ctx, bar.id)).onHand).toBe("80");
    const reqs = await listRequirements(ctx);
    expect(reqs.map((r) => [r.description.slice(0, 5), r.toBuy])).toEqual([["SCR-1", "20"], ["Fixtu", "1"]]);

    const again = await getPullPlan(ctx, job.id);
    expect(again.lines.map((l) => [l.description.slice(0, 5), l.left, l.defaultAction])).toEqual([
      ["BAR-1", "0", null],
      ["SCR-1", "0", null], // requested, coming
      ["WSH-1", "10", "LEAVE"],
      ["Fixtu", "0", null],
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

  it("line by line: don't take from stock → it becomes a requirement; a short stock pull sends the rest to purchasing", async () => {
    const { ctx, customer, shaft, bar } = await shop();
    const big = await createJob(ctx, { customerId: customer.id, partId: shaft.id, quantity: "30", unitPrice: "50", dueDate: "2027-04-01" });
    const plan = await getPullPlan(ctx, big.id);
    const barLine = byDesc(plan.lines, "BAR-1");
    expect([barLine.left, barLine.short]).toEqual(["180", "40"]);
    // Take only 100 from stock on purpose, buy the screws, leave the rest.
    await pullMaterials(ctx, big.id, [
      { materialId: barLine.id, action: "TAKE", quantity: "100" },
      { materialId: byDesc(plan.lines, "SCR-1").id, action: "BUY" },
      { materialId: byDesc(plan.lines, "WSH-1").id, action: "LEAVE" },
    ]);
    expect((await getPartStock(ctx, bar.id)).onHand).toBe("40");
    let p = await getPullPlan(ctx, big.id);
    expect(byDesc(p.lines, "BAR-1").left).toBe("80");
    // Take the remaining 80: only 40 in stock, so 40 goes to purchasing as a requirement.
    await pullMaterials(ctx, big.id, [{ materialId: barLine.id, action: "TAKE" }]);
    expect((await getPartStock(ctx, bar.id)).onHand).toBe("0");
    const reqs = await listRequirements(ctx);
    expect(reqs.map((r) => [r.description.slice(0, 5), r.toBuy])).toEqual([["SCR-1", "60"], ["BAR-1", "40"]]);
    p = await getPullPlan(ctx, big.id);
    expect(byDesc(p.lines, "BAR-1")).toMatchObject({ issued: "140", pending: "40", left: "0" });
  });

  it("material bought for the job and received counts once (not also as still to buy)", async () => {
    const { ctx, job } = await shop();
    const supplier = await createSupplier(ctx, { name: "Steel Co" });
    const plan = await getPullPlan(ctx, job.id);
    const screw = byDesc(plan.lines, "SCR-1");
    await pullMaterials(ctx, job.id, [{ materialId: screw.id, action: "BUY" }]);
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
