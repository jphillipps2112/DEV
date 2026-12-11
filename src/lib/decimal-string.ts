// Exact sums and comparisons of decimal strings ("1234.56", "-0.5") in the browser, without
// floating point: numbers are scaled to whole millionths and held as BigInt.

const SCALE = 6;
const RE = /^-?\d+(\.\d+)?$/;

export function isDecimalString(s: string): boolean {
  return RE.test(s.replace(/,/g, "").trim());
}

function toScaled(s: string): bigint {
  const t = s.replace(/,/g, "").trim();
  if (!RE.test(t)) return BigInt(0);
  const neg = t.startsWith("-");
  const [whole, frac = ""] = t.replace("-", "").split(".");
  const v = BigInt(whole) * BigInt(10) ** BigInt(SCALE) + BigInt((frac + "0".repeat(SCALE)).slice(0, SCALE));
  return neg ? -v : v;
}

function fromScaled(v: bigint): string {
  const neg = v < BigInt(0);
  const abs = neg ? -v : v;
  const unit = BigInt(10) ** BigInt(SCALE);
  const whole = (abs / unit).toString();
  const frac = (abs % unit).toString().padStart(SCALE, "0").replace(/0+$/, "");
  return `${neg ? "-" : ""}${whole}${frac ? `.${frac}` : ""}`;
}

/** Exact sum of decimal strings; anything that isn't a number counts as 0. */
export function sumDecimalStrings(values: (string | number | null | undefined)[]): string {
  return fromScaled(values.reduce<bigint>((s, v) => (v === null || v === undefined ? s : s + toScaled(String(v))), BigInt(0)));
}

/** -1, 0 or 1. */
export function compareDecimalStrings(a: string, b: string): number {
  const x = toScaled(a);
  const y = toScaled(b);
  return x < y ? -1 : x > y ? 1 : 0;
}

/** "1234.5" → "1,234.5" (no rounding). */
export function groupDigits(s: string): string {
  const [whole, frac] = s.split(".");
  const neg = whole.startsWith("-");
  const digits = whole.replace("-", "").replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${neg ? "-" : ""}${digits}${frac ? `.${frac}` : ""}`;
}

/** Rounds half up to 2 places for money display: "12.345" → "12.35". */
export function toCents(s: string): string {
  const v = toScaled(s);
  const step = BigInt(10) ** BigInt(SCALE - 2);
  const half = step / BigInt(2);
  const neg = v < BigInt(0);
  const abs = neg ? -v : v;
  const rounded = ((abs + half) / step) * step;
  const out = fromScaled(neg ? -rounded : rounded);
  const [w, f = ""] = out.split(".");
  return `${w}.${f.padEnd(2, "0")}`;
}
