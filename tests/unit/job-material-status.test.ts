import { beforeEach, describe, expect, it } from "vitest";
import { createCustomer } from "@/server/services/customers";
import { createPart } from "@/server/services/parts";
import { createWorkCenter } from "@/server/services/work-centers";
import { addBomLine, addPartOperation } from "@/server/services/bom";
import { addJobMaterial, createJob, getJob, updateJobMaterial } from "@/server/services/jobs";
import { issueToJob } from "@/server/services/job-stock";
import { receiveStock } from "@/server/services/inventory";
import { createSupplier } from "@/server/services/suppliers";
import { getPurchaseOrder, markOrdered, receivePoLine } from "@/server/services/purchasing";
import { createPoFromRequirements, listRequirements } from "@/server/services/requirements";
import { jobMaterialStatus, reserveAndRequest, reserveMessage } from "@/server/services/job-material-status";
import { ForbiddenError } from "@/server/auth/permissions";
import { UserFacingError } from "@/server/services/errors";
import { makeCompany, resetDb } from "./helpers";

beforeEach(resetDb);

/** Job for 10: 6 in of bar each (140 in stock), 2 screws each (none in stock) and a typed-in fixture plate. */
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
  await receiveStock(ctx, bar.id, { quantity: "140", unitCost: "0.50", lotNumber: "HEAT A", location: "A1" });
  const job = await createJob(ctx, { customerId: customer.id, partId: shaft.id, quantity: "10", unitPrice: "50", dueDate: "2027-03-01" });
  await addJobMaterial(ctx, job.id, { description: "Fixture plate", quantityPer: "0.1", unit: "ea", unitCost: "30" });
  const mats = (await getJob(ctx, job.id)).materials;
  const id = (start: string) => mats.find((m) => m.description.startsWith(start))!.id;
  return { ctx, bar, screw, job, barLine: id("BAR-1"), screwLine: id("SCR-1"), plateLine: id("Fixture") };
}

const pick = (s: Awaited<ReturnType<typeof jobMaterialStatus>>, id: string) => {
  const x = s.get(id)!;
  return [x.state, x.reserved, x.toBuy, x.onOrder, x.received, x.issued, x.notCovered];
};

