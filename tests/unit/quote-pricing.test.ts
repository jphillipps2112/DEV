import { describe, expect, it } from "vitest";
import { markupFromMargin, priceQuantity, worksheet, type LineInputs } from "@/server/services/quote-pricing";

/** The same markup on every worksheet row, Billing rate method (how lines priced before the worksheet). */
const every = (m: string) => ({
  pricingMethod: "BILLING_RATE" as const, burdenPercent: "0",
  markupInHouse: m, markupLabor: m, markupBurden: m, markupMachine: m, markupMaterial: m, markupOutside: m,
});

// A realistic machined part, worked out by hand:
//   Mill: 1.5 h setup, 6 min/pc @ $95.00/h  -> setup $142.50, run $9.50/pc
//   Deburr: 0 h setup, 1.5 min/pc @ $40.00/h -> run $1.00/pc
//   Material $12.3456/pc; Anodize $2.25/pc + $75 lot charge; markup 25%
const line: LineInputs = {
  materialCostPerPiece: "12.3456",
  ...every("25"),
  operations: [
    { setupHours: "1.5", runMinutesPerPiece: "6", hourlyRate: "95.00" },
    { setupHours: "0", runMinutesPerPiece: "1.5", hourlyRate: "40.00" },
  ],
  outside: [{ costPerPiece: "2.25", lotCharge: "75" }],
};

