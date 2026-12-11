/** Exact decimal -> plain string without trailing zeros ("12.5000" -> "12.5", "3.000" -> "3"). */
export function formatQty(v: { toString(): string } | null | undefined): string {
  if (v === null || v === undefined) return "";
  const s = v.toString();
  return s.includes(".") ? s.replace(/\.?0+$/, "") : s;
}
