"use client";

import { useActionState, useEffect, useRef, useState, useTransition } from "react";
import { formatMoney } from "@/lib/money";
import type { MarkupKey, Worksheet, WorksheetRow } from "@/server/services/quote-pricing";
import { previewWorksheetAction, refreshCostRatesAction, saveWorksheetAction } from "../actions";

type Method = "BILLING_RATE" | "COST_PLUS";
type Sheet = Worksheet & { onQuote: boolean; typedPrice: string | null };
type Preview = { editable: boolean; burdenPercent: string; sheets: Sheet[] };
/** What's typed per row: a markup %, or a margin % (then the markup is worked out from it). */
type Typed = Record<MarkupKey, { markup: string; margin: string | null }>;

const KEYS: MarkupKey[] = ["markupInHouse", "markupLabor", "markupBurden", "markupMachine", "markupMaterial", "markupOutside"];

function CalculatorIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
      <rect x="4" y="2.5" width="16" height="19" rx="2" />
      <rect x="7" y="5.5" width="10" height="4" rx="0.5" />
      <path d="M8 13h.01M12 13h.01M16 13h.01M8 16.5h.01M12 16.5h.01M16 16.5h.01M8 20h.01M12 20h.01M16 20h.01" strokeWidth={2.4} />
    </svg>
  );
}

export const METHOD_LABELS: Record<Method, string> = { BILLING_RATE: "Billing rate", COST_PLUS: "Cost + markup" };

/** The calculator button on a quote line; opens the line's pricing worksheet over the quote. */
export function PricingWorksheetButton(props: {
  quoteId: string; lineId: string; lineLabel: string; number: number; editable: boolean; rateName: string;
  pricingMethod: Method; markups: Record<MarkupKey, string>;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={`Pricing worksheet for line ${props.number}`}
        title="Pricing worksheet"
        className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2 py-1 text-xs hover:bg-safety/20"
      >
        <CalculatorIcon />
        <span>{METHOD_LABELS[props.pricingMethod]}</span>
      </button>
      <dialog
        ref={ref}
        onClose={() => setOpen(false)}
        aria-label={`Pricing worksheet: ${props.lineLabel}`}
        className="m-auto w-[min(64rem,96vw)] rounded-lg border-t-4 border-safety p-0 shadow-xl backdrop:bg-charcoal/50"
        data-testid="pricing-worksheet"
      >
        {open && <WorksheetBody {...props} onDone={() => setOpen(false)} />}
      </dialog>
    </>
  );
}

