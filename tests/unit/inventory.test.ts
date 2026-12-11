import { beforeEach, describe, expect, it } from "vitest";
import { Prisma } from "@/generated/prisma/client";
import { createPart } from "@/server/services/parts";
import {
  adjustStock, getPartStock, getValuation, listStock, receiveStock, setStandardCost, setValuation, takeInTx,
} from "@/server/services/inventory";
import { receiptBooking, stockValue, takeFromLots } from "@/server/services/inventory-math";
import { tenantDb } from "@/server/db/tenant";
import { ForbiddenError } from "@/server/auth/permissions";
import { UserFacingError } from "@/server/services/errors";
import { makeCompany, resetDb } from "./helpers";

beforeEach(resetDb);

const D = (v: string | number) => new Prisma.Decimal(v);

async function shop(name = "A") {
  const ctx = { ...(await makeCompany(name)) };
  const bar = await createPart(ctx, {
    type: "PURCHASED", partNumber: "BAR-1", description: "1 in bar", stockUnit: "in", buyUnit: "bar", buyToStockFactor: "144", unitCost: "86.40", reorderPoint: "100",
  });
  return { ctx, bar };
}

/** Takes stock out the way an issue to a job will (5e), for testing. */
async function take(ctx: Awaited<ReturnType<typeof shop>>["ctx"], partId: string, qty: string, lotId?: string) {
  const method = await getValuation(ctx.companyId);
  return tenantDb(ctx.companyId).$transaction((tx) => takeInTx(tx, ctx, method, partId, D(qty), { kind: "ISSUE", lotId }));
}

describe("valuation maths (hand-checked)", () => {
  const part = { onHand: D(100), averageCost: D("0.5"), standardCost: D("0.55") };
  it("average: blends the new price in", () => {
    // (100 × 0.50 + 50 × 0.80) ÷ 150 = 90 ÷ 150 = 0.60
    const b = receiptBooking("AVERAGE", part, D(50), D("0.8"));
    expect([b.unitCost.toString(), b.value.toString(), b.newAverage.toString(), b.variance.toString()]).toEqual(["0.8", "40", "0.6", "0"]);
  });
  it("standard: booked at standard, difference is variance", () => {
    // 50 × 0.55 = 27.50 booked; (0.80 − 0.55) × 50 = 12.50 variance
    const b = receiptBooking("STANDARD", part, D(50), D("0.8"));
    expect([b.unitCost.toString(), b.value.toString(), b.variance.toString(), b.lotCost.toString()]).toEqual(["0.55", "27.5", "12.5", "0.8"]);
  });
  it("taking out uses the oldest lots first and the method's cost", () => {
    const lots = [
      { id: "old", quantityRemaining: D(30), unitCost: D("0.5") },
      { id: "new", quantityRemaining: D(100), unitCost: D("0.8") },
    ];
    // FIFO: 30 × 0.50 + 20 × 0.80 = 15 + 16 = 31
    const fifo = takeFromLots("FIFO", part, lots, D(50))!;
    expect(fifo.map((p) => [p.lotId, p.quantity.toString(), p.value.toString()])).toEqual([["old", "30", "15"], ["new", "20", "16"]]);
    // Average: same lots used, all at 0.50 average = 25
    const avg = takeFromLots("AVERAGE", part, lots, D(50))!;
    expect(avg.reduce((s, p) => s.add(p.value), D(0)).toString()).toBe("25");
    // A chosen lot only; not enough → null
    expect(takeFromLots("FIFO", part, lots, D(40), "old")).toBeNull();
    expect(takeFromLots("FIFO", part, lots, D(200))).toBeNull();
    // Value on hand: FIFO 30 × 0.5 + 100 × 0.8 = 95; average 100 × 0.5 = 50; standard 100 × 0.55 = 55
    expect([stockValue("FIFO", part, lots), stockValue("AVERAGE", part, lots), stockValue("STANDARD", part, lots)].map(String)).toEqual(["95", "50", "55"]);
  });
});

