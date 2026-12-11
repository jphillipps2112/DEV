// Money is always handled as exact decimals: strings at the edges, Prisma.Decimal
// in calculations, NUMERIC in the database. Never JavaScript floating point.

const MONEY_RE = /^\d{1,8}(\.\d{1,2})?$/;

/** "95" or "95.5" or "$1,095.50" -> "1095.50"; returns null if not a valid amount. */
export function normalizeMoney(input: string): string | null {
  const cleaned = input.trim().replace(/[$,\s]/g, "");
  if (!MONEY_RE.test(cleaned)) return null;
  const [whole, frac = ""] = cleaned.split(".");
  return `${BigInt(whole).toString()}.${frac.padEnd(2, "0")}`;
}

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

/** "1095.5" -> "$1,095.50" for display. Input must already be an exact decimal string. */
export function formatMoney(amount: string | { toString(): string }): string {
  const s = amount.toString();
  const [whole, frac = ""] = s.split(".");
  // Intl handles grouping; cents are taken from the string so no float rounding happens.
  const grouped = usd.format(Number(whole)).replace(/\.00$/, "");
  return `${grouped}.${frac.padEnd(2, "0").slice(0, 2)}`;
}

/** A price for an input box: "86.4" -> "86.40", "8" -> "8.00"; keeps extra places ("0.0125"). */
export function priceText(amount: string | { toString(): string }): string {
  const v = amount.toString();
  return /\.\d{2,}$/.test(v) ? v : /\.\d$/.test(v) ? `${v}0` : `${v}.00`;
}
