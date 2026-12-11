import { beforeEach, describe, expect, it } from "vitest";
import { createCustomer } from "@/server/services/customers";
import { createPart } from "@/server/services/parts";
import { createWorkCenter } from "@/server/services/work-centers";
import { addPartOperation } from "@/server/services/bom";
import {
  createMiscCharge, listMiscCharges, setMiscChargeActive, updateMiscCharge, chargesForJob,
} from "@/server/services/misc-charges";
import {
  addLine, addQuantity, addQuoteLineCharge, createQuote, getQuote, removeQuoteLineCharge, setQuoteStatus,
  updateQuoteLineCharge,
} from "@/server/services/quotes";
import {
  addSalesOrderLine, addSalesOrderLineCharge, createSalesOrder, createSalesOrderFromQuote, getSalesOrder, releaseLine,
  removeSalesOrderLineCharge, updateSalesOrderLineCharge,
} from "@/server/services/sales-orders";
import { cancelJob } from "@/server/services/jobs";
import { jobCostReport } from "@/server/services/job-cost-report";
import { ForbiddenError } from "@/server/auth/permissions";
import { makeCompany, resetDb } from "./helpers";

beforeEach(resetDb);

async function shop(name = "A") {
  const ctx = { ...(await makeCompany(name)), userName: "Pat", timeZone: "UTC" };
  const customer = await createCustomer(ctx, { name: `${name} Hydraulics`, paymentTerms: "NET_30" });
  const mill = await createWorkCenter(ctx, { name: "Mill", hourlyRate: "95" });
  const part = await createPart(ctx, { customerId: customer.id, partNumber: "VB-1", revision: "A", description: "Valve body" });
  await addPartOperation(ctx, part.id, { kind: "WORK_CENTER", workCenterId: mill.id, setupHours: "1", runMinutesPerPiece: "6" });
  const tooling = await createMiscCharge(ctx, { name: "One-time tooling", defaultAmount: "250" });
  const handling = await createMiscCharge(ctx, { name: "Handling fee", defaultAmount: "35" });
  return { ctx, customer, part, tooling, handling };
}

describe("the company's list of charges", () => {
  it("adds, changes and stops using charges; only Admins change it", async () => {
    const s = await shop();
    await expect(createMiscCharge(s.ctx, { name: "Handling fee", defaultAmount: "1" })).rejects.toThrow("already exists");
    await updateMiscCharge(s.ctx, s.handling.id, { name: "Handling", defaultAmount: "40.50" });
    await setMiscChargeActive(s.ctx, s.tooling.id, false);
    expect(await listMiscCharges(s.ctx)).toEqual([{ id: s.handling.id, name: "Handling", defaultAmount: "40.50", active: true }]);
    expect((await listMiscCharges(s.ctx, { includeInactive: true })).length).toBe(2);
    await expect(createMiscCharge({ ...s.ctx, role: "OFFICE" }, { name: "X", defaultAmount: "1" })).rejects.toThrow(ForbiddenError);
    expect((await listMiscCharges({ ...s.ctx, role: "OFFICE" })).length).toBe(1);
    await expect(listMiscCharges({ ...s.ctx, role: "SHOP_FLOOR" })).rejects.toThrow(ForbiddenError);
  });
});

