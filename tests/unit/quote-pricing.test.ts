import { describe, expect, it } from "vitest";
import { priceQuantity, type LineInputs } from "@/server/services/quote-pricing";

// A realistic machined part, worked out by hand:
//   Mill: 1.5 h setup, 6 min/pc @ $95.00/h  -> setup $142.50, run $9.50/pc
//   Deburr: 0 h setup, 1.5 min/pc @ $40.00/h -> run $1.00/pc
//   Material $12.3456/pc; Anodize $2.25/pc + $75 lot charge; markup 25%
const line: LineInputs = {
  materialCostPerPiece: "12.3456",
  markupPercent: "25",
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
      { materialCostPerPiece: "0.1", markupPercent: "0", operations: [], outside: [{ costPerPiece: "0.2", lotCharge: "0" }] },
      1,
    );
    expect(p.unitPrice).toBe("0.30");
    // 0.125 rounds up to 0.13
    const h = priceQuantity({ materialCostPerPiece: "0.125", markupPercent: "0", operations: [], outside: [] }, 1);
    expect(h.unitPrice).toBe("0.13");
  });

  it("uses an override price when set and reports margin", () => {
    const p = priceQuantity(line, 10, "60");
    expect(p).toMatchObject({ calculatedUnitPrice: "58.56", unitPrice: "60.00", total: "600.00", overridden: true });
    // (600 - 468.456) / 600 = 21.9%
    expect(p.marginPercent).toBe("21.9");
  });

  it("handles a line with no costs and rejects bad quantities", () => {
    const empty = { materialCostPerPiece: "0", markupPercent: "25", operations: [], outside: [] };
    expect(priceQuantity(empty, 5)).toMatchObject({ unitPrice: "0.00", total: "0.00", marginPercent: null });
    expect(() => priceQuantity(empty, 0)).toThrow();
    expect(() => priceQuantity(empty, 1.5)).toThrow();
  });
});
