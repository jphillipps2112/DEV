import { beforeEach, describe, expect, it } from "vitest";
import { createCustomer } from "@/server/services/customers";
import { createPart } from "@/server/services/parts";
import { createWorkCenter } from "@/server/services/work-centers";
import { addBomLine, addPartOperation } from "@/server/services/bom";
import { addJobMaterial, cancelJob, createJob, getJob } from "@/server/services/jobs";
import { getPartStock, receiveStock } from "@/server/services/inventory";
import { createEmployee } from "@/server/services/employees";
import { addMember } from "@/server/services/members";
import { issueLookupJob, issueLots, issueScanned, materialFromScan } from "@/server/services/shop-issue";
import { makeCompany, resetDb } from "./helpers";

beforeEach(resetDb);

/** Shaft job J-1001 for 10: 6 in of bar each (60 in reserved from 140: 40 HEAT A in A1, 100 HEAT B in B2) and a typed-in plate. */
async function shop(name = "A") {
  const ctx = { ...(await makeCompany(name)), userName: "Office" };
  const customer = await createCustomer(ctx, { name: `${name} Customer`, paymentTerms: "NET_30" });
  const saw = await createWorkCenter(ctx, { name: "Saw", hourlyRate: "50" });
  const bar = await createPart(ctx, { type: "PURCHASED", partNumber: "BAR-1", description: "Bar", stockUnit: "in", unitCost: "0.60" });
  const shaft = await createPart(ctx, { customerId: customer.id, partNumber: "SHAFT", description: "Shaft" });
  await addPartOperation(ctx, shaft.id, { kind: "WORK_CENTER", workCenterId: saw.id, setupHours: "0", runMinutesPerPiece: "1" });
  await addBomLine(ctx, shaft.id, { componentPartId: bar.id, quantityPer: "6" });
  await receiveStock(ctx, bar.id, { quantity: "40", unitCost: "0.50", lotNumber: "HEAT A", location: "A1", receivedAt: new Date("2026-01-01") });
  await receiveStock(ctx, bar.id, { quantity: "100", unitCost: "0.80", lotNumber: "HEAT B", location: "B2", receivedAt: new Date("2026-02-01") });
  const job = await createJob(ctx, { customerId: customer.id, partId: shaft.id, quantity: "10", unitPrice: "50", dueDate: "2027-03-01" });
  await addJobMaterial(ctx, job.id, { description: "Fixture plate", quantityPer: "0.1", unit: "ea", unitCost: "30" });
  await createEmployee(ctx, { number: "7", name: "Pat Diaz", pin: "4321", workCenterIds: [saw.id] });
  const member = await addMember(ctx, { name: "Tablet", email: `tab${Date.now()}${name}@example.com`, password: "correct horse battery", role: "SHOP_FLOOR" });
  const floor = { companyId: ctx.companyId, userId: member.userId, userName: "Tablet", role: "SHOP_FLOOR" as const };
  return { ctx, floor, bar, job, customer, shaft };
}

const pat = { badge: "EMP*7", pin: "4321" };