describe("charges on quote and order lines", () => {
  it("a quote line takes several charges (from the list or typed), flat whatever the quantity, copied to the order", async () => {
    const s = await shop();
    const quote = await createQuote(s.ctx, s.customer.id);
    const line = await addLine(s.ctx, quote.id, s.part.id);
    await addQuantity(s.ctx, line.id, { quantity: "10" });
    await addQuantity(s.ctx, line.id, { quantity: "100" });
    await addQuoteLineCharge(s.ctx, line.id, { miscChargeId: s.tooling.id }); // usual amount
    const h = await addQuoteLineCharge(s.ctx, line.id, { miscChargeId: s.handling.id, amount: "20" }); // changed amount
    await addQuoteLineCharge(s.ctx, line.id, { description: "Fixture", amount: "$1,200.00" }); // typed in
    await expect(addQuoteLineCharge(s.ctx, line.id, {})).rejects.toThrow("Choose a charge");
    await expect(addQuoteLineCharge(s.ctx, line.id, { description: "Bad", amount: "abc" })).rejects.toThrow("dollar amount");

    let q = await getQuote(s.ctx, quote.id);
    expect(q.lines[0].charges.map((c) => [c.description, c.amount])).toEqual([
      ["One-time tooling", "250.00"], ["Handling fee", "20.00"], ["Fixture", "1200.00"],
    ]);
    expect(q.lines[0].chargesTotal).toBe("1470.00");
    // The piece price doesn't change with charges: 1 h + 6 min × 10 = 2 h × $95 = $190 × 1.25 ÷ 10 = $23.75
    expect(q.lines[0].quantities[0].price.unitPrice).toBe("23.75");

    await updateQuoteLineCharge(s.ctx, h.id, { description: "Handling fee", amount: "35" });
    const fixture = q.lines[0].charges[2];
    await removeQuoteLineCharge(s.ctx, fixture.id);
    // Changing the company list later doesn't change the quote.
    await updateMiscCharge(s.ctx, s.tooling.id, { name: "Tooling", defaultAmount: "999" });
    q = await getQuote(s.ctx, quote.id);
    expect(q.lines[0].charges.map((c) => [c.description, c.amount])).toEqual([["One-time tooling", "250.00"], ["Handling fee", "35.00"]]);

    await setQuoteStatus(s.ctx, quote.id, "SENT");
    await expect(addQuoteLineCharge(s.ctx, line.id, { miscChargeId: s.handling.id })).rejects.toThrow("Only draft quotes");
    await setQuoteStatus(s.ctx, quote.id, "WON");

    const { order, jobs } = await createSalesOrderFromQuote(s.ctx, quote.id, { lines: [{ lineId: line.id, quantity: "10", dueDate: "2099-05-10" }] });
    const o = await getSalesOrder(s.ctx, order.id);
    expect(o.lines[0]).toMatchObject({ partsTotal: "237.50", chargesTotal: "285.00", total: "522.50" });
    expect(o.total).toBe("522.50");

    // The job's revenue includes the order line's charges.
    const r = await jobCostReport(s.ctx, jobs[0].id);
    expect(r.revenue.orderValue).toBe("522.50");
    expect(r.revenue.chargesTotal).toBe("285.00");
  });

  it("order lines take, change and lose charges; charges count once, on the line's first live job", async () => {
    const s = await shop();
    const so = await createSalesOrder(s.ctx, { customerId: s.customer.id });
    const line = await addSalesOrderLine(s.ctx, so.id, { partId: s.part.id, quantity: "100", unitPrice: "10" });
    const c = await addSalesOrderLineCharge(s.ctx, line.id, { miscChargeId: s.tooling.id });
    await addSalesOrderLineCharge(s.ctx, line.id, { miscChargeId: s.handling.id });
    await updateSalesOrderLineCharge(s.ctx, c.id, { description: "Tooling (soft jaws)", amount: "300" });
    let o = await getSalesOrder(s.ctx, so.id);
    expect(o.lines[0].charges.map((x) => [x.description, x.amount])).toEqual([["Tooling (soft jaws)", "300.00"], ["Handling fee", "35.00"]]);
    expect(o.total).toBe("1335.00");

    const j1 = await releaseLine(s.ctx, line.id, { quantity: "50", dueDate: "2099-03-10" });
    const j2 = await releaseLine(s.ctx, line.id, { quantity: "50", dueDate: "2099-03-20" });
    expect((await chargesForJob(s.ctx, j1.id)).chargesTotal).toBe("335.00");
    expect((await chargesForJob(s.ctx, j2.id)).chargesTotal).toBe("0.00");
    await cancelJob(s.ctx, j1.id);
    expect((await chargesForJob(s.ctx, j2.id)).chargesTotal).toBe("335.00");

    await removeSalesOrderLineCharge(s.ctx, c.id);
    o = await getSalesOrder(s.ctx, so.id);
    expect(o.lines[0].chargesTotal).toBe("35.00");
  });

  it("refuses charges no longer used and other companies' charges and lines", async () => {
    const a = await shop("A");
    const b = await shop("B");
    const so = await createSalesOrder(a.ctx, { customerId: a.customer.id });
    const line = await addSalesOrderLine(a.ctx, so.id, { partId: a.part.id, quantity: "1", unitPrice: "10" });
    await setMiscChargeActive(a.ctx, a.handling.id, false);
    await expect(addSalesOrderLineCharge(a.ctx, line.id, { miscChargeId: a.handling.id })).rejects.toThrow("no longer used");
    await expect(addSalesOrderLineCharge(a.ctx, line.id, { miscChargeId: b.tooling.id })).rejects.toThrow("Choose a charge");
    await expect(addSalesOrderLineCharge(b.ctx, line.id, { miscChargeId: b.tooling.id })).rejects.toThrow("not found");
    const ac = await addSalesOrderLineCharge(a.ctx, line.id, { miscChargeId: a.tooling.id });
    await expect(removeSalesOrderLineCharge(b.ctx, ac.id)).rejects.toThrow("not found");
    expect(await listMiscCharges(b.ctx)).toHaveLength(2);
  });
});
