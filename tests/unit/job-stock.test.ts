import { beforeEach, describe, expect, it } from "vitest";
import { createCustomer } from "@/server/services/customers";
import { createPart } from "@/server/services/parts";
import { createWorkCenter } from "@/server/services/work-centers";
import { addBomLine, addPartOperation } from "@/server/services/bom";
import { addJobMaterial, createJob, getJob, removeJobMaterial } from "@/server/services/jobs";
import { completeStep, reopenStep } from "@/server/services/shop-floor";
import { getPartStock, receiveStock, setValuation } from "@/server/services/inventory";
import { issueToJob, returnFromJob } from "@/server/services/job-stock";
import { createSupplier } from "@/server/services/suppliers";
import { addPoLine, createPurchaseOrder, markOrdered, receivePoLine } from "@/server/services/purchasing";
import { UserFacingError } from "@/server/services/errors";
import { makeCompany, resetDb } from "./helpers";

beforeEach(resetDb);

/** A shaft: saw (step 10) uses 6 in of bar (backflush); lathe (step 20); 2 screws issued by hand. */
async function shop(name = "A", valuation?: "FIFO") {
  const ctx = { ...(await makeCompany(name)), userName: "Pat" };
  if (valuation) await setValuation(ctx, valuation);
  const customer = await createCustomer(ctx, { name: `${name} Customer`, paymentTerms: "NET_30" });
  const saw = await createWorkCenter(ctx, { name: "Saw", hourlyRate: "50" });
  const lathe = await createWorkCenter(ctx, { name: "Lathe", hourlyRate: "80" });
  const bar = await createPart(ctx, { type: "PURCHASED", partNumber: "BAR-1", description: "Bar", stockUnit: "in", unitCost: "0.60", issueMethod: "BACKFLUSH" });
  const screw = await createPart(ctx, { type: "PURCHASED", partNumber: "SCR-1", description: "Screw", unitCost: "0.10" });
  const shaft = await createPart(ctx, { customerId: customer.id, partNumber: "SHAFT", description: "Shaft" });
  const cut = await addPartOperation(ctx, shaft.id, { kind: "WORK_CENTER", workCenterId: saw.id, setupHours: "0", runMinutesPerPiece: "1" });
  await addPartOperation(ctx, shaft.id, { kind: "WORK_CENTER", workCenterId: lathe.id, setupHours: "1", runMinutesPerPiece: "6" });
  await addBomLine(ctx, shaft.id, { componentPartId: bar.id, quantityPer: "6", operationId: cut.id });
  await addBomLine(ctx, shaft.id, { componentPartId: screw.id, quantityPer: "2" });
  await receiveStock(ctx, bar.id, { quantity: "40", unitCost: "0.50", lotNumber: "HEAT A" });
  await receiveStock(ctx, bar.id, { quantity: "100", unitCost: "0.80", lotNumber: "HEAT B" });
  await receiveStock(ctx, screw.id, { quantity: "100", unitCost: "0.10", lotNumber: "BOX 1" });
  const job = await createJob(ctx, { customerId: customer.id, partId: shaft.id, quantity: "10", unitPrice: "50", dueDate: "2027-03-01" });
  return { ctx, customer, bar, screw, shaft, job, lathe };
}