describe("issuing material at the scan station", () => {
  it("scan the job, the part tag, a lot: issues from that lot, records the operator, uses up the reservation", async () => {
    const { ctx, floor, bar, job } = await shop();
    const found = await issueLookupJob(floor, "J-1001*10*SAW"); // a step barcode works too
    expect(found.job).toBe("J-1001");
    // Only stocked materials are offered (not the typed-in plate).
    expect(found.materials).toMatchObject([{ part: "BAR-1", needed: "60", issued: "0", reserved: "60", suggest: "60" }]);
    const m = materialFromScan(found.job, found.materials, "P*BAR-1*");
    expect(m.id).toBe(found.materials[0].id);
    expect(materialFromScan(found.job, found.materials, "bar-1").id).toBe(m.id); // typed
    expect(() => materialFromScan(found.job, found.materials, "P*SCR-9*A")).toThrow("SCR-9 Rev A isn't on J-1001's materials");
    expect((await issueLots(floor, bar.id)).map((l) => [l.lotNumber, l.bin, l.left])).toEqual([["HEAT A", "A1", "40"], ["HEAT B", "B2", "100"]]);

    await expect(issueScanned(floor, { ...pat, pin: "0000", jobMaterialId: m.id, lot: "", quantity: "1" })).rejects.toThrow("don't match");
    const r = await issueScanned(floor, { ...pat, jobMaterialId: m.id, lot: "LOT*HEAT B", quantity: "25" });
    expect(r).toEqual({ employeeName: "Pat Diaz", job: "J-1001", text: "25 in of BAR-1 from lot HEAT B" });

    const stock = await getPartStock(ctx, bar.id);
    expect(stock.onHand).toBe("115");
    expect(stock.lots.map((l) => [l.lotNumber, l.quantityRemaining])).toEqual([["HEAT A", "40"], ["HEAT B", "75"]]);
    expect(stock.moves[0]).toMatchObject({ byName: "Pat Diaz", note: "Issued at the scan station" });
    const after = await getJob(ctx, job.id);
    expect(after.materials.find((x) => x.partId === bar.id)).toMatchObject({ issued: "25", reserved: "35" });
    expect((await issueLookupJob(floor, "J-1001")).materials[0].suggest).toBe("35");
  });

  it("a bin takes its lots oldest first; blank takes the oldest lots; too much is refused", async () => {
    const { ctx, floor, bar } = await shop();
    const m = (await issueLookupJob(floor, "J-1001")).materials[0];
    await expect(issueScanned(floor, { ...pat, jobMaterialId: m.id, lot: "BIN*A1", quantity: "41" })).rejects.toThrow("Only 40 in left in bin A1");
    await expect(issueScanned(floor, { ...pat, jobMaterialId: m.id, lot: "BIN*Z9", quantity: "1" })).rejects.toThrow("none of this part in bin Z9");
    await expect(issueScanned(floor, { ...pat, jobMaterialId: m.id, lot: "LOT*NOPE", quantity: "1" })).rejects.toThrow("none of this part left in lot NOPE");
    await issueScanned(floor, { ...pat, jobMaterialId: m.id, lot: "BIN*a1", quantity: "10" });
    await issueScanned(floor, { ...pat, jobMaterialId: m.id, lot: "", quantity: "40" }); // 30 of HEAT A, then 10 of HEAT B
    const stock = await getPartStock(ctx, bar.id);
    expect(stock.lots.map((l) => [l.lotNumber, l.quantityRemaining])).toEqual([["HEAT B", "90"]]);
  });

  it("stock held for another job can't be issued here", async () => {
    const { ctx, floor, customer, shaft } = await shop();
    // A second job for 15 reserves the other 80 in. J-1001 holds 60: it can have 60, not 61.
    await createJob(ctx, { customerId: customer.id, partId: shaft.id, quantity: "15", unitPrice: "50", dueDate: "2027-03-01" });
    const m = (await issueLookupJob(floor, "J-1001")).materials[0];
    await expect(issueScanned(floor, { ...pat, jobMaterialId: m.id, lot: "", quantity: "61" })).rejects.toThrow("held for other jobs");
    await issueScanned(floor, { ...pat, jobMaterialId: m.id, lot: "", quantity: "60" });
  });

  it("a cancelled job, or another company's material, can't be issued to", async () => {
    const a = await shop("A");
    const b = await shop("B");
    const mb = (await issueLookupJob(b.floor, "J-1001")).materials[0];
    await expect(issueScanned(a.floor, { ...pat, jobMaterialId: mb.id, lot: "", quantity: "1" })).rejects.toThrow("Material not found");
    const ma = (await issueLookupJob(a.floor, "J-1001")).materials[0];
    await expect(issueScanned(a.floor, { ...pat, jobMaterialId: ma.id, lot: "", quantity: "1" })).resolves.toBeTruthy();
    await cancelJob(a.ctx, a.job.id);
    await expect(issueLookupJob(a.floor, "J-1001")).rejects.toThrow("cancelled");
    await expect(issueScanned(a.floor, { ...pat, jobMaterialId: ma.id, lot: "", quantity: "1" })).rejects.toThrow("closed");
  });
});
