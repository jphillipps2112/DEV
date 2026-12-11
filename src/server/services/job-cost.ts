import { Prisma } from "@/generated/prisma/client";

/**
 * Planned (estimated) cost of a job from its steps and materials. Exact decimals; rounded to the
 * cent only for display. Actual costs (time clocked, material issued) come with time tracking.
 *
 *   labor    = Σ in-house steps: (setup hours + run minutes per piece × quantity ÷ 60) × hourly rate
 *   outside  = Σ outside steps: cost per piece × quantity + lot charge
 *   material = Σ materials bought in: quantity per piece × quantity × unit cost
 *
 * Materials made in-house on a sub-job are not counted here (their cost is on the sub-job).
 */

type Dec = Prisma.Decimal | string | number;
const D = (v: Dec) => new Prisma.Decimal(v);

export type CostStep = {
  kind: "WORK_CENTER" | "OUTSIDE";
  setupHours: Dec;
  runMinutesPerPiece: Dec;
  hourlyRate: Dec | null; // null = rate unknown
  outsideCostPerPiece: Dec;
  outsideLotCharge: Dec;
};

export type CostMaterial = {
  quantityPer: Dec;
  unitCost: Dec | null; // null = cost unknown
  madeInHouse?: boolean; // a component made on a sub-job
};

export type PlannedCost = {
  labor: Prisma.Decimal;
  outside: Prisma.Decimal;
  material: Prisma.Decimal;
  total: Prisma.Decimal;
  /** Steps or materials with no rate/cost, so the total is too low. */
  missing: number;
};

export function plannedCost(quantity: number, steps: CostStep[], materials: CostMaterial[]): PlannedCost {
  const qty = D(quantity);
  let labor = D(0);
  let outside = D(0);
  let material = D(0);
  let missing = 0;
  for (const s of steps) {
    if (s.kind === "WORK_CENTER") {
      if (s.hourlyRate === null) {
        missing++;
        continue;
      }
      const hours = D(s.setupHours).add(D(s.runMinutesPerPiece).mul(qty).div(60));
      labor = labor.add(hours.mul(D(s.hourlyRate)));
    } else {
      outside = outside.add(D(s.outsideCostPerPiece).mul(qty)).add(D(s.outsideLotCharge));
    }
  }
  for (const m of materials) {
    if (m.madeInHouse) continue;
    if (m.unitCost === null) {
      missing++;
      continue;
    }
    material = material.add(D(m.quantityPer).mul(qty).mul(D(m.unitCost)));
  }
  return { labor, outside, material, total: labor.add(outside).add(material), missing };
}

/** "123.456" -> "123.46" (half up), for display. */
export const toCents = (d: Prisma.Decimal) => d.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP).toFixed(2);

/**
 * Actual cost of one time entry (hand-checked in tests):
 *   labor   = hours × base pay × pay-class multiplier × (1 + burden % ÷ 100)
 *   machine = hours × machine + overhead rate
 * Each rounded half-up to the cent. A missing rate gives null (shown as "missing").
 */
export function entryCost(
  hours: Dec,
  rates: { payRate: Dec | null; multiplier: Dec | null; burdenPercent: Dec | null; machineRate: Dec | null },
) {
  const h = D(hours);
  const labor =
    rates.payRate === null
      ? null
      : h
          .mul(D(rates.payRate))
          .mul(D(rates.multiplier ?? 1))
          .mul(D(1).add(D(rates.burdenPercent ?? 0).div(100)))
          .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
  const machine = rates.machineRate === null ? null : h.mul(D(rates.machineRate)).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
  return { labor, machine };
}

/** Hours between two times, to 4 decimal places (0.0001 h ≈ a third of a second). */
export function hoursBetween(start: Date, end: Date) {
  const ms = Math.max(0, end.getTime() - start.getTime());
  return D(ms).div(3_600_000).toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP);
}

/**
 * How many pieces a job is short: the order quantity less the fewest good pieces that came off any
 * finished step (each later step can only work what the one before passed on). 0 = not short.
 */
export function shortBy(orderQuantity: number, steps: { status: string; quantityDone: number; addedOnFloor?: boolean }[]) {
  // Unplanned work added on the shop floor (step 0) never makes a job short.
  const done = steps.filter((s) => s.status === "DONE" && !s.addedOnFloor);
  if (done.length === 0) return 0;
  const fewest = Math.min(...done.map((s) => s.quantityDone));
  return Math.max(0, orderQuantity - fewest);
}
