import { Prisma } from "@/generated/prisma/client";

const D = Prisma.Decimal;
type Dec = Prisma.Decimal;
type Num = Dec | string | number;

export type PricingMethod = "BILLING_RATE" | "COST_PLUS";

/** The markup % on cost for each worksheet row. */
export type Markups = {
  markupInHouse: Num; // Billing rate: on the in-house work at the billing rate
  markupLabor: Num; // Cost + markup
  markupBurden: Num; // Cost + markup
  markupMachine: Num; // Cost + markup
  markupMaterial: Num; // both
  markupOutside: Num; // both
};

export const MARKUP_KEYS = ["markupInHouse", "markupLabor", "markupBurden", "markupMachine", "markupMaterial", "markupOutside"] as const;
export type MarkupKey = (typeof MARKUP_KEYS)[number];

/**
 * Pricing for one quote line at one quantity (the pricing worksheet). All maths in exact decimals.
 *
 *   hours per step = setup hours + run minutes per piece ÷ 60 × qty
 *   billed   = Σ hours × billing rate (the rate copied onto the step)
 *   labor    = Σ hours × labor cost rate;  burden = labor × burden %;  machine = Σ hours × machine rate
 *              (a step with no labor cost rate counts its billed amount as labor, with no burden or machine)
 *   material = material cost per piece × qty
 *   outside  = Σ (cost per piece × qty + lot charge)
 *   cost     = labor + burden + machine + material + outside
 *
 *   Billing rate:  price = billed × (1 + in-house %) + material × (1 + material %) + outside × (1 + outside %)
 *   Cost + markup: price = labor × (1 + labor %) + burden × (1 + burden %) + machine × (1 + machine %)
 *                          + material × (1 + material %) + outside × (1 + outside %)
 *
 *   unit price = price ÷ qty, rounded half-up to the cent (or the estimator's override, if set)
 *   total      = unit price × qty   (so the total always matches what's printed)
 */
export type LineInputs = Markups & {
  pricingMethod: PricingMethod;
  burdenPercent: Num;
  materialCostPerPiece: Num;
  operations: {
    setupHours: Num;
    runMinutesPerPiece: Num;
    hourlyRate: Num;
    laborCostRate?: Num | null;
    machineCostRate?: Num | null;
  }[];
  outside: { costPerPiece: Num; lotCharge: Num }[];
};

export type QuantityPrice = {
  quantity: number;
  material: string;
  setup: string; // in-house cost of setup
  run: string; // in-house cost of running
  outside: string;
  cost: string;
  calculatedUnitPrice: string;
  unitPrice: string;
  total: string;
  overridden: boolean;
  marginPercent: string | null; // (total − cost) ÷ total; null when total is 0
};

export type WorksheetRowKey = "labor" | "burden" | "machine" | "inHouse" | "material" | "outside";

export type WorksheetRow = {
  key: WorksheetRowKey;
  /** The markup field this row uses; null = shown for information only (no price of its own). */
  markupKey: MarkupKey | null;
  cost: string;
  /** Billing rate method, in-house row: the work at the billing rate, before its markup. */
  billed: string | null;
  markupPercent: string | null;
  price: string | null;
  profit: string | null;
  marginPercent: string | null; // profit ÷ price
};

export type Worksheet = {
  quantity: number;
  method: PricingMethod;
  rows: WorksheetRow[];
  hours: string;
  cost: string;
  calculatedUnitPrice: string;
  calculatedTotal: string;
  profit: string; // calculated total − cost
  marginPercent: string | null;
  /** Steps whose work center had no labor cost rate when added (their billed amount counts as labor). */
  stepsWithoutLaborCost: number;
};

const cents = (d: Dec) => d.toDecimalPlaces(2, D.ROUND_HALF_UP);
const pct = (d: Dec) => d.toDecimalPlaces(1, D.ROUND_HALF_UP).toFixed(1);
const withMarkup = (cost: Dec, markup: Num) => cost.mul(new D(100).add(markup)).div(100);
const marginOf = (profit: Dec, price: Dec) => (price.isZero() ? null : pct(profit.div(price).mul(100)));

/** Markup % on cost that gives this margin % of the price: m ÷ (100 − m) × 100, to 4 decimals. */
export function markupFromMargin(margin: Num): string {
  const m = new D(margin);
  if (m.gte(100)) throw new Error("Margin must be under 100%");
  return m.div(new D(100).sub(m)).mul(100).toDecimalPlaces(4, D.ROUND_HALF_UP).toString();
}