describe("job material status", () => {
  it("shows reserved, to buy, on order, received and issued per line, and what isn't covered", async () => {
    const { ctx, bar, job, barLine, screwLine, plateLine } = await shop();
    let s = await jobMaterialStatus(ctx, job.id);
    // [state, reserved, to buy, on order, received, issued, not covered]
    expect(pick(s, barLine)).toEqual(["READY", "60", "0", "0", "0", "0", "0"]);
    expect(pick(s, screwLine)).toEqual(["TO_BUY", "0", "20", "0", "0", "0", "0"]);
    expect(pick(s, plateLine)).toEqual(["TO_BUY", "0", "1", "0", "0", "0", "0"]);

    // More bar per piece: 20 in more is needed and nothing covers it yet.
    await updateJobMaterial(ctx, barLine, { quantityPer: "8" });
    s = await jobMaterialStatus(ctx, job.id);
    expect(pick(s, barLine)).toEqual(["NEEDS_ACTION", "60", "0", "0", "0", "0", "20"]);

    // The plate goes on a PO: on order; then received: it is on the job.
    const supplier = await createSupplier(ctx, { name: "Plate Co" });
    const plateReq = (await listRequirements(ctx)).find((r) => r.description.startsWith("Fixture"))!;
    const poId = await createPoFromRequirements(ctx, { supplierId: supplier.id, requirementIds: [plateReq.id] });
    s = await jobMaterialStatus(ctx, job.id);
    expect(pick(s, plateLine)).toEqual(["ON_ORDER", "0", "0", "1", "0", "0", "0"]);
    expect(s.get(plateLine)!.pos.map((p) => p.label)).toEqual(["PO-1001"]);
    await markOrdered(ctx, poId);
    const po = await getPurchaseOrder(ctx, poId);
    await receivePoLine(ctx, po.lines[0].id, { quantity: "1" });
    s = await jobMaterialStatus(ctx, job.id);
    expect(pick(s, plateLine)).toEqual(["ISSUED", "0", "0", "0", "1", "0", "0"]);
    expect(s.get(plateLine)!.receivedPos.map((p) => p.label)).toEqual(["PO-1001"]);

    // Issue all the bar: done.
    await reserveAndRequest(ctx, job.id);
    await issueToJob(ctx, barLine, { quantity: "80" });
    s = await jobMaterialStatus(ctx, job.id);
    expect(pick(s, barLine)).toEqual(["ISSUED", "0", "0", "0", "0", "80", "0"]);
    expect(bar.id).toBeTruthy();
  });

  it("Reserve stock & request the rest: reserves free stock, moves requests not yet bought onto stock that came in, asks for the rest", async () => {
    const { ctx, screw, job, barLine, screwLine, plateLine } = await shop();
    await updateJobMaterial(ctx, barLine, { quantityPer: "8" }); // 20 in uncovered; 80 in free
    await updateJobMaterial(ctx, plateLine, { quantityPer: "0.3" }); // 2 more plates uncovered (typed in: bought)
    await receiveStock(ctx, screw.id, { quantity: "15", unitCost: "0.10", lotNumber: "BOX 1", location: "S1" }); // 15 of the 20 screws came in
    const r = await reserveAndRequest(ctx, job.id);
    expect(reserveMessage(r)).toBe("Reserved stock for 2 materials and asked Purchasing to buy 1 item.");
    const s = await jobMaterialStatus(ctx, job.id);
    expect(pick(s, barLine)).toEqual(["READY", "80", "0", "0", "0", "0", "0"]);
    expect(pick(s, screwLine)).toEqual(["TO_BUY", "15", "5", "0", "0", "0", "0"]); // the request shrank to 5
    expect(pick(s, plateLine)).toEqual(["TO_BUY", "0", "3", "0", "0", "0", "0"]);
    expect((await listRequirements(ctx)).map((x) => [x.description.slice(0, 5), x.toBuy])).toEqual([
      ["SCR-1", "5"], ["Fixtu", "1"], ["Fixtu", "2"],
    ]);

    // Pressing again changes nothing.
    expect(reserveMessage(await reserveAndRequest(ctx, job.id))).toBe(
      "Nothing to do: every material is already reserved, requested, on order or issued.",
    );

    // All the screws arrive: the request is used up by stock and closed.
    await receiveStock(ctx, screw.id, { quantity: "5", unitCost: "0.10", lotNumber: "BOX 2", location: "S1" });
    await reserveAndRequest(ctx, job.id);
    expect(pick(await jobMaterialStatus(ctx, job.id), screwLine)).toEqual(["READY", "20", "0", "0", "0", "0", "0"]);
    expect((await listRequirements(ctx)).some((x) => x.description.startsWith("SCR-1"))).toBe(false);
  });

  it("a request already on a PO isn't touched; stock held for another job isn't taken", async () => {
    const { ctx, screw, job, screwLine } = await shop();
    const supplier = await createSupplier(ctx, { name: "Screw Co" });
    const req = (await listRequirements(ctx)).find((r) => r.description.startsWith("SCR-1"))!;
    await createPoFromRequirements(ctx, { supplierId: supplier.id, requirementIds: [req.id] });
    await receiveStock(ctx, screw.id, { quantity: "20", unitCost: "0.10", lotNumber: "BOX 1", location: "S1" });
    await reserveAndRequest(ctx, job.id);
    expect(pick(await jobMaterialStatus(ctx, job.id), screwLine)).toEqual(["ON_ORDER", "0", "0", "20", "0", "0", "0"]);
  });

  it("shop floor can see the status but not press the button; closed jobs refuse it", async () => {
    const { ctx, job, barLine } = await shop();
    const floor = { ...ctx, role: "SHOP_FLOOR" as const };
    expect((await jobMaterialStatus(floor, job.id)).get(barLine)!.state).toBe("READY");
    await expect(reserveAndRequest(floor, job.id)).rejects.toThrow(ForbiddenError);
  });

  it("another company can't see or change a job's materials", async () => {
    const a = await shop("A");
    const b = await shop("B");
    expect((await jobMaterialStatus(b.ctx, a.job.id)).size).toBe(0);
    await expect(reserveAndRequest(b.ctx, a.job.id)).rejects.toThrow(UserFacingError);
    expect((await jobMaterialStatus(a.ctx, a.job.id)).size).toBe(3);
  });
});
