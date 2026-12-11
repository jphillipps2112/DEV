import { beforeEach, describe, expect, it } from "vitest";
import { createCustomer } from "@/server/services/customers";
import { createPart, getPart } from "@/server/services/parts";
import { createSupplier, getSupplier, listSuppliers, setSupplierActive, updateSupplier } from "@/server/services/suppliers";
import {
  addPoLine, cancelPurchaseOrder, closeShort, createPurchaseOrder, getPurchaseOrder, listPurchaseOrders, markOrdered,
  receivePoLine, removePoLine, reopenAsDraft, updatePoLine,
} from "@/server/services/purchasing";
import { getPartStock } from "@/server/services/inventory";
import { cancelJob, createJob } from "@/server/services/jobs";
import { ForbiddenError } from "@/server/auth/permissions";
import { UserFacingError } from "@/server/services/errors";
import { makeCompany, resetDb } from "./helpers";

beforeEach(resetDb);

async function shop(name = "A") {
  const ctx = { ...(await makeCompany(name)), userName: "Pat" };
  const supplier = await createSupplier(ctx, { name: `${name} Steel Supply`, contactName: "Lee", email: "lee@example.com" });
  const bar = await createPart(ctx, {
    type: "PURCHASED", partNumber: "BAR-1", description: "1 in bar", stockUnit: "in", buyUnit: "bar", buyToStockFactor: "144", unitCost: "86.40",
  });
  return { ctx, supplier, bar };
}

describe("suppliers", () => {
  it("are added, changed and archived; names are unique per company", async () => {
    const { ctx, supplier } = await shop();
    await updateSupplier(ctx, supplier.id, { name: "A Steel Supply", phone: "555-0100", paymentTerms: "NET_45" });
    expect((await getSupplier(ctx, supplier.id)).paymentTerms).toBe("NET_45");
    await expect(createSupplier(ctx, { name: "A Steel Supply" })).rejects.toThrow("already exists");
    await setSupplierActive(ctx, supplier.id, false);
    expect(await listSuppliers(ctx)).toHaveLength(0);
    await expect(createPurchaseOrder(ctx, { supplierId: supplier.id })).rejects.toThrow("archived");
    await expect(listSuppliers({ ...ctx, role: "SHOP_FLOOR" })).rejects.toThrow(ForbiddenError);
  });
});

