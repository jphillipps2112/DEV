import { beforeEach, describe, expect, it } from "vitest";
import { createCustomer } from "@/server/services/customers";
import { createPart } from "@/server/services/parts";
import { addJobMaterial, createJob } from "@/server/services/jobs";
import { createSupplier } from "@/server/services/suppliers";
import { getPurchaseOrder, removePoLine } from "@/server/services/purchasing";
import { listRequirements } from "@/server/services/requirements";
import {
  addRfqPartLine, addRfqQuickLine, addRfqRequirements, addRfqSupplier, awardRfqLine, createPosFromRfq, createRfq, getRfq, listRfqs,
  removeRfqLine, removeRfqSupplier, rfqsForRequirements, saveSupplierPrices, setRfqStatus, updateRfqLine,
} from "@/server/services/rfqs";
import { UserFacingError } from "@/server/services/errors";
import { makeCompany, resetDb } from "./helpers";

beforeEach(resetDb);

/** Two jobs needing 25 ft of ROD each (12 ft bars, none in stock); three suppliers. */
async function shop(name = "A") {
  const ctx = { ...(await makeCompany(name)), userName: "Robin" };
  const customer = await createCustomer(ctx, { name: `${name} Customer`, paymentTerms: "NET_30" });
  const rod = await createPart(ctx, {
    type: "PURCHASED", partNumber: "ROD", description: "Rod", stockUnit: "ft", buyUnit: "bar", buyToStockFactor: "12", unitCost: "24",
  });
  const jobs = [];
  for (const due of ["2099-03-01", "2099-02-01"]) {
    const j = await createJob(ctx, { customerId: customer.id, freeformDescription: "Pin", quantity: "10", unitPrice: "5", dueDate: due });
    await addJobMaterial(ctx, j.id, { partId: rod.id, quantityPer: "2.5" });
    jobs.push(j);
  }
  const steel = await createSupplier(ctx, { name: `${name} Steel Co` });
  const metals = await createSupplier(ctx, { name: `${name} Metals Inc` });
  const tools = await createSupplier(ctx, { name: `${name} Tool Supply` });
  const reqs = (await listRequirements(ctx)).filter((r) => r.description.startsWith("ROD"));
  return { ctx, rod, jobs, steel, metals, tools, reqs };
}

