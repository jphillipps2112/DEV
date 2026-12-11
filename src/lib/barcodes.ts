/**
 * What the shop's barcodes say (Code 128, owner 2026-12-11). A USB scanner types the text and presses
 * Enter, so every scan box reads the same short, readable strings:
 *
 *   J-1001-01                 a job (top of the traveler)
 *   J-1001-01*20*VF2          a routed step: job, step number, work center code
 *   WC*VF2                    a work center (the printed work center list)
 *   EMP*1234                  an employee badge
 *   P*BRK-100*B               a part and revision (part tags, pull list on the traveler)
 *   LOT*HEAT 5                a lot / heat number
 *   BIN*Rack 1                a bin / location
 *
 * Plain text typed by hand is accepted too: a badge number, a job number, a work center code.
 */

export const SEP = "*";

export const barcodeText = {
  job: (jobLabel: string) => jobLabel,
  step: (jobLabel: string, sequence: number, workCenterCode: string) => [jobLabel, sequence, workCenterCode].join(SEP),
  workCenter: (code: string) => `WC${SEP}${code}`,
  badge: (number: string) => `EMP${SEP}${number}`,
  part: (partNumber: string, revision: string) => `P${SEP}${partNumber}${SEP}${revision}`,
  lot: (lotNumber: string) => `LOT${SEP}${lotNumber}`,
  bin: (bin: string) => `BIN${SEP}${bin}`,
};

export type Scan =
  | { kind: "job"; job: string }
  | { kind: "step"; job: string; sequence: number; workCenter: string }
  | { kind: "workCenter"; code: string }
  | { kind: "badge"; number: string }
  | { kind: "part"; partNumber: string; revision: string }
  | { kind: "lot"; lotNumber: string }
  | { kind: "bin"; bin: string }
  | { kind: "text"; text: string };

const JOB = /^J-\d+(-\d{2})?$/i;

/** Reads what a scanner (or a person) typed. Unknown text comes back as `text`. */
export function parseScan(raw: string): Scan {
  const text = raw.trim();
  const parts = text.split(SEP);
  const head = parts[0].toUpperCase();
  const rest = parts.slice(1).join(SEP).trim();
  if (parts.length > 1) {
    if (head === "WC" && rest) return { kind: "workCenter", code: rest };
    if (head === "EMP" && rest) return { kind: "badge", number: rest };
    if (head === "LOT" && rest) return { kind: "lot", lotNumber: rest };
    if (head === "BIN" && rest) return { kind: "bin", bin: rest };
    if (head === "P" && parts.length >= 3) {
      // The revision is the last piece; a part number may itself contain the separator.
      return { kind: "part", partNumber: parts.slice(1, -1).join(SEP).trim(), revision: parts.at(-1)!.trim() };
    }
    if (JOB.test(parts[0]) && parts.length === 3 && /^\d+$/.test(parts[1].trim())) {
      return { kind: "step", job: parts[0].toUpperCase(), sequence: Number(parts[1]), workCenter: parts[2].trim() };
    }
  }
  if (JOB.test(text)) return { kind: "job", job: text.toUpperCase() };
  return { kind: "text", text };
}

/** Code 128 carries plain ASCII only; anything else is printed as text without a barcode. */
export const canEncode = (text: string) => text.length > 0 && text.length <= 80 && /^[\x20-\x7e]+$/.test(text);

/** A work center code from its name: letters and digits, upper case, at most 10 (same rule as the migration). */
export function codeFromName(name: string) {
  return name.replace(/[^A-Za-z0-9]/g, "").toUpperCase().slice(0, 10) || "WC";
}