describe("receiving and using stock", () => {
  it("average cost (the default): receipts in bars with lot/heat numbers, then oldest lot used first", async () => {
    const { ctx, bar } = await shop();
    expect(await getValuation(ctx.companyId)).toBe("AVERAGE");
    // 2 bars × 144 in at $86.40/bar = 288 in at $0.60/in
    await receiveStock(ctx, bar.id, { quantity: "2", per: "buy", unitCost: "86.40", lotNumber: "HEAT 4471", certNote: "MTR on file" });
    // 144 in at $0.90/in ($129.60 a bar)
    await receiveStock(ctx, bar.id, { quantity: "144", unitCost: "0.90", lotNumber: "HEAT 5120" });
    let s = await getPartStock(ctx, bar.id);
    // average = (288 × 0.60 + 144 × 0.90) ÷ 432 = (172.80 + 129.60) ÷ 432 = 0.70
    expect([s.onHand, s.unitCost, s.value]).toEqual(["432", "0.7", "302.40"]);
    expect(s.lots.map((l) => [l.lotNumber, l.quantityRemaining, l.unitCost])).toEqual([["HEAT 4471", "288", "0.6"], ["HEAT 5120", "144", "0.9"]]);

    // Use 300 in: 288 from the first heat, 12 from the second, valued at the average 0.70 = 210
    const portions = await take(ctx, bar.id, "300");
    expect(portions.map((p) => [p.quantity.toString(), p.value.toString()])).toEqual([["288", "201.6"], ["12", "8.4"]]);
    s = await getPartStock(ctx, bar.id);
    expect([s.onHand, s.value, s.belowReorder]).toEqual(["132", "92.40", false]);
    expect(s.lots.map((l) => l.lotNumber)).toEqual(["HEAT 5120"]);
    expect(s.moves.map((m) => [m.kind, m.quantity])).toEqual([["ISSUE", "-12"], ["ISSUE", "-288"], ["RECEIPT", "144"], ["RECEIPT", "288"]]);

    await expect(take(ctx, bar.id, "200")).rejects.toThrow("Only 132 in on hand.");
  });

  it("FIFO: each lot keeps its price", async () => {
    const { ctx, bar } = await shop();
    await setValuation(ctx, "FIFO");
    await receiveStock(ctx, bar.id, { quantity: "100", unitCost: "0.50", lotNumber: "A" });
    await receiveStock(ctx, bar.id, { quantity: "100", unitCost: "0.80", lotNumber: "B" });
    // 150 in: 100 × 0.50 + 50 × 0.80 = 90
    const portions = await take(ctx, bar.id, "150");
    expect(portions.reduce((s, p) => s.add(p.value), D(0)).toString()).toBe("90");
    const s = await getPartStock(ctx, bar.id);
    expect([s.onHand, s.value, s.unitCost]).toEqual(["50", "40.00", "0.8"]);
  });

  it("standard cost: needs a standard first; differences are variance; changing it revalues stock", async () => {
    const { ctx, bar } = await shop();
    await setValuation(ctx, "STANDARD");
    await expect(receiveStock(ctx, bar.id, { quantity: "10", unitCost: "1" })).rejects.toThrow("standard cost");
    await setStandardCost(ctx, bar.id, { standardCost: "0.55" });
    await receiveStock(ctx, bar.id, { quantity: "100", unitCost: "0.60", lotNumber: "H1" });
    let s = await getPartStock(ctx, bar.id);
    // 100 × 0.55 = 55.00; variance (0.60 − 0.55) × 100 = 5.00
    expect([s.value, s.moves[0].value, s.moves[0].variance]).toEqual(["55.00", "55.00", "5.00"]);
    // Raising the standard to 0.60 adds 100 × 0.05 = 5.00 to stock value
    await setStandardCost(ctx, bar.id, { standardCost: "0.60" });
    s = await getPartStock(ctx, bar.id);
    expect([s.value, s.moves[0].kind, s.moves[0].value]).toEqual(["60.00", "ADJUST", "5.00"]);
  });

  it("the method can't change once stock has moved", async () => {
    const { ctx, bar } = await shop();
    await setValuation(ctx, "FIFO");
    await setValuation(ctx, "AVERAGE");
    await receiveStock(ctx, bar.id, { quantity: "1", unitCost: "1" });
    await expect(setValuation(ctx, "FIFO")).rejects.toThrow("can't be changed now");
    await expect(setValuation({ ...ctx, role: "OFFICE" }, "FIFO")).rejects.toThrow(ForbiddenError);
  });

  it("adjustments: remove from a chosen lot, or add found stock at the current cost", async () => {
    const { ctx, bar } = await shop();
    const lot1 = await receiveStock(ctx, bar.id, { quantity: "50", unitCost: "0.60", lotNumber: "H1" });
    await receiveStock(ctx, bar.id, { quantity: "50", unitCost: "0.60", lotNumber: "H2" });
    await adjustStock(ctx, bar.id, { direction: "remove", quantity: "10", lotId: lot1.id, reason: "Scrap: bent" });
    await adjustStock(ctx, bar.id, { direction: "add", quantity: "5", reason: "Count correction" });
    await expect(adjustStock(ctx, bar.id, { direction: "add", quantity: "5", reason: "" })).rejects.toThrow();
    const s = await getPartStock(ctx, bar.id);
    expect([s.onHand, s.value]).toEqual(["95", "57.00"]);
    expect(s.lots.map((l) => [l.lotNumber, l.quantityRemaining])).toEqual([["H1", "40"], ["H2", "50"], [null, "5"]]);
    expect(s.moves.slice(0, 2).map((m) => [m.kind, m.quantity, m.note])).toEqual([["ADJUST", "5", "Count correction"], ["ADJUST", "-10", "Scrap: bent"]]);
  });

  it("Shop Floor sees quantities but no costs and can't receive", async () => {
    const { ctx, bar } = await shop();
    await receiveStock(ctx, bar.id, { quantity: "10", unitCost: "1" });
    const floor = { ...ctx, role: "SHOP_FLOOR" as const };
    const s = await getPartStock(floor, bar.id);
    expect([s.onHand, s.value, s.lots[0].unitCost, s.moves[0].value]).toEqual(["10", null, null, null]);
    await expect(receiveStock(floor, bar.id, { quantity: "1", unitCost: "1" })).rejects.toThrow(ForbiddenError);
  });

  it("two receipts at the same moment both count", async () => {
    const { ctx, bar } = await shop();
    await Promise.all(Array.from({ length: 5 }, () => receiveStock(ctx, bar.id, { quantity: "10", unitCost: "1" })));
    expect((await getPartStock(ctx, bar.id)).onHand).toBe("50");
  });

  it("the inventory list shows stock, value and parts at or below their reorder point", async () => {
    const { ctx, bar } = await shop();
    await createPart(ctx, { type: "PURCHASED", partNumber: "SCR", description: "Screw", unitCost: "0.10" }); // never stocked: not listed
    await receiveStock(ctx, bar.id, { quantity: "80", unitCost: "0.60" });
    const list = await listStock(ctx);
    expect(list.rows.map((r) => [r.partNumber, r.onHand, r.value, r.belowReorder])).toEqual([["BAR-1", "80", "48.00", true]]);
    expect(list.total).toBe("48.00");
    expect((await listStock(ctx, { low: true })).rows).toHaveLength(1);
  });

  it("companies never see or touch each other's stock", async () => {
    const a = await shop("A");
    const b = await shop("B");
    await receiveStock(a.ctx, a.bar.id, { quantity: "10", unitCost: "1" });
    await expect(getPartStock(b.ctx, a.bar.id)).rejects.toThrow(UserFacingError);
    await expect(receiveStock(b.ctx, a.bar.id, { quantity: "1", unitCost: "1" })).rejects.toThrow(UserFacingError);
    await expect(adjustStock(b.ctx, a.bar.id, { direction: "remove", quantity: "1", reason: "x" })).rejects.toThrow(UserFacingError);
    expect((await listStock(b.ctx)).rows.map((r) => r.onHand)).toEqual(["0"]); // B's own bar only
    expect((await getPartStock(a.ctx, a.bar.id)).onHand).toBe("10");
  });
});