describe("RFQs", () => {
  it("draft → sent → replies → each line to its supplier → draft POs with the jobs' portions; RFQ closes", async () => {
    const { ctx, rod, steel, metals, tools, reqs } = await shop();
    const rfq = await createRfq(ctx, { supplierId: steel.id, respondBy: "2099-01-10", notes: "Mill certs required" });
    await addRfqSupplier(ctx, rfq.id, metals.id);
    await expect(addRfqSupplier(ctx, rfq.id, metals.id)).rejects.toThrow("already on this RFQ");
    await expect(setRfqStatus(ctx, rfq.id, "SENT")).rejects.toThrow("at least one line");

    // Both jobs' rod: one line, 50 ft → 5 bars.
    await addRfqRequirements(ctx, rfq.id, reqs.map((r) => r.id));
    await expect(addRfqRequirements(ctx, rfq.id, [reqs[0].id])).rejects.toThrow("already on order or on this RFQ");
    await addRfqQuickLine(ctx, rfq.id, { description: "Saw blade 14 in", quantity: "2" });
    await addRfqPartLine(ctx, rfq.id, { partId: rod.id, quantity: "1" }); // an extra bar for stock, its own line
    let view = await getRfq(ctx, rfq.id);
    expect(view.lines.map((l) => [l.sequence, l.description, l.quantity, l.unit])).toEqual([
      [10, "ROD — Rod", "5", "bar"],
      [20, "Saw blade 14 in", "2", "ea"],
      [30, "ROD — Rod", "1", "bar"],
    ]);
    expect(view.lines[0].forJobs.map((j) => [j.label, j.quantity])).toEqual([["J-1001", "2.0833"], ["J-1002", "2.0833"]]);
    expect((await rfqsForRequirements(ctx)).get(reqs[0].id)).toEqual([{ id: rfq.id, label: "RFQ-1001" }]);
    await updateRfqLine(ctx, view.lines[2].id, { quantity: "2", note: "Cut to 6 ft" });
    await removeRfqLine(ctx, view.lines[2].id);

    await setRfqStatus(ctx, rfq.id, "SENT");
    await expect(addRfqQuickLine(ctx, rfq.id, { description: "x", quantity: "1" })).rejects.toThrow("Only a draft");
    await addRfqSupplier(ctx, rfq.id, tools.id); // more suppliers can still be asked
    view = await getRfq(ctx, rfq.id);
    const [sSteel, sMetals, sTools] = view.suppliers.map((s) => s.id);
    const [rodLine, bladeLine] = view.lines.map((l) => l.id);
    await saveSupplierPrices(ctx, rfq.id, sSteel, [
      { lineId: rodLine, unitPrice: "26", leadDays: "5" },
      { lineId: bladeLine, unitPrice: "60", leadDays: "3" },
    ]);
    await saveSupplierPrices(ctx, rfq.id, sMetals, [
      { lineId: rodLine, unitPrice: "23.50", leadDays: "10", note: "Price good 30 days" },
      { lineId: bladeLine, unitPrice: "" },
    ]);
    await expect(saveSupplierPrices(ctx, rfq.id, sTools, [{ lineId: bladeLine, unitPrice: "55", leadDays: "x" }])).rejects.toThrow("whole days");
    await saveSupplierPrices(ctx, rfq.id, sTools, [{ lineId: bladeLine, unitPrice: "55", leadDays: "14" }]);
    await expect(setRfqStatus(ctx, rfq.id, "DRAFT")).rejects.toThrow("Prices have been entered");
    view = await getRfq(ctx, rfq.id);
    // Lowest price wins unless a supplier is chosen.
    expect(view.lines.map((l) => l.chosenSupplierId)).toEqual([sMetals, sTools]);
    expect(view.lines[0].quotes[sMetals]).toMatchObject({ unitPrice: "23.5", leadDays: "10", total: "117.50", lowest: true });
    await expect(awardRfqLine(ctx, bladeLine, sMetals)).rejects.toThrow("hasn't given a price");
    await awardRfqLine(ctx, bladeLine, sSteel); // faster
    expect((await getRfq(ctx, rfq.id)).lines[1].chosenSupplierId).toBe(sSteel);

    const pos = await createPosFromRfq(ctx, rfq.id);
    expect(pos.map((p) => [p.label, p.supplier])).toEqual([["PO-1001", "A Metals Inc"], ["PO-1002", "A Steel Co"]]);
    const rodPo = await getPurchaseOrder(ctx, pos[0].id);
    expect(rodPo.status).toBe("DRAFT");
    expect(rodPo.notes).toBe("From RFQ-1001");
    expect(rodPo.lines.map((l) => [l.description, l.quantity, l.unit, l.unitPrice, l.forStock])).toEqual([["ROD — Rod", "5", "bar", "23.5", "0.8333"]]);
    expect(rodPo.lines[0].forJobs.map((j) => [j.label, j.quantity])).toEqual([["J-1002", "2.0833"], ["J-1001", "2.0833"]]);
    expect((await getPurchaseOrder(ctx, pos[1].id)).lines.map((l) => [l.description, l.unitPrice])).toEqual([["Saw blade 14 in", "60"]]);
    // The jobs' rod is now on order, no longer waiting.
    expect((await listRequirements(ctx)).filter((r) => r.description.startsWith("ROD"))).toEqual([]);
    view = await getRfq(ctx, rfq.id);
    expect(view.status).toBe("CLOSED");
    expect(view.lines.map((l) => l.po?.label)).toEqual(["PO-1001", "PO-1002"]);
    await expect(createPosFromRfq(ctx, rfq.id)).rejects.toThrow("finished");

    // Taking the line off the PO lets it be ordered again.
    await removePoLine(ctx, (await getPurchaseOrder(ctx, pos[1].id)).lines[0].id);
    view = await getRfq(ctx, rfq.id);
    expect([view.status, view.lines[1].po]).toEqual(["SENT", null]);
    expect((await createPosFromRfq(ctx, rfq.id)).map((p) => p.label)).toEqual(["PO-1003"]);
    expect((await listRfqs(ctx, { search: "saw" })).map((r) => [r.label, r.status])).toEqual([["RFQ-1001", "CLOSED"]]);
    expect((await listRfqs(ctx, { status: "OPEN" }))).toEqual([]);
  });

  it("removing a supplier clears its prices and choices; lines without a price wait; cancel", async () => {
    const { ctx, steel, metals } = await shop();
    const rfq = await createRfq(ctx, { supplierId: steel.id });
    await addRfqSupplier(ctx, rfq.id, metals.id);
    await addRfqQuickLine(ctx, rfq.id, { description: "Heat treat 20 pcs", quantity: "1", unit: "lot" });
    await addRfqQuickLine(ctx, rfq.id, { description: "Anodize", quantity: "20" });
    await setRfqStatus(ctx, rfq.id, "SENT");
    let view = await getRfq(ctx, rfq.id);
    const [sSteel, sMetals] = view.suppliers.map((s) => s.id);
    await expect(createPosFromRfq(ctx, rfq.id)).rejects.toThrow("No line has a price");
    await saveSupplierPrices(ctx, rfq.id, sMetals, [{ lineId: view.lines[0].id, unitPrice: "150" }]);
    await awardRfqLine(ctx, view.lines[0].id, sMetals);
    await removeRfqSupplier(ctx, rfq.id, sMetals);
    view = await getRfq(ctx, rfq.id);
    expect([view.suppliers.length, view.lines[0].awardedSupplierId, view.lines[0].quotes]).toEqual([1, null, {}]);
    await saveSupplierPrices(ctx, rfq.id, sSteel, [{ lineId: view.lines[0].id, unitPrice: "140" }]);
    const pos = await createPosFromRfq(ctx, rfq.id);
    expect(pos.length).toBe(1);
    expect((await getRfq(ctx, rfq.id)).status).toBe("SENT"); // Anodize still has no price
    await setRfqStatus(ctx, rfq.id, "CANCELLED");
    await expect(saveSupplierPrices(ctx, rfq.id, sSteel, [])).rejects.toThrow("finished");
  });

  it("another company can't see or change a company's RFQs", async () => {
    const a = await shop("A");
    const b = await shop("B");
    const rfq = await createRfq(a.ctx, { supplierId: a.steel.id });
    await expect(getRfq(b.ctx, rfq.id)).rejects.toThrow(UserFacingError);
    await expect(addRfqQuickLine(b.ctx, rfq.id, { description: "x", quantity: "1" })).rejects.toThrow(UserFacingError);
    await expect(addRfqSupplier(a.ctx, rfq.id, b.steel.id)).rejects.toThrow("Supplier not found");
    const mine = await createRfq(b.ctx, {});
    await expect(addRfqRequirements(b.ctx, mine.id, [a.reqs[0].id])).rejects.toThrow("no longer open");
    expect(await listRfqs(b.ctx)).toHaveLength(1);
    await expect(listRfqs({ ...a.ctx, role: "SHOP_FLOOR" })).rejects.toThrow();
  });
});
