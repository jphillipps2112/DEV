import { beforeEach, describe, expect, it } from "vitest";
import { createCustomer } from "@/server/services/customers";
import { createPart } from "@/server/services/parts";
import { createSupplier } from "@/server/services/suppliers";
import { addFreeformLine, addOutsideService, addQuantity, createQuote, getQuote, setQuoteStatus } from "@/server/services/quotes";
import { addQuoteMaterial } from "@/server/services/quote-materials";
import {
  askSuppliersFromQuote, createPosFromRfq, getRfq, quoteRowForRfq, rfqsForQuote, saveSupplierPrices, setRfqStatus, usePriceOnQuote, awardRfqLine,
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
  return { ctx, quote, line, material, outside, steel, metals };
}

describe("RFQs from quotes", () => {
  it("asks suppliers for a quote's material and heat treat, brings the chosen prices back onto the quote", async () => {
    const { ctx, quote, material, outside, steel, metals } = await shop();
    // Suggested: for the largest quantity, 250 ft → 21 bars; the heat treat per piece.
    const row = await quoteRowForRfq(ctx, "material", material.id);
    expect([row.description, row.quantity.toString(), row.unit, row.note]).toEqual(["ROD — Rod", "21", "bar", "For quote Q-1001: 10, 100 pcs"]);
    await expect(askSuppliersFromQuote(ctx, "material", material.id, { quantity: "21" })).rejects.toThrow("Tick at least one supplier");

    const rfq = await askSuppliersFromQuote(ctx, "material", material.id, { quantity: "21", supplierIds: [steel.id, metals.id], respondBy: "2099-01-10" });
    expect(rfq.label).toBe("RFQ-1001");
    // The heat treat goes onto the same draft RFQ.
    await askSuppliersFromQuote(ctx, "outside", outside.id, { rfqId: rfq.id, quantity: "100", supplierIds: [steel.id] });
    const view = await getRfq(ctx, rfq.id);
    expect(view.suppliers).toHaveLength(2);
    expect(view.lines.map((l) => [l.description, l.quantity, l.unit, l.forQuote?.label, l.forQuote?.what])).toEqual([
      ["ROD — Rod", "21", "bar", "Q-1001", "material"],
      ["Heat treat", "100", "ea", "Q-1001", "outside service"],
    ]);
    expect((await rfqsForQuote(ctx, quote.id)).get(material.id)?.[0]).toMatchObject({ label: "RFQ-1001", status: "DRAFT", asked: 2, priced: 0, best: null });

    await setRfqStatus(ctx, rfq.id, "SENT");
    const [sSteel, sMetals] = view.suppliers.map((s) => s.id);
    const [rodLine, heatLine] = view.lines.map((l) => l.id);
    await expect(usePriceOnQuote(ctx, rodLine)).rejects.toThrow("No supplier has given a price");
    await saveSupplierPrices(ctx, rfq.id, sSteel, [{ lineId: rodLine, unitPrice: "24" }, { lineId: heatLine, unitPrice: "3.5", leadDays: "7" }]);
    await saveSupplierPrices(ctx, rfq.id, sMetals, [{ lineId: rodLine, unitPrice: "22.80", leadDays: "3" }]);
    const best = (await rfqsForQuote(ctx, quote.id)).get(material.id)![0].best;
    expect(best).toEqual({ supplier: "A Metals Inc", price: "22.8", perQuoteUnit: "1.9", unit: "bar", leadDays: 3 });

    // Lowest price per bar ÷ 12 ft = $1.90/ft onto the material; the heat treat's price and vendor onto the service.
    expect(await usePriceOnQuote(ctx, rodLine)).toMatchObject({ supplier: "A Metals Inc", price: "1.9" });
    expect(await usePriceOnQuote(ctx, heatLine)).toMatchObject({ supplier: "A Steel Co", price: "3.5" });
    let q = await getQuote(ctx, quote.id);
    expect(q.lines[0].materials[0].unitCost).toBe("1.9");
    expect(q.lines[0].materialCostPerPiece).toBe("4.75");
    expect([q.lines[0].outside[0].vendor, q.lines[0].outside[0].costPerPiece.toString(), q.lines[0].outside[0].lotCharge.toString()]).toEqual(["A Steel Co", "3.5", "50.00"]);
    // Picking the other supplier and using it again.
    await awardRfqLine(ctx, rodLine, sSteel);
    await usePriceOnQuote(ctx, rodLine);
    q = await getQuote(ctx, quote.id);
    expect(q.lines[0].materials[0].unitCost).toBe("2");

    // Estimating prices are never ordered; the RFQ is closed by hand.
    await expect(createPosFromRfq(ctx, rfq.id)).rejects.toThrow("price for a quote");
    await setRfqStatus(ctx, rfq.id, "CLOSED");
    expect((await getRfq(ctx, rfq.id)).status).toBe("CLOSED");
    await setRfqStatus(ctx, rfq.id, "SENT");

    // Once the quote has gone out it can't be changed, so neither asking nor using a price works.
    await setQuoteStatus(ctx, quote.id, "SENT");
    await expect(usePriceOnQuote(ctx, rodLine)).rejects.toThrow("Only draft quotes");
    await expect(askSuppliersFromQuote(ctx, "outside", outside.id, { quantity: "1", supplierIds: [steel.id] })).rejects.toThrow("Only draft quotes");
  });

  it("another company can't ask from, or price, a company's quote", async () => {
    const a = await shop("A");
    const b = await shop("B");
    await expect(quoteRowForRfq(b.ctx, "material", a.material.id)).rejects.toThrow(UserFacingError);
    await expect(askSuppliersFromQuote(b.ctx, "outside", a.outside.id, { quantity: "1", supplierIds: [b.steel.id] })).rejects.toThrow(UserFacingError);
    await expect(askSuppliersFromQuote(a.ctx, "material", a.material.id, { quantity: "1", supplierIds: [b.steel.id] })).rejects.toThrow("Supplier not found");
    const rfq = await askSuppliersFromQuote(a.ctx, "material", a.material.id, { quantity: "1", supplierIds: [a.steel.id] });
    const line = (await getRfq(a.ctx, rfq.id)).lines[0].id;
    await expect(usePriceOnQuote(b.ctx, line)).rejects.toThrow("Line not found");
    await expect(askSuppliersFromQuote(b.ctx, "material", b.material.id, { rfqId: rfq.id, quantity: "1" })).rejects.toThrow("RFQ not found");
    expect((await rfqsForQuote(b.ctx, a.quote.id)).size).toBe(0);
  });
});