describe("purchase orders", () => {
  it("draft → ordered → partly received → received, with lots, prices and stock", async () => {
    const { ctx, supplier, bar } = await shop();
    const po = await createPurchaseOrder(ctx, { supplierId: supplier.id, dueDate: "2027-02-01", notes: "Cut to 12 ft" });
    expect((await getPurchaseOrder(ctx, po.id)).label).toBe("PO-1001");

    // Part line: in bars at the part's cost; typed line: tooling
    const l1 = await addPoLine(ctx, po.id, { partId: bar.id, quantity: "5" });
    const l2 = await addPoLine(ctx, po.id, { description: "1/2 in end mill", quantity: "2", unit: "ea", unitPrice: "38.50" });
    await expect(addPoLine(ctx, po.id, { description: "No price", quantity: "1" })).rejects.toThrow();
    let v = await getPurchaseOrder(ctx, po.id);
    expect(v.lines.map((l) => [l.description, l.quantity, l.unit, l.unitPrice, l.total, l.stockPerUnit])).toEqual([
      ["BAR-1 — 1 in bar", "5", "bar", "86.4", "432.00", "144 in"],
      ["1/2 in end mill", "2", "ea", "38.5", "77.00", null],
    ]);
    expect(v.total).toBe("509.00");

    await updatePoLine(ctx, l1.id, { quantity: "4", unitPrice: "90" });
    // Grid edits: a line's own due date (blank clears it, left out keeps it); typed lines' description
    await updatePoLine(ctx, l2.id, { quantity: "2", unitPrice: "38.50", dueDate: "2027-01-15", description: "1/2 in carbide end mill" });
    await updatePoLine(ctx, l2.id, { quantity: "3", unitPrice: "38.50" });
    v = await getPurchaseOrder(ctx, po.id);
    expect([v.lines[1].description, v.lines[1].quantity, v.lines[1].dueDate?.toISOString().slice(0, 10)]).toEqual(["1/2 in carbide end mill", "3", "2027-01-15"]);
    await updatePoLine(ctx, l2.id, { quantity: "2", unitPrice: "38.50", dueDate: "" });
    expect((await getPurchaseOrder(ctx, po.id)).lines[1].dueDate).toBeNull();
    await expect(updatePoLine(ctx, l1.id, { quantity: "4", unitPrice: "90", description: "Other" })).rejects.toThrow("comes from the part");
    await expect(updatePoLine(ctx, l2.id, { quantity: "2", unitPrice: "38.50", dueDate: "2027-13-40" })).rejects.toThrow();
    await expect(receivePoLine(ctx, l1.id, { quantity: "1" })).rejects.toThrow("Mark the order as ordered");
    await markOrdered(ctx, po.id);
    await expect(updatePoLine(ctx, l1.id, { quantity: "5", unitPrice: "90" })).rejects.toThrow("Only draft");

    // 3 bars arrive (heat 4471) at the PO price: 432 in at 90/144 = $0.625/in
    await receivePoLine(ctx, l1.id, { quantity: "3", lotNumber: "HEAT 4471", certNote: "MTR 1" });
    v = await getPurchaseOrder(ctx, po.id);
    expect(v.status).toBe("PARTIAL");
    expect([v.lines[0].received, v.lines[0].remaining]).toEqual(["3", "1"]);
    let s = await getPartStock(ctx, bar.id);
    expect([s.onHand, s.value, s.lots[0].lotNumber, s.lots[0].unitCost]).toEqual(["432", "270.00", "HEAT 4471", "0.625"]);
    expect(s.moves[0].note).toBe("PO-1001");
    // The part's cost is now the latest price paid
    expect((await getPart(ctx, bar.id)).unitCost?.toString()).toBe("90");

    // Last bar at an invoice price of $93.60 (heat 5120); the end mills (not stocked)
    await receivePoLine(ctx, l1.id, { quantity: "1", unitPrice: "93.60", lotNumber: "HEAT 5120" });
    await receivePoLine(ctx, l2.id, { quantity: "2" });
    v = await getPurchaseOrder(ctx, po.id);
    expect(v.status).toBe("RECEIVED");
    expect(v.lines[0].receipts.map((r) => [r.quantity, r.unitPrice, r.lotNumber, r.byName])).toEqual([["3", "90", "HEAT 4471", "Pat"], ["1", "93.6", "HEAT 5120", "Pat"]]);
    s = await getPartStock(ctx, bar.id);
    // average: (432 × 0.625 + 144 × 0.65) ÷ 576 = (270 + 93.60) ÷ 576 = 0.63125
    expect([s.onHand, s.unitCost, s.value]).toEqual(["576", "0.63125", "363.60"]);
    await expect(receivePoLine(ctx, l2.id, { quantity: "1" })).rejects.toThrow("finished");
  });

  it("drafts can lose lines; ordered can go back to draft; cancel and close short", async () => {
    const { ctx, supplier, bar } = await shop();
    const po = await createPurchaseOrder(ctx, { supplierId: supplier.id });
    await expect(markOrdered(ctx, po.id)).rejects.toThrow("at least one line");
    const l = await addPoLine(ctx, po.id, { partId: bar.id, quantity: "2" });
    await removePoLine(ctx, l.id);
    const l2 = await addPoLine(ctx, po.id, { partId: bar.id, quantity: "2" });
    await markOrdered(ctx, po.id);
    await reopenAsDraft(ctx, po.id);
    await markOrdered(ctx, po.id);
    await receivePoLine(ctx, l2.id, { quantity: "1" });
    await expect(cancelPurchaseOrder(ctx, po.id)).rejects.toThrow("close it short");
    await expect(reopenAsDraft(ctx, po.id)).rejects.toThrow();
    await closeShort(ctx, po.id);
    expect((await getPurchaseOrder(ctx, po.id)).status).toBe("CLOSED");

    const po2 = await createPurchaseOrder(ctx, { supplierId: supplier.id });
    await cancelPurchaseOrder(ctx, po2.id);
    expect((await listPurchaseOrders(ctx, { status: "OPEN" })).map((p) => p.number)).toEqual([]);
    expect((await listPurchaseOrders(ctx, { search: "1002" })).map((p) => p.status)).toEqual(["CANCELLED"]);
  });

  it("a line can be bought for an open job", async () => {
    const { ctx, supplier } = await shop();
    const customer = await createCustomer(ctx, { name: "Cust", paymentTerms: "NET_30" });
    const job = await createJob(ctx, { customerId: customer.id, freeformDescription: "Weldment", quantity: "1", unitPrice: "500", dueDate: "2027-03-01" });
    const po = await createPurchaseOrder(ctx, { supplierId: supplier.id });
    await addPoLine(ctx, po.id, { description: "Laser-cut blanks", quantity: "4", unit: "ea", unitPrice: "12", jobId: job.id });
    expect((await getPurchaseOrder(ctx, po.id)).lines[0].forJobs.map((j) => [j.label, j.quantity])).toEqual([["J-1001", "4"]]);
    await cancelJob(ctx, job.id);
    await expect(addPoLine(ctx, po.id, { description: "x", quantity: "1", unitPrice: "1", jobId: job.id })).rejects.toThrow("closed");
  });

  it("numbers are per company, and companies never see each other's suppliers or orders", async () => {
    const a = await shop("A");
    const b = await shop("B");
    const poA = await createPurchaseOrder(a.ctx, { supplierId: a.supplier.id });
    const poB = await createPurchaseOrder(b.ctx, { supplierId: b.supplier.id });
    expect([(await getPurchaseOrder(a.ctx, poA.id)).number, (await getPurchaseOrder(b.ctx, poB.id)).number]).toEqual([1001, 1001]);
    await expect(getPurchaseOrder(b.ctx, poA.id)).rejects.toThrow(UserFacingError);
    await expect(getSupplier(b.ctx, a.supplier.id)).rejects.toThrow(UserFacingError);
    await expect(createPurchaseOrder(b.ctx, { supplierId: a.supplier.id })).rejects.toThrow("Supplier not found.");
    // B can't put A's part on its PO, or add to A's PO
    await expect(addPoLine(b.ctx, poB.id, { partId: a.bar.id, quantity: "1" })).rejects.toThrow("Part not found.");
    await expect(addPoLine(b.ctx, poA.id, { partId: b.bar.id, quantity: "1" })).rejects.toThrow(UserFacingError);
    const line = await addPoLine(a.ctx, poA.id, { partId: a.bar.id, quantity: "1" });
    await markOrdered(a.ctx, poA.id);
    await expect(receivePoLine(b.ctx, line.id, { quantity: "1" })).rejects.toThrow(UserFacingError);
    expect((await listPurchaseOrders(b.ctx)).map((p) => p.id)).toEqual([poB.id]);
  });
});
