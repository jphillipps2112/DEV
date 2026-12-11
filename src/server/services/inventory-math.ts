import { Prisma } from "@/generated/prisma/client";

/**
 * Stock valuation maths (exact decimals). Quantities are in the part's stock unit.
 *
 * Receiving q units at price p (per stock unit):
 *   AVERAGE  - booked at p; new average = (on hand × average + q × p) ÷ (on hand + q)
 *   FIFO     - booked at p; the lot keeps p
 *   STANDARD - booked at the standard cost s; variance = q × (p − s)
 *
 * Taking stock out always uses up lots oldest first (or the lot chosen), so lot/heat numbers are
 * traced whatever the method. The cost it leaves at:
 *   AVERAGE  - the current average
 *   FIFO     - each lot's own price
 *   STANDARD - the standard cost
 */

export type Valuation = "AVERAGE" | "FIFO" | "STANDARD";
type Dec = Prisma.Decimal;
const D = (v: Prisma.Decimal | string | number) => new Prisma.Decimal(v);

export const QTY_PLACES = 4;
export const COST_PLACES = 6;
export const VALUE_PLACES = 4;
const HALF_UP = Prisma.Decimal.ROUND_HALF_UP;

export const roundQty = (d: Dec) => d.toDecimalPlaces(QTY_PLACES, HALF_UP);
export const roundCost = (d: Dec) => d.toDecimalPlaces(COST_PLACES, HALF_UP);
export const roundValue = (d: Dec) => d.toDecimalPlaces(VALUE_PLACES, HALF_UP);

export type PartCosts = { onHand: Dec; averageCost: Dec; standardCost: Dec | null };

/** What a receipt is booked at, its variance, and the part's new average cost. */
export function receiptBooking(method: Valuation, part: PartCosts, quantity: Dec, pricePerUnit: Dec) {
  const price = roundCost(pricePerUnit);
  const before = part.onHand.gt(0) ? part.onHand : D(0);
  const newAverage = before.add(quantity).gt(0)
    ? roundCost(before.mul(part.averageCost).add(quantity.mul(price)).div(before.add(quantity)))
    : price;
  if (method === "STANDARD") {
    if (part.standardCost === null) throw new Error("NO_STANDARD_COST");
    return {
      unitCost: part.standardCost,
      value: roundValue(quantity.mul(part.standardCost)),
      variance: roundValue(quantity.mul(price.sub(part.standardCost))),
      newAverage,
      lotCost: price,
    };
  }
  return { unitCost: price, value: roundValue(quantity.mul(price)), variance: D(0), newAverage, lotCost: price };
}

export type LotLeft = { id: string; quantityRemaining: Dec; unitCost: Dec };
export type Portion = { lotId: string; quantity: Dec; unitCost: Dec; value: Dec };

/**
 * Takes `quantity` out of the lots: from `lotId` only when given, otherwise oldest first (lots are
 * passed oldest first). Returns null when there isn't enough.
 */
export function takeFromLots(method: Valuation, part: PartCosts, lots: LotLeft[], quantity: Dec, lotId?: string | null): Portion[] | null {
  const pool = lotId ? lots.filter((l) => l.id === lotId) : lots;
  let left = quantity;
  const out: Portion[] = [];
  for (const lot of pool) {
    if (left.lte(0)) break;
    if (lot.quantityRemaining.lte(0)) continue;
    const take = Prisma.Decimal.min(left, lot.quantityRemaining);
    const unitCost =
      method === "FIFO" ? lot.unitCost : method === "STANDARD" ? (part.standardCost ?? lot.unitCost) : part.averageCost;
    out.push({ lotId: lot.id, quantity: take, unitCost, value: roundValue(take.mul(unitCost)) });
    left = left.sub(take);
  }
  return left.gt(0) ? null : out;
}

/** Value of the stock on hand. */
export function stockValue(method: Valuation, part: PartCosts, lots: LotLeft[]) {
  if (method === "FIFO") return roundValue(lots.reduce((s, l) => s.add(l.quantityRemaining.mul(l.unitCost)), D(0)));
  const cost = method === "STANDARD" ? (part.standardCost ?? D(0)) : part.averageCost;
  return roundValue(part.onHand.mul(cost));
}

/** The cost a part's stock is carried at today (FIFO: the oldest lot still here). */
export function currentUnitCost(method: Valuation, part: PartCosts, lots: LotLeft[]) {
  if (method === "STANDARD") return part.standardCost;
  if (method === "FIFO") return lots.find((l) => l.quantityRemaining.gt(0))?.unitCost ?? null;
  return part.onHand.gt(0) ? part.averageCost : null;
}
