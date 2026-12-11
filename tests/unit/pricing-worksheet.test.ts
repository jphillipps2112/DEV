import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db/client";
import { createCustomer } from "@/server/services/customers";
import { createPart } from "@/server/services/parts";
import { createWorkCenter, getWorkCenter, updateWorkCenter } from "@/server/services/work-centers";
import {
  addLine, addOperation, addOutsideService, addQuantity, createQuote, getQuote, previewLineWorksheet, refreshLineCostRates,
  saveLineWorksheet, setQuantityOverride, setQuoteStatus, updateLineCosts, worksheetInputFromForm, type WorksheetInput,
} from "@/server/services/quotes";
import { UserFacingError } from "@/server/services/errors";
import { makeCompany, resetDb } from "./helpers";

beforeEach(resetDb);

// Same costs as the hand-worked example in quote-pricing.test.ts: Mill billing $95/h, labor $30/h, machine $40/h;
// Deburr billing $40/h, labor $25/h, no machine rate; burden 20%; material $12.3456/pc; Anodize $2.25/pc + $75.
async function shop(name = "A") {
  const ctx = await makeCompany(name);
  await db.company.update({ where: { id: ctx.companyId }, data: { laborBurdenPercent: "20" } });
  const customer = await createCustomer(ctx, { name: `${name} Customer`, paymentTerms: "NET_30" });
  const part = await createPart(ctx, { customerId: customer.id, partNumber: "VB-1", revision: "A", description: "Valve body" });
  const mill = await createWorkCenter(ctx, { name: "Mill", hourlyRate: "95", machineRate: "40", laborCostRate: "30" });
  const deburr = await createWorkCenter(ctx, { name: "Deburr", hourlyRate: "40", laborCostRate: "25" });
  const quote = await createQuote(ctx, customer.id);
  const line = await addLine(ctx, quote.id, part.id);
  await updateLineCosts(ctx, line.id, { materialCostPerPiece: "12.3456" });
  await addOperation(ctx, line.id, { workCenterId: mill.id, setupHours: "1.5", runMinutesPerPiece: "6" });
  await addOperation(ctx, line.id, { workCenterId: deburr.id, setupHours: "", runMinutesPerPiece: "1.5" });
  await addOutsideService(ctx, line.id, { description: "Anodize", costPerPiece: "2.25", lotCharge: "75" });
  await addQuantity(ctx, line.id, { quantity: "10" });
  return { ctx, quote, line, mill, deburr };
}

const costPlus: WorksheetInput = {
  pricingMethod: "COST_PLUS", markupInHouse: "25", markupLabor: "50", markupBurden: "0", markupMachine: "30", markupMaterial: "10", markupOutside: "15",
};