describe("issuing material to jobs", () => {
  it("backflush: completing the step takes qty per piece × good pieces, oldest heat first; undo puts it back", async () => {
    const { ctx, bar, job } = await shop("A", "FIFO");
    let j = await getJob(ctx, job.id);
    expect(j.materials.map((m) => [m.issued, m.toIssue])).toEqual([["0", "60"], ["0", "20"]]);

    // 9 good pieces at the saw: 54 in = 40 in of HEAT A ($0.50) + 14 in of HEAT B ($0.80) = 20 + 11.20
    await completeStep(ctx, j.operations[0].id, "9");
    j = await getJob(ctx, job.id);
    expect([j.materials[0].issued, j.materials[0].toIssue, j.materials[1].issued]).toEqual(["54", "6", "0"]);
    expect(j.actualMaterial).toBe("31.20");
    let s = await getPartStock(ctx, bar.id);
    expect([s.onHand, s.lots.map((l) => [l.lotNumber, l.quantityRemaining])]).toEqual(["86", [["HEAT B", "86"]]]);
    expect(s.moves.slice(0, 2).map((m) => [m.kind, m.quantity, m.lotNumber, m.note])).toEqual([
      ["ISSUE", "-14", "HEAT B", "Backflush, step 10"],
      ["ISSUE", "-40", "HEAT A", "Backflush, step 10"],
    ]);

    // Undo: back into the same heats at the same prices
    await reopenStep(ctx, j.operations[0].id);
    j = await getJob(ctx, job.id);
    expect([j.materials[0].issued, j.actualMaterial]).toEqual(["0", "0.00"]);
    s = await getPartStock(ctx, bar.id);
    expect([s.onHand, s.value, s.lots.map((l) => [l.lotNumber, l.quantityRemaining])]).toEqual(["140", "100.00", [["HEAT A", "40"], ["HEAT B", "100"]]]);

    // The lathe step doesn't touch the bar
    await completeStep(ctx, j.operations[1].id, "9");
    expect((await getJob(ctx, job.id)).materials[0].issued).toBe("0");
  });

  it("backflush takes what there is when stock is short; the rest shows as still to issue", async () => {
    const { ctx, job } = await shop();
    const j = await getJob(ctx, job.id);
    await completeStep(ctx, j.operations[0].id, "30", true); // needs 180 in, only 140 on hand
    const after = await getJob(ctx, job.id);
    expect([after.materials[0].issued, after.materials[0].toIssue]).toEqual(["140", ""]); // 140 of 60 planned for 10 pcs: over-run
    expect(after.operations[0].status).toBe("DONE");
  });

  it("by hand: from a chosen lot, return unused, average cost", async () => {
    const { ctx, screw, bar, job } = await shop();
    const j = await getJob(ctx, job.id);
    const screws = j.materials[1];
    await issueToJob(ctx, screws.id, { quantity: "25" });
    await returnFromJob(ctx, screws.id, { quantity: "5" });
    await expect(returnFromJob(ctx, screws.id, { quantity: "50" })).rejects.toThrow("Only 20 was issued");
    let after = await getJob(ctx, job.id);
    expect([after.materials[1].issued, after.materials[1].toIssue, after.actualMaterial]).toEqual(["20", "", "2.00"]);
    expect((await getPartStock(ctx, screw.id)).onHand).toBe("80");

    // Bar by hand from HEAT B; average cost = (40 × 0.50 + 100 × 0.80) ÷ 140 = 100 ÷ 140 = 0.714286
    const heatB = (await getPartStock(ctx, bar.id)).lots[1];
    await issueToJob(ctx, after.materials[0].id, { quantity: "10", lotId: heatB.id });
    after = await getJob(ctx, job.id);
    expect(after.actualMaterial).toBe("9.14"); // 2.00 + 10 × 0.714286 = 9.14286
    expect((await getPartStock(ctx, bar.id)).lots.map((l) => [l.lotNumber, l.quantityRemaining])).toEqual([["HEAT A", "40"], ["HEAT B", "90"]]);
    await expect(issueToJob(ctx, after.materials[0].id, { quantity: "95", lotId: heatB.id })).rejects.toThrow("Only 90 in on hand in that lot.");

    // A line with stock issued can't be removed
    await expect(removeJobMaterial(ctx, screws.id)).rejects.toThrow("return it first");
  });

  it("Shop Floor can issue but sees no money; typed-in materials can't be issued", async () => {
    const { ctx, job } = await shop();
    const floor = { ...ctx, role: "SHOP_FLOOR" as const };
    const j = await getJob(floor, job.id);
    await issueToJob(floor, j.materials[1].id, { quantity: "20" });
    const seen = await getJob(floor, job.id);
    expect([seen.materials[1].issued, seen.actualMaterial]).toEqual(["20", null]);
    const typed = await addJobMaterial(ctx, job.id, { description: "Grease", quantityPer: "0.1", unit: "oz", unitCost: "1" });
    await expect(issueToJob(ctx, typed.id, { quantity: "1" })).rejects.toThrow("Typed-in materials");
  });

  it("bought for a job: received stock goes straight onto the job; non-stock purchases count too", async () => {
    const { ctx, bar, job } = await shop();
    const supplier = await createSupplier(ctx, { name: "Steel Co" });
    const po = await createPurchaseOrder(ctx, { supplierId: supplier.id });
    const l1 = await addPoLine(ctx, po.id, { partId: bar.id, quantity: "60", unitPrice: "0.70", jobId: job.id });
    const l2 = await addPoLine(ctx, po.id, { description: "Saw blade", quantity: "1", unit: "ea", unitPrice: "45", jobId: job.id });
    await markOrdered(ctx, po.id);
    await receivePoLine(ctx, l1.id, { quantity: "60", lotNumber: "HEAT C" });
    await receivePoLine(ctx, l2.id, { quantity: "1" });
    const j = await getJob(ctx, job.id);
    expect(j.materials[0].issued).toBe("60");
    expect(j.actualMaterial).toBe("87.00"); // 60 × 0.70 + 45
    const s = await getPartStock(ctx, bar.id);
    expect(s.onHand).toBe("140"); // in and straight out
    expect(s.value).toBe("100.00"); // the rest of the stock keeps its average cost
    expect(s.moves[0].note).toBe("PO-1001 for J-1001");

    // Backflush at the saw doesn't take it twice: 60 in already issued for 10 pcs
    await completeStep(ctx, j.operations[0].id, "10");
    expect((await getJob(ctx, job.id)).materials[0].issued).toBe("60");
    expect((await getPartStock(ctx, bar.id)).onHand).toBe("140");
  });

  it("another company can't issue to or return from a job", async () => {
    const a = await shop("A");
    const b = await shop("B");
    const m = (await getJob(a.ctx, a.job.id)).materials[1];
    await expect(issueToJob(b.ctx, m.id, { quantity: "1" })).rejects.toThrow(UserFacingError);
    await expect(returnFromJob(b.ctx, m.id, { quantity: "1" })).rejects.toThrow(UserFacingError);
    // B's lot can't be used on A's job
    const bLot = (await getPartStock(b.ctx, b.screw.id)).lots[0];
    await expect(issueToJob(a.ctx, m.id, { quantity: "1", lotId: bLot.id })).rejects.toThrow("That lot has nothing left.");
    expect((await getPartStock(b.ctx, b.screw.id)).onHand).toBe("100");
  });
});
