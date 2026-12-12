import { beforeEach, describe, expect, it } from "vitest";
import { createCustomer } from "@/server/services/customers";
import { createPart } from "@/server/services/parts";
import { createSupplier } from "@/server/services/suppliers";
import { addFreeformLine, addOutsideService, addQuantity, createQuote, getQuote, setQuoteStatus } from "@/server/services/quotes";
import { addQuoteMaterial } from "@/server/services/quote-materials";
import {
  acceptRfq, askSuppliersFromQuote, compareRequest, draftRequests, getRfq, listRfqs, quoteRowForRfq, rfqsForQuote, setRfqStatus, updateRfqLine, putPriceOnQuote,
} from "@/server/services/rfqs";
import { UserFacingError } from "@/server/services/errors";
import { makeCompany, resetDb } from "./helpers";

beforeEach(resetDb);

/** A draft quote for 10 and 100 pieces: 2.5 ft of ROD (12 ft bars) per piece and a heat treat. Two suppliers. */
async function shop(name = "A") {
  const ctx = { ...(await makeCompany(name)), userName: "Robin" };
  const customer = await createCustomer(ctx, { name: `${name} Customer`, paymentTerms: "NET_30" });
  const rod = await createPart(ctx, {
    type: "PURCHASED", partNumber: "ROD", description: "Rod", stockUnit: "ft", buyUnit: "bar", buyToStockFactor: "12", unitCost: "24",
  });
  const quote = await createQuote(ctx, customer.id);
  const line = await addFreeformLine(ctx, quote.id, { freeformDescription: "Pin" });
  await addQuantity(ctx, line.id, { quantity: "10" });
  await addQuantity(ctx, line.id, { quantity: "100" });
  await addQuoteMaterial(ctx, line.id, { partId: rod.id, quantityPer: "2.5" });
  await addOutsideService(ctx, line.id, { description: "Heat treat", vendor: "", costPerPiece: "", lotCharge: "50" });
  const q = await getQuote(ctx, quote.id);
  const material = q.lines[0].materials[0];
  const outside = q.lines[0].outside[0];
  const steel = await createSupplier(ctx, { name: `${name} Steel Co` });
  const metals = await createSupplier(ctx, { name: `${name} Metals Inc` });
  const heatCo = await createSupplier(ctx, { name: `${name} Heat Co` });
  return { ctx, quote, line, material, outside, steel, metals, heatCo };
}

