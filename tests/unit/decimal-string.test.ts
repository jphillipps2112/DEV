import { describe, expect, it } from "vitest";
import { compareDecimalStrings, groupDigits, sumDecimalStrings, toCents } from "@/lib/decimal-string";

describe("exact decimal strings for table totals", () => {
  it("adds without floating point", () => {
    expect(sumDecimalStrings(["0.1", "0.2"])).toBe("0.3");
    expect(sumDecimalStrings(["1234.56", "-34.56", null, "x", 5])).toBe("1205");
    expect(sumDecimalStrings(["1,000.25", "0.000001"])).toBe("1000.250001");
    expect(sumDecimalStrings([])).toBe("0");
  });
  it("compares", () => {
    expect(compareDecimalStrings("10", "9.99")).toBe(1);
    expect(compareDecimalStrings("-1", "0")).toBe(-1);
    expect(compareDecimalStrings("2.50", "2.5")).toBe(0);
  });
  it("formats", () => {
    expect(groupDigits("1234567.5")).toBe("1,234,567.5");
    expect(groupDigits("-1000")).toBe("-1,000");
    expect(toCents("12.345")).toBe("12.35");
    expect(toCents("0.3")).toBe("0.30");
    expect(toCents("-2.005")).toBe("-2.01");
  });
});