describe("pricing worksheet", () => {
  it("work centers keep a standard labor cost; it can be cleared", async () => {
    const s = await shop();
    expect((await getWorkCenter(s.ctx, s.mill.id)).laborCostRate).toBe("30.00");
    await updateWorkCenter(s.ctx, s.mill.id, { name: "Mill", hourlyRate: "95", laborCostRate: "" });
    expect((await getWorkCenter(s.ctx, s.mill.id)).laborCostRate).toBeNull();
    await expect(updateWorkCenter(s.ctx, s.mill.id, { name: "Mill", hourlyRate: "95", laborCostRate: "abc" })).rejects.toThrow();
  });

  it("previews what-ifs without saving, then saves them to the line", async () => {
    const s = await shop();
    const p = await previewLineWorksheet(s.ctx, s.line.id, costPlus, 50);
    expect(p.sheets.map((x) => [x.quantity, x.onQuote])).toEqual([[10, true], [50, false]]);
    expect(p.sheets[0]).toMatchObject({ cost: "418.46", calculatedUnitPrice: "51.61", stepsWithoutLaborCost: 0 });
    // nothing saved yet: the quote still prices with the Billing rate method at 25% on everything
    let [line] = (await getQuote(s.ctx, s.quote.id)).lines;
    expect(line.pricingMethod).toBe("BILLING_RATE");
    expect(line.quantities[0].price.unitPrice).toBe("58.56");

    await saveLineWorksheet(s.ctx, s.line.id, costPlus);
    [line] = (await getQuote(s.ctx, s.quote.id)).lines;
    expect(line.pricingMethod).toBe("COST_PLUS");
    expect(line.markups).toMatchObject({ markupLabor: "50", markupMachine: "30" });
    expect(line.quantities[0].price).toMatchObject({ unitPrice: "51.61", total: "516.10", cost: "418.46", marginPercent: "18.9" });
  });

  it("a typed margin becomes the markup that gives it", async () => {
    const s = await shop();
    const input = worksheetInputFromForm((k) => ({ ...costPlus, markupMaterialMargin: "20", markupOutsideMargin: "30" } as Record<string, string>)[k]);
    expect(input).toMatchObject({ markupMaterial: "25", markupOutside: "42.8571" });
    const p = await previewLineWorksheet(s.ctx, s.line.id, input);
    const material = p.sheets[0].rows.find((r) => r.key === "material")!;
    expect(material.marginPercent).toBe("20.0");
    expect(() => worksheetInputFromForm((k) => ({ ...costPlus, markupLaborMargin: "100" } as Record<string, string>)[k])).toThrow(UserFacingError);
  });

  it("can replace typed prices with the worksheet's", async () => {
    const s = await shop();
    const qty = (await getQuote(s.ctx, s.quote.id)).lines[0].quantities[0];
    await setQuantityOverride(s.ctx, qty.id, "60");
    expect((await previewLineWorksheet(s.ctx, s.line.id, costPlus)).sheets[0].typedPrice).toBe("60.00");
    await saveLineWorksheet(s.ctx, s.line.id, costPlus);
    expect((await getQuote(s.ctx, s.quote.id)).lines[0].quantities[0].price.unitPrice).toBe("60.00"); // typed price kept
    await saveLineWorksheet(s.ctx, s.line.id, costPlus, { clearTypedPrices: true });
    expect((await getQuote(s.ctx, s.quote.id)).lines[0].quantities[0].price).toMatchObject({ unitPrice: "51.61", overridden: false });
  });

  it("steps keep the cost rates they were added with until the line's cost rates are updated", async () => {
    const s = await shop();
    await updateWorkCenter(s.ctx, s.deburr.id, { name: "Deburr", hourlyRate: "40", laborCostRate: "35", machineRate: "10" });
    await db.company.update({ where: { id: s.ctx.companyId }, data: { laborBurdenPercent: "30" } });
    let w = (await previewLineWorksheet(s.ctx, s.line.id, costPlus)).sheets[0];
    expect(w.cost).toBe("418.46"); // unchanged
    await refreshLineCostRates(s.ctx, s.line.id);
    w = (await previewLineWorksheet(s.ctx, s.line.id, costPlus)).sheets[0];
    // Mill 2.5 h: labor 75, burden 22.50, machine 100; Deburr 0.25 h: labor 8.75, burden 2.625, machine 2.50
    // labor 83.75 + burden 25.125 + machine 102.50 + material 123.456 + outside 97.50 = 432.331
    expect(w.cost).toBe("432.33");
    expect((await previewLineWorksheet(s.ctx, s.line.id, costPlus)).burdenPercent).toBe("30");
  });

  it("a step on a work center with no labor cost is flagged and costed at its billing rate", async () => {
    const s = await shop();
    const lathe = await createWorkCenter(s.ctx, { name: "Lathe", hourlyRate: "80" });
    await addOperation(s.ctx, s.line.id, { workCenterId: lathe.id, setupHours: "1", runMinutesPerPiece: "" });
    const w = (await previewLineWorksheet(s.ctx, s.line.id, costPlus)).sheets[0];
    expect(w.stepsWithoutLaborCost).toBe(1);
    expect(w.rows.find((r) => r.key === "labor")!.cost).toBe("161.25"); // 81.25 + 80 (1 h at the billing rate)
  });

  it("sent quotes can be looked at but not changed; other companies can't see it", async () => {
    const s = await shop();
    await setQuoteStatus(s.ctx, s.quote.id, "SENT");
    expect((await previewLineWorksheet(s.ctx, s.line.id, costPlus)).editable).toBe(false);
    await expect(saveLineWorksheet(s.ctx, s.line.id, costPlus)).rejects.toThrow("Only draft quotes");
    await expect(refreshLineCostRates(s.ctx, s.line.id)).rejects.toThrow("Only draft quotes");
    const other = await makeCompany("B");
    await expect(previewLineWorksheet(other, s.line.id, costPlus)).rejects.toThrow(UserFacingError);
    await expect(saveLineWorksheet(other, s.line.id, costPlus)).rejects.toThrow(UserFacingError);
    await expect(refreshLineCostRates(other, s.line.id)).rejects.toThrow(UserFacingError);
  });

  it("refuses bad settings", async () => {
    const s = await shop();
    await expect(saveLineWorksheet(s.ctx, s.line.id, { ...costPlus, markupLabor: "-5" })).rejects.toThrow();
    await expect(saveLineWorksheet(s.ctx, s.line.id, { ...costPlus, pricingMethod: "GUESS" as never })).rejects.toThrow();
  });
});