describe("quote pricing", () => {
  it("prices 10 pieces exactly", () => {
    const p = priceQuantity(line, 10);
    // material 123.456, setup 142.50, run 105.00, outside 97.50 -> cost 468.456
    expect(p).toMatchObject({
      material: "123.46", setup: "142.50", run: "105.00", outside: "97.50", cost: "468.46",
    });
    // 468.456 × 1.25 / 10 = 58.557 -> 58.56
    expect(p.unitPrice).toBe("58.56");
    expect(p.total).toBe("585.60");
    expect(p.overridden).toBe(false);
  });

  it("spreads setup and lot charges, so bigger quantities cost less each", () => {
    const one = priceQuantity(line, 1);
    // cost = 12.3456 + 142.50 + 10.50 + 77.25 = 242.5956 ×1.25 = 303.2445 -> 303.24
    expect(one.unitPrice).toBe("303.24");
    const hundred = priceQuantity(line, 100);
    // cost = 1234.56 + 142.50 + 1050 + 300 = 2727.06 ×1.25 /100 = 34.08825 -> 34.09
    expect(hundred.unitPrice).toBe("34.09");
    expect(Number(hundred.unitPrice)).toBeLessThan(Number(priceQuantity(line, 10).unitPrice));
  });

  it("rounds half up to the cent without floating point error", () => {
    // 0.1 + 0.2 style trap: cost 0.30 exactly, markup 0 -> 0.30, not 0.30000000000000004
    const p = priceQuantity(
      { materialCostPerPiece: "0.1", ...every("0"), operations: [], outside: [{ costPerPiece: "0.2", lotCharge: "0" }] },
      1,
    );
    expect(p.unitPrice).toBe("0.30");
    // 0.125 rounds up to 0.13
    const h = priceQuantity({ materialCostPerPiece: "0.125", ...every("0"), operations: [], outside: [] }, 1);
    expect(h.unitPrice).toBe("0.13");
  });

  it("uses an override price when set and reports margin", () => {
    const p = priceQuantity(line, 10, "60");
    expect(p).toMatchObject({ calculatedUnitPrice: "58.56", unitPrice: "60.00", total: "600.00", overridden: true });
    // (600 - 468.456) / 600 = 21.9%
    expect(p.marginPercent).toBe("21.9");
  });

  it("handles a line with no costs and rejects bad quantities", () => {
    const empty = { materialCostPerPiece: "0", ...every("25"), operations: [], outside: [] };
    expect(priceQuantity(empty, 5)).toMatchObject({ unitPrice: "0.00", total: "0.00", marginPercent: null });
    expect(() => priceQuantity(empty, 0)).toThrow();
    expect(() => priceQuantity(empty, 1.5)).toThrow();
  });

  // Worksheet, worked out by hand. Mill: billing $95/h, labor $30/h, machine $40/h; Deburr: billing $40/h, labor $25/h,
  // no machine rate. Burden 20%. 10 pieces:
  //   Mill 1.5 h setup + 6 min × 10 = 2.5 h -> labor 75.00, burden 15.00, machine 100.00, billed 237.50
  //   Deburr 1.5 min × 10 = 0.25 h          -> labor 6.25, burden 1.25, machine 0, billed 10.00
  //   labor 81.25, burden 16.25, machine 100.00, material 123.456, outside 97.50 -> cost 418.456
  const costed: LineInputs = {
    ...line,
    burdenPercent: "20",
    operations: [
      { setupHours: "1.5", runMinutesPerPiece: "6", hourlyRate: "95.00", laborCostRate: "30", machineCostRate: "40" },
      { setupHours: "0", runMinutesPerPiece: "1.5", hourlyRate: "40.00", laborCostRate: "25", machineCostRate: null },
    ],
  };

  it("Cost + markup: each cost row gets its own markup", () => {
    const w = worksheet(
      { ...costed, pricingMethod: "COST_PLUS", markupLabor: "50", markupBurden: "0", markupMachine: "30", markupMaterial: "10", markupOutside: "15" },
      10,
    );
    // prices: labor 121.875, burden 16.25, machine 130, material 135.8016, outside 112.125 = 516.0516 -> 51.61 each
    expect(w.rows.map((r) => [r.key, r.cost, r.price])).toEqual([
      ["labor", "81.25", "121.88"], ["burden", "16.25", "16.25"], ["machine", "100.00", "130.00"],
      ["material", "123.46", "135.80"], ["outside", "97.50", "112.13"],
    ]);
    expect(w).toMatchObject({ hours: "2.75", cost: "418.46", calculatedUnitPrice: "51.61", calculatedTotal: "516.10", profit: "97.64", marginPercent: "18.9" });
    expect(w.stepsWithoutLaborCost).toBe(0);
    // the quote's price break says the same; setup/run are in-house cost (labor + burden + machine)
    const p = priceQuantity({ ...costed, pricingMethod: "COST_PLUS", markupLabor: "50", markupBurden: "0", markupMachine: "30", markupMaterial: "10", markupOutside: "15" }, 10);
    expect(p).toMatchObject({ setup: "114.00", run: "83.50", cost: "418.46", unitPrice: "51.61", total: "516.10", marginPercent: "18.9" });
  });

  it("Billing rate: in-house work at the billing rate plus its markup; true cost shown for profit", () => {
    const w = worksheet({ ...costed, markupInHouse: "10", markupMaterial: "10", markupOutside: "15" }, 10);
    const inHouse = w.rows.find((r) => r.key === "inHouse")!;
    // billed 247.50 × 1.10 = 272.25; cost 197.50; profit 74.75 = 27.5% of the price
    expect(inHouse).toMatchObject({ cost: "197.50", billed: "247.50", price: "272.25", profit: "74.75", marginPercent: "27.5" });
    // labor/burden/machine are information rows with no price of their own
    expect(w.rows.filter((r) => r.markupKey === null).map((r) => r.key)).toEqual(["labor", "burden", "machine"]);
    // 272.25 + 135.8016 + 112.125 = 520.1766 -> 52.02
    expect(w).toMatchObject({ cost: "418.46", calculatedUnitPrice: "52.02", calculatedTotal: "520.20" });
  });

  it("a step without a labor cost counts its billed amount as cost", () => {
    const w = worksheet(line, 10);
    expect(w.stepsWithoutLaborCost).toBe(2);
    expect(w.rows.find((r) => r.key === "labor")!.cost).toBe("247.50");
    expect(w.calculatedUnitPrice).toBe("58.56"); // unchanged from before the worksheet
  });

  it("turns a margin into the markup that gives it", () => {
    expect(markupFromMargin("20")).toBe("25");
    expect(markupFromMargin("30")).toBe("42.8571");
    expect(markupFromMargin("0")).toBe("0");
    expect(() => markupFromMargin("100")).toThrow();
  });
});
