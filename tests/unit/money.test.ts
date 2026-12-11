import { describe, expect, it } from "vitest";
import { formatMoney, normalizeMoney, priceText } from "@/lib/money";

describe("money", () => {
  it("normalizes typed amounts to exact two-decimal strings", () => {
    expect(normalizeMoney("95")).toBe("95.00");
    expect(normalizeMoney("95.5")).toBe("95.50");
    expect(normalizeMoney(" $1,095.25 ")).toBe("1095.25");
    expect(normalizeMoney("0")).toBe("0.00");
    expect(normalizeMoney("007.10")).toBe("7.10");
  });

  it("rejects invalid amounts", () => {
    for (const bad of ["", "abc", "-5", "1.234", "1e3", "123456789", "12.", ".5"]) {
      expect(normalizeMoney(bad), bad).toBeNull();
    }
  });

  it("formats without floating point rounding", () => {
    expect(formatMoney("1095.5")).toBe("$1,095.50");
    expect(formatMoney("0.10")).toBe("$0.10");
    expect(formatMoney("12345678.99")).toBe("$12,345,678.99");
  });

  it("shows prices with at least two decimals, keeping extra places", () => {
    expect(["8", "86.4", "38.50", "0.0125"].map(priceText)).toEqual(["8.00", "86.40", "38.50", "0.0125"]);
  });
});
