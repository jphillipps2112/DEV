import { Prisma } from "@/generated/prisma/client";

const D = Prisma.Decimal;
type Dec = Prisma.Decimal;
type Num = Dec | string | number;

/**
 * Pricing for one quote line at one quantity. All maths in exact decimals.
 *
 *   material = material cost per piece × qty
 *   setup    = Σ setup hours × hourly rate              (once per order)
 *   run      = Σ run minutes per piece ÷ 60 × rate × qty
 *   outside  = Σ (cost per piece × qty + lot charge)
 *   cost     = material + setup + run + outside
 *   unit price = cost × (1 + markup%) ÷ qty, rounded half-up to the cent
 *               (or the estimator's override, if set)
 *   total    = unit price × qty   (so the total always matches what's printed)
 */
export type LineInputs = {
  materialCostPerPiece: Num;
  markupPercent: Num;
  operations: { setupHours: Num; runMinutesPerPiece: Num; hourlyRate: Num }[];
  outside: { costPerPiece: Num; lotCharge: Num }[];
};

export type QuantityPrice = {
  quantity: number;
  material: string;
  setup: string;
  run: string;
  outside: string;
  cost: string;
  calculatedUnitPrice: string;
  unitPrice: string;
  total: string;
  overridden: boolean;
  marginPercent: string | null; // (total − cost) ÷ total; null when total is 0
};

const cents = (d: Dec) => d.toDecimalPlaces(2, D.ROUND_HALF_UP);

export function priceQuantity(line: LineInputs, quantity: number, unitPriceOverride?: Num | null): QuantityPrice {
  if (!Number.isInteger(quantity) || quantity < 1) throw new Error("Quantity must be a whole number of at least 1");
  const q = new D(quantity);
  const material = new D(line.materialCostPerPiece).mul(q);
  let setup = new D(0);
  let run = new D(0);
  for (const op of line.operations) {
    const rate = new D(op.hourlyRate);
    setup = setup.add(new D(op.setupHours).mul(rate));
    run = run.add(new D(op.runMinutesPerPiece).div(60).mul(rate).mul(q));
  }
  let outside = new D(0);
  for (const o of line.outside) {
    outside = outside.add(new D(o.costPerPiece).mul(q)).add(new D(o.lotCharge));
  }
  const cost = material.add(setup).add(run).add(outside);
  const calculated = cents(cost.mul(new D(100).add(line.markupPercent)).div(100).div(q));
  const overridden = unitPriceOverride !== null && unitPriceOverride !== undefined;
  const unit = overridden ? cents(new D(unitPriceOverride)) : calculated;
  const total = unit.mul(q);
  return {
    quantity,
    material: cents(material).toFixed(2),
    setup: cents(setup).toFixed(2),
    run: cents(run).toFixed(2),
    outside: cents(outside).toFixed(2),
    cost: cents(cost).toFixed(2),
    calculatedUnitPrice: calculated.toFixed(2),
    unitPrice: unit.toFixed(2),
    total: total.toFixed(2),
    overridden,
    marginPercent: total.isZero() ? null : total.sub(cost).div(total).mul(100).toDecimalPlaces(1, D.ROUND_HALF_UP).toFixed(1),
  };
}