function costs(line: LineInputs, q: Dec) {
  let setup = new D(0);
  let run = new D(0);
  let hours = new D(0);
  let billed = new D(0);
  let labor = new D(0);
  let burden = new D(0);
  let machine = new D(0);
  let stepsWithoutLaborCost = 0;
  for (const op of line.operations) {
    const setupHours = new D(op.setupHours);
    const runHours = new D(op.runMinutesPerPiece).div(60).mul(q);
    const h = setupHours.add(runHours);
    const rate = new D(op.hourlyRate);
    hours = hours.add(h);
    billed = billed.add(h.mul(rate));
    // cost per hour of this step: labor + burden + machine, or the billing rate when no labor cost is known
    let perHour: Dec;
    if (op.laborCostRate === null || op.laborCostRate === undefined) {
      stepsWithoutLaborCost++;
      labor = labor.add(h.mul(rate));
      perHour = rate;
    } else {
      const l = new D(op.laborCostRate);
      const b = l.mul(line.burdenPercent).div(100);
      const m = new D(op.machineCostRate ?? 0);
      labor = labor.add(h.mul(l));
      burden = burden.add(h.mul(b));
      machine = machine.add(h.mul(m));
      perHour = l.add(b).add(m);
    }
    setup = setup.add(setupHours.mul(perHour));
    run = run.add(runHours.mul(perHour));
  }
  const material = new D(line.materialCostPerPiece).mul(q);
  let outside = new D(0);
  for (const o of line.outside) outside = outside.add(new D(o.costPerPiece).mul(q)).add(new D(o.lotCharge));
  return { setup, run, hours, billed, labor, burden, machine, material, outside, stepsWithoutLaborCost };
}

/** The full worksheet for one quantity: each row's cost, markup, price and profit, and the totals. */
export function worksheet(line: LineInputs, quantity: number): Worksheet {
  if (!Number.isInteger(quantity) || quantity < 1) throw new Error("Quantity must be a whole number of at least 1");
  const q = new D(quantity);
  const c = costs(line, q);
  const cost = c.labor.add(c.burden).add(c.machine).add(c.material).add(c.outside);
  const priced = (key: WorksheetRowKey, markupKey: MarkupKey, rowCost: Dec, base: Dec = rowCost, billed: Dec | null = null): WorksheetRow & { exact: Dec } => {
    const price = withMarkup(base, line[markupKey]);
    const profit = price.sub(rowCost);
    return {
      key,
      markupKey,
      cost: cents(rowCost).toFixed(2),
      billed: billed === null ? null : cents(billed).toFixed(2),
      markupPercent: new D(line[markupKey]).toString(),
      price: cents(price).toFixed(2),
      profit: cents(profit).toFixed(2),
      marginPercent: marginOf(profit, price),
      exact: price,
    };
  };
  const info = (key: WorksheetRowKey, rowCost: Dec): WorksheetRow & { exact: Dec } => ({
    key, markupKey: null, cost: cents(rowCost).toFixed(2), billed: null, markupPercent: null, price: null, profit: null, marginPercent: null, exact: new D(0),
  });
  const inHouseCost = c.labor.add(c.burden).add(c.machine);
  const rows =
    line.pricingMethod === "COST_PLUS"
      ? [priced("labor", "markupLabor", c.labor), priced("burden", "markupBurden", c.burden), priced("machine", "markupMachine", c.machine)]
      : [info("labor", c.labor), info("burden", c.burden), info("machine", c.machine), priced("inHouse", "markupInHouse", inHouseCost, c.billed, c.billed)];
  rows.push(priced("material", "markupMaterial", c.material), priced("outside", "markupOutside", c.outside));
  const price = rows.reduce((sum, r) => sum.add(r.exact), new D(0));
  const unit = cents(price.div(q));
  const total = unit.mul(q);
  const profit = total.sub(cents(cost));
  return {
    quantity,
    method: line.pricingMethod,
    rows: rows.map(({ exact, ...r }) => (void exact, r)),
    hours: c.hours.toDecimalPlaces(2, D.ROUND_HALF_UP).toFixed(2),
    cost: cents(cost).toFixed(2),
    calculatedUnitPrice: unit.toFixed(2),
    calculatedTotal: total.toFixed(2),
    profit: profit.toFixed(2),
    marginPercent: marginOf(profit, total),
    stepsWithoutLaborCost: c.stepsWithoutLaborCost,
  };
}

/** The price of one quantity break, as shown on the quote: the worksheet's price unless overridden. */
export function priceQuantity(line: LineInputs, quantity: number, unitPriceOverride?: Num | null): QuantityPrice {
  const w = worksheet(line, quantity);
  const c = costs(line, new D(quantity));
  const cost = new D(w.cost);
  const overridden = unitPriceOverride !== null && unitPriceOverride !== undefined;
  const unit = overridden ? cents(new D(unitPriceOverride)) : new D(w.calculatedUnitPrice);
  const total = unit.mul(quantity);
  return {
    quantity,
    material: cents(c.material).toFixed(2),
    setup: cents(c.setup).toFixed(2),
    run: cents(c.run).toFixed(2),
    outside: cents(c.outside).toFixed(2),
    cost: w.cost,
    calculatedUnitPrice: w.calculatedUnitPrice,
    unitPrice: unit.toFixed(2),
    total: total.toFixed(2),
    overridden,
    marginPercent: total.isZero() ? null : total.sub(cost).div(total).mul(100).toDecimalPlaces(1, D.ROUND_HALF_UP).toFixed(1),
  };
}