function WorksheetBody({
  quoteId, lineId, lineLabel, editable, rateName, pricingMethod, markups, onDone,
}: Parameters<typeof PricingWorksheetButton>[0] & { onDone: () => void }) {
  const [method, setMethod] = useState<Method>(pricingMethod);
  const [typed, setTyped] = useState<Typed>(
    () => Object.fromEntries(KEYS.map((k) => [k, { markup: markups[k], margin: null }])) as Typed,
  );
  const [whatIf, setWhatIf] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<number | null>(null);
  const [refreshing, startRefresh] = useTransition();
  const [refreshNote, setRefreshNote] = useState<string | null>(null);
  const [saved, saveAction, saving] = useActionState(saveWorksheetAction.bind(null, quoteId, lineId), undefined);
  const asked = useRef(0);

  // The settings as form fields: a row with a typed margin sends "<key>Margin", otherwise its markup.
  const fields: Record<string, string> = { pricingMethod: method };
  for (const k of KEYS) {
    if (typed[k].margin !== null && typed[k].margin!.trim() !== "") fields[`${k}Margin`] = typed[k].margin!;
    else fields[k] = typed[k].markup;
  }
  const fieldsKey = JSON.stringify(fields);
  const whatIfQty = /^\d+$/.test(whatIf.trim()) && Number(whatIf) >= 1 && Number(whatIf) <= 1_000_000 ? Number(whatIf) : null;
  const [version, setVersion] = useState(0);

  useEffect(() => {
    const ask = ++asked.current;
    const t = setTimeout(async () => {
      const r = await previewWorksheetAction(lineId, JSON.parse(fieldsKey), whatIfQty);
      if (ask !== asked.current) return; // a newer what-if is on its way
      if ("error" in r && r.error) setError(r.error);
      else if ("result" in r && r.result) {
        setError(null);
        setPreview(r.result);
      }
    }, 250);
    return () => clearTimeout(t);
  }, [lineId, fieldsKey, whatIfQty, version]);

  useEffect(() => {
    if (saved?.ok) onDone();
  }, [saved, onDone]);

  const sheets = preview?.sheets ?? [];
  const sheet = sheets.find((s) => s.quantity === picked) ?? (whatIfQty ? sheets.find((s) => s.quantity === whatIfQty) : undefined) ?? sheets[0];
  const canEdit = editable && (preview?.editable ?? true);
  const typedPrices = sheets.filter((s) => s.onQuote && s.typedPrice !== null);

  const setMarkup = (k: MarkupKey, v: string) => setTyped((t) => ({ ...t, [k]: { markup: v, margin: null } }));
  const setMargin = (k: MarkupKey, v: string, current: string) => setTyped((t) => ({ ...t, [k]: { markup: current, margin: v } }));

  const rowLabel = (r: WorksheetRow) =>
    ({
      labor: "Labor",
      burden: `Burden (${preview?.burdenPercent ?? "0"}% of labor)`,
      machine: "Machine and overhead",
      inHouse: `In-house work at the ${rateName} rate`,
      material: "Material",
      outside: "Outside services (subcontract)",
    })[r.key];

  return (
    <form action={saveAction} className="flex max-h-[90vh] flex-col">
      <header className="flex items-start justify-between gap-4 border-b border-slate-200 bg-charcoal px-5 py-3 text-offwhite">
        <div>
          <h2 className="text-lg font-semibold">Pricing worksheet</h2>
          <p className="text-sm text-offwhite/80">{lineLabel}</p>
        </div>
        <button type="button" onClick={onDone} className="rounded px-2 py-1 text-sm hover:bg-white/10" aria-label="Close the worksheet">✕</button>
      </header>

      <div className="space-y-4 overflow-y-auto px-5 py-4">
        <fieldset className="flex flex-wrap items-center gap-4" disabled={!canEdit}>
          <legend className="sr-only">Pricing method</legend>
          <span className="text-sm font-medium">Pricing method:</span>
          {(["BILLING_RATE", "COST_PLUS"] as const).map((m) => (
            <label key={m} className="flex items-center gap-2 text-sm">
              <input type="radio" name="pricingMethod" value={m} checked={method === m} onChange={() => setMethod(m)} />
              {METHOD_LABELS[m]}
            </label>
          ))}
          <span className="text-xs text-steel">
            {method === "BILLING_RATE"
              ? "In-house work is charged at the billing rate; material and outside services at cost plus markup."
              : "Every cost (labor, burden, machine, material, outside) gets its own markup."}
          </span>
        </fieldset>

        <div className="flex flex-wrap items-end gap-2" role="tablist" aria-label="Quantity">
          {sheets.map((s) => (
            <button
              key={s.quantity}
              type="button"
              role="tab"
              aria-selected={sheet?.quantity === s.quantity}
              onClick={() => setPicked(s.quantity)}
              className={`rounded-t-md border px-3 py-1.5 text-sm ${sheet?.quantity === s.quantity ? "border-charcoal bg-safety font-semibold" : "border-slate-300 bg-white hover:bg-slate-100"}`}
            >
              {s.quantity.toLocaleString("en-US")} pcs{s.onQuote ? "" : " (what-if)"}
            </button>
          ))}
          <label className="ml-2 flex items-center gap-2 text-sm">
            Try a quantity
            <input
              value={whatIf}
              onChange={(e) => { setWhatIf(e.target.value); setPicked(null); }}
              inputMode="numeric"
              placeholder="e.g. 50"
              className="w-24 rounded border border-slate-300 px-2 py-1 text-right"
              aria-label="What-if quantity"
            />
          </label>
        </div>

        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        {!sheet ? (
          <p className="text-sm text-steel">{preview ? "No quantities on this line yet. Type one in “Try a quantity” to see its price." : "Working it out…"}</p>
        ) : (
          <>
            <table className="w-full text-sm" data-testid="worksheet-rows">
              <thead>
                <tr className="border-b-2 border-safety bg-charcoal text-left text-offwhite">
                  <th className="px-2 py-1.5">Cost</th>
                  <th className="px-2 py-1.5 text-right">Cost $</th>
                  <th className="px-2 py-1.5 text-right">Markup %</th>
                  <th className="px-2 py-1.5 text-right">Margin %</th>
                  <th className="px-2 py-1.5 text-right">Price $</th>
                  <th className="px-2 py-1.5 text-right">Profit $</th>
                </tr>
              </thead>
              <tbody>
                {sheet.rows.map((r) => {
                  const k = r.markupKey;
                  const t = k ? typed[k] : null;
                  // the margin box sets the markup, except on the billing rate row (its margin is against the true cost)
                  const marginEditable = k !== null && r.key !== "inHouse";
                  return (
                    <tr key={r.key} data-testid="worksheet-row" className={`border-b border-slate-200 ${k ? "" : "text-steel"}`}>
                      <td className={`px-2 py-1.5 ${k ? "font-medium" : "pl-6"}`}>
                        {rowLabel(r)}
                        {r.billed !== null && <span className="block text-xs font-normal text-steel">{formatMoney(r.billed)} at the billing rate, before markup</span>}
                        {!k && <span className="block text-xs">cost only: charged through the billing rate below</span>}
                      </td>
                      <td className="px-2 py-1.5 text-right">{formatMoney(r.cost)}</td>
                      <td className="px-2 py-1.5 text-right">
                        {k && t ? (
                          <input
                            aria-label={`Markup % on ${rowLabel(r)}`}
                            inputMode="decimal"
                            disabled={!canEdit}
                            value={t.margin !== null ? (r.markupPercent ?? t.markup) : t.markup}
                            onChange={(e) => setMarkup(k, e.target.value)}
                            className="w-20 rounded border border-slate-300 px-2 py-1 text-right disabled:bg-slate-50"
                          />
                        ) : "—"}
                      </td>
                      <td className="px-2 py-1.5 text-right">
                        {k && t && marginEditable ? (
                          <input
                            aria-label={`Margin % on ${rowLabel(r)}`}
                            inputMode="decimal"
                            disabled={!canEdit}
                            value={t.margin ?? r.marginPercent ?? ""}
                            onChange={(e) => setMargin(k, e.target.value, r.markupPercent ?? t.markup)}
                            className="w-20 rounded border border-slate-300 px-2 py-1 text-right disabled:bg-slate-50"
                          />
                        ) : r.marginPercent !== null ? `${r.marginPercent}%` : "—"}
                      </td>
                      <td className="px-2 py-1.5 text-right">{r.price === null ? "—" : formatMoney(r.price)}</td>
                      <td className="px-2 py-1.5 text-right">{r.profit === null ? "—" : formatMoney(r.profit)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>

            <div className="grid gap-3 rounded-lg border-2 border-charcoal/20 bg-offwhite p-3 sm:grid-cols-5" data-testid="worksheet-totals">
              <Total label="Total cost" value={formatMoney(sheet.cost)} />
              <Total label="Suggested price each" value={formatMoney(sheet.calculatedUnitPrice)} strong />
              <Total label={`Total for ${sheet.quantity.toLocaleString("en-US")}`} value={formatMoney(sheet.calculatedTotal)} />
              <Total label="Profit" value={formatMoney(sheet.profit)} strong />
              <Total label="Margin" value={sheet.marginPercent === null ? "—" : `${sheet.marginPercent}%`} />
            </div>
            <p className="text-xs text-steel">Hours for this quantity: {sheet.hours} (setup once, plus run time for every piece).</p>

            {sheet.typedPrice !== null && (
              <p className="text-sm text-amber-800">
                This quantity has a typed price of {formatMoney(sheet.typedPrice)}, which the quote uses instead of the worksheet&apos;s.
              </p>
            )}
            {sheet.stepsWithoutLaborCost > 0 && (
              <div className="rounded-md border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900" data-testid="worksheet-no-labor-cost">
                {sheet.stepsWithoutLaborCost === 1 ? "1 step has" : `${sheet.stepsWithoutLaborCost} steps have`} no standard labor
                cost, so the billing rate counts as its labor cost (no burden or machine split). Fill in “Standard labor cost” on the
                work center, then update the cost rates here.
              </div>
            )}
          </>
        )}
        {canEdit && (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <button
              type="button"
              disabled={refreshing}
              onClick={() =>
                startRefresh(async () => {
                  const r = await refreshCostRatesAction(quoteId, lineId);
                  setRefreshNote(r?.error ?? r?.ok ?? null);
                  setVersion((v) => v + 1);
                })
              }
              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 hover:bg-slate-100 disabled:opacity-60"
            >
              Update cost rates from the work centers
            </button>
            <span className="text-xs text-steel">Copies today&apos;s standard labor cost, machine rate and burden % onto this line&apos;s steps.</span>
            {refreshNote && <span role="status" className="text-xs">{refreshNote}</span>}
          </div>
        )}
      </div>

      {Object.entries(fields).map(([name, value]) => (name === "pricingMethod" ? null : <input key={name} type="hidden" name={name} value={value} />))}
      <footer className="flex flex-wrap items-center justify-end gap-3 border-t border-slate-200 bg-white px-5 py-3">
        {saved?.error && <p role="alert" className="mr-auto text-sm text-red-700">{saved.error}</p>}
        {canEdit && typedPrices.length > 0 && (
          <label className="mr-auto flex items-center gap-2 text-sm">
            <input type="checkbox" name="clearTypedPrices" />
            Replace the typed prices ({typedPrices.map((s) => s.quantity.toLocaleString("en-US")).join(", ")} pcs) with the worksheet&apos;s
          </label>
        )}
        <button type="button" onClick={onDone} className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm hover:bg-slate-100">
          {canEdit ? "Cancel" : "Close"}
        </button>
        {canEdit && (
          <button disabled={saving || Boolean(error)} className="rounded-md bg-safety px-4 py-2 text-sm font-semibold text-charcoal hover:bg-safety-dark disabled:opacity-60">
            {saving ? "Saving…" : "Save to the quote line"}
          </button>
        )}
      </footer>
    </form>
  );
}

function Total({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div>
      <div className="text-xs text-steel">{label}</div>
      <div className={strong ? "text-lg font-bold" : "text-base font-medium"}>{value}</div>
    </div>
  );
}