describe("RFQs from quotes", () => {
  it("asks suppliers (an RFQ each) for a quote's material and heat treat; Use or Accept brings the prices onto the quote", async () => {
    const { ctx, quote, material, outside, steel, metals, heatCo } = await shop();
    // Suggested: for the largest quantity, 250 ft → 21 bars; the heat treat per piece.
    const row = await quoteRowForRfq(ctx, "material", material.id);
    expect([row.description, row.quantity.toString(), row.unit, row.note]).toEqual(["ROD — Rod", "21", "bar", "For quote Q-1001: 10, 100 pcs"]);
    await expect(askSuppliersFromQuote(ctx, "material", material.id, { quantity: "21" })).rejects.toThrow("Tick at least one supplier");

    const asked = await askSuppliersFromQuote(ctx, "material", material.id, { quantity: "21", supplierIds: [steel.id, metals.id], respondBy: "2099-01-10" });
    expect(asked.label).toBe("RFQ-1001, RFQ-1002");
    const first = await getRfq(ctx, asked.id);
    expect((await draftRequests(ctx)).map((r) => [r.id, r.label, r.suppliers])).toEqual([[first.requestId, "RFQ-1001, RFQ-1002", ["A Steel Co", "A Metals Inc"]]]);
    // The heat treat goes onto both draft RFQs of that request, and Heat Co gets an RFQ of its own with both lines.
    expect((await askSuppliersFromQuote(ctx, "outside", outside.id, { requestId: first.requestId, quantity: "100", supplierIds: [steel.id, heatCo.id] })).label)
      .toBe("RFQ-1001, RFQ-1002, RFQ-1003");
    const rfqs = await listRfqs(ctx);
    expect(rfqs.map((r) => [r.label, r.supplier, r.lines, r.inRequest])).toEqual([
      ["RFQ-1003", "A Heat Co", 2, 3], ["RFQ-1002", "A Metals Inc", 2, 3], ["RFQ-1001", "A Steel Co", 2, 3],
    ]);
    const [r3, r2, r1] = await Promise.all(rfqs.map((r) => getRfq(ctx, r.id)));
    expect(r1.lines.map((l) => [l.description, l.quantity, l.unit, l.forQuote?.label, l.forQuote?.what])).toEqual([
      ["ROD — Rod", "21", "bar", "Q-1001", "material"],
      ["Heat treat", "100", "ea", "Q-1001", "outside service"],
    ]);
    expect((await rfqsForQuote(ctx, quote.id)).get(material.id)).toEqual([
      expect.objectContaining({ label: "RFQ-1001, RFQ-1002, RFQ-1003", status: "DRAFT", asked: 3, priced: 0, best: null }),
    ]);

    await setRfqStatus(ctx, r1.id, "SENT");
    await setRfqStatus(ctx, r2.id, "SENT");
    await expect(putPriceOnQuote(ctx, r1.lines[0].id)).rejects.toThrow("hasn't given a price");
    await updateRfqLine(ctx, r1.lines[0].id, { unitPrice: "24" });
    await updateRfqLine(ctx, r1.lines[1].id, { unitPrice: "3.5", leadDays: "7" });
    await updateRfqLine(ctx, r2.lines[0].id, { unitPrice: "22.80", leadDays: "3" });
    await updateRfqLine(ctx, r3.lines[1].id, { unitPrice: "3.25", leadDays: "10" });
    const best = (await rfqsForQuote(ctx, quote.id)).get(material.id)![0];
    expect([best.rfqLineId, best.best]).toEqual([r2.lines[0].id, { supplier: "A Metals Inc", price: "22.8", perQuoteUnit: "1.9", unit: "bar", leadDays: 3 }]);
    expect((await compareRequest(ctx, r1.id)).rows.map((r) => [r.description, r.forQuote?.label])).toEqual([["ROD — Rod", "Q-1001"], ["Heat treat", "Q-1001"]]);

    // Lowest price per bar ÷ 12 ft = $1.90/ft onto the material; Steel's heat treat price and vendor onto the service.
    expect(await putPriceOnQuote(ctx, r2.lines[0].id)).toMatchObject({ supplier: "A Metals Inc", price: "1.9" });
    expect(await putPriceOnQuote(ctx, r1.lines[1].id)).toMatchObject({ supplier: "A Steel Co", price: "3.5" });
    let q = await getQuote(ctx, quote.id);
    expect(q.lines[0].materials[0].unitCost).toBe("1.9");
    expect(q.lines[0].materialCostPerPiece).toBe("4.75");
    expect([q.lines[0].outside[0].vendor, q.lines[0].outside[0].costPerPiece.toString(), q.lines[0].outside[0].lotCharge.toString()]).toEqual(["A Steel Co", "3.5", "50.00"]);

    // Accepting Steel's RFQ: no PO (estimating lines are never ordered); its prices go onto the quote; the others aren't chosen.
    const accepted = await acceptRfq(ctx, r1.id);
    expect([accepted.po, accepted.quote?.label, accepted.used, accepted.leftOut]).toEqual([null, "Q-1001", ["ROD — Rod: $2/ft", "Heat treat: $3.5/pc"], []]);
    q = await getQuote(ctx, quote.id);
    expect(q.lines[0].materials[0].unitCost).toBe("2");
    expect((await listRfqs(ctx)).map((r) => r.status)).toEqual(["NOT_CHOSEN", "NOT_CHOSEN", "ACCEPTED"]);
    // The quote row now shows the accepted price, not the lowest.
    expect((await rfqsForQuote(ctx, quote.id)).get(material.id)![0]).toMatchObject({ status: "ACCEPTED", rfqLineId: r1.lines[0].id, best: { supplier: "A Steel Co", perQuoteUnit: "2" } });

    // Once the quote has gone out it can't be changed: asking, Use and Accept leave it alone.
    await setQuoteStatus(ctx, quote.id, "SENT");
    await expect(putPriceOnQuote(ctx, r2.lines[0].id)).rejects.toThrow("Only draft quotes");
    await expect(askSuppliersFromQuote(ctx, "outside", outside.id, { quantity: "1", supplierIds: [steel.id] })).rejects.toThrow("Only draft quotes");
    await setRfqStatus(ctx, r2.id, "SENT"); // reopen Metals
    const late = await acceptRfq(ctx, r2.id);
    expect(late.used).toEqual([]);
    expect(late.leftOut[0]).toBe("Line 20 (Heat treat): no price");
    expect(late.leftOut[1]).toContain("Line 10 (ROD — Rod): Only draft quotes");
  });

  it("another company can't ask from, or price, a company's quote", async () => {
    const a = await shop("A");
    const b = await shop("B");
    await expect(quoteRowForRfq(b.ctx, "material", a.material.id)).rejects.toThrow(UserFacingError);
    await expect(askSuppliersFromQuote(b.ctx, "outside", a.outside.id, { quantity: "1", supplierIds: [b.steel.id] })).rejects.toThrow(UserFacingError);
    await expect(askSuppliersFromQuote(a.ctx, "material", a.material.id, { quantity: "1", supplierIds: [b.steel.id] })).rejects.toThrow("Supplier not found");
    const rfq = await askSuppliersFromQuote(a.ctx, "material", a.material.id, { quantity: "1", supplierIds: [a.steel.id] });
    const view = await getRfq(a.ctx, rfq.id);
    await expect(putPriceOnQuote(b.ctx, view.lines[0].id)).rejects.toThrow("Line not found");
    await expect(askSuppliersFromQuote(b.ctx, "material", b.material.id, { requestId: view.requestId, quantity: "1" })).rejects.toThrow("RFQ not found");
    expect(await draftRequests(b.ctx)).toEqual([]);
    expect((await rfqsForQuote(b.ctx, a.quote.id)).size).toBe(0);
  });
});
