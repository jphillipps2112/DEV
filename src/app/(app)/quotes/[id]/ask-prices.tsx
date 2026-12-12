"use client";

import Link from "next/link";
import { startTransition, useActionState, useEffect, useMemo, useRef, useState } from "react";
import type { FormState } from "@/components/form";
import { bigButton } from "@/components/part-search";
import { askFromQuoteAction, quoteRowSuggestionAction, usePriceOnQuoteAction, type AskResult } from "../../rfqs/actions";

export type AskContext = {
  suppliers: { id: string; name: string }[];
  /** Requests with draft RFQs (one per supplier) the row can be added to. */
  drafts: { id: string; label: string; suppliers: string[] }[];
};

export type RowRfq = {
  rfqId: string;
  rfqLineId: string;
  label: string;
  status: string;
  asked: number;
  priced: number;
  best: { supplier: string; price: string; perQuoteUnit: string; unit: string; leadDays: number | null } | null;
};

const STATUS: Record<string, string> = { DRAFT: "draft", SENT: "sent", ACCEPTED: "accepted", NOT_CHOSEN: "not chosen", CLOSED: "closed" };
const link = "text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal";

/** Under a quote material or outside service: the RFQs asked for it, the best price so far, and "Use" to bring it onto the quote. */
export function RowRfqs({ quoteId, rfqs, rowUnit, editable }: { quoteId: string; rfqs: RowRfq[]; rowUnit: string; editable: boolean }) {
  if (rfqs.length === 0) return null;
  return (
    <span className="mt-0.5 block space-y-0.5 text-xs text-steel" data-testid="row-rfqs">
      {rfqs.map((r) => (
        <span key={r.rfqLineId} className="flex flex-wrap items-center gap-x-2">
          <span>
            <Link href={`/rfqs/${r.rfqId}${r.asked > 1 ? "/compare" : ""}`} className={link}>{r.label}</Link> · {STATUS[r.status] ?? r.status} · {r.priced} of {r.asked} priced
            {r.best && (
              <>
                {" · "}
                <span className="font-medium text-charcoal" data-testid="row-rfq-best">
                  ${r.best.price}/{r.best.unit} {r.best.supplier}
                  {r.best.unit !== rowUnit ? ` = $${r.best.perQuoteUnit}/${rowUnit}` : ""}
                  {r.best.leadDays !== null ? `, ${r.best.leadDays} days` : ""}
                </span>
              </>
            )}
          </span>
          {editable && r.best && <UsePriceButton rfqId={r.rfqId} quoteId={quoteId} rfqLineId={r.rfqLineId} label={`Use $${r.best.perQuoteUnit}`} />}
        </span>
      ))}
    </span>
  );
}

export function UsePriceButton({ rfqId, quoteId, rfqLineId, label }: { rfqId: string; quoteId: string; rfqLineId: string; label: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(usePriceOnQuoteAction.bind(null, rfqId, quoteId, rfqLineId), undefined);
  return (
    <form action={action} className="inline-flex items-center gap-2">
      <button disabled={pending} className="rounded border border-slate-300 bg-white px-2 py-0.5 text-xs text-charcoal hover:bg-slate-100 disabled:opacity-60">{label}</button>
      {state?.error && <span role="alert" className="text-red-700">{state.error}</span>}
      {state?.ok && <span role="status" className="text-green-800">{state.ok}</span>}
    </form>
  );
}

/** "Ask for prices": a window to send a quote's material or outside service to suppliers on an RFQ. */
export function AskPricesButton({ quoteId, kind, rowId, ctx }: { quoteId: string; kind: "material" | "outside"; rowId: string; ctx: AskContext }) {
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
      <button type="button" onClick={() => setOpen(true)} className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm hover:bg-slate-100">
        Ask for prices
      </button>
      <dialog
        ref={ref}
        onClose={() => setOpen(false)}
        aria-label="Ask suppliers for prices"
        className="m-auto w-[min(44rem,96vw)] rounded-lg border-t-4 border-safety p-0 shadow-xl backdrop:bg-charcoal/50"
        data-testid="ask-prices"
      >
        {open && <AskBody quoteId={quoteId} kind={kind} rowId={rowId} ctx={ctx} onClose={() => setOpen(false)} />}
      </dialog>
    </>
  );
}

type Suggestion = { description: string; quantity: string; unit: string; note: string };

function AskBody({ quoteId, kind, rowId, ctx, onClose }: { quoteId: string; kind: "material" | "outside"; rowId: string; ctx: AskContext; onClose: () => void }) {
  const [s, setS] = useState<Suggestion | null>(null);
  const [loadError, setLoadError] = useState("");
  const [requestId, setRequestId] = useState("");
  const [q, setQ] = useState("");
  const [state, action, pending] = useActionState<AskResult, FormData>(askFromQuoteAction.bind(null, quoteId, kind, rowId), undefined);
  useEffect(() => {
    let live = true;
    quoteRowSuggestionAction(kind, rowId).then((r) => {
      if (!live) return;
      if ("error" in r) setLoadError(r.error ?? "");
      else setS(r);
    });
    return () => { live = false; };
  }, [kind, rowId]);
  const shown = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return ctx.suppliers.filter((x) => words.every((w) => x.name.toLowerCase().includes(w)));
  }, [q, ctx.suppliers]);
  const draft = ctx.drafts.find((d) => d.id === requestId);

  return (
    <div className="space-y-4 p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Ask suppliers for prices</h2>
          <p className="text-sm text-steel">
            Puts this {kind === "material" ? "material" : "outside service"} on an RFQ to each supplier ticked. When the replies are in, “Use” (or accepting an RFQ) brings the price back onto this quote.
          </p>
        </div>
        <button type="button" onClick={onClose} className="rounded-md px-3 py-1.5 text-sm hover:bg-slate-100">Close</button>
      </div>
      {loadError && <p role="alert" className="text-sm text-red-700">{loadError}</p>}
      {!s && !loadError && <p className="text-sm text-steel">Loading…</p>}
      {s && state?.rfq ? (
        <div className="space-y-3">
          <p role="status" className="text-green-800" data-testid="ask-prices-done">{state.ok}</p>
          <p className="text-sm text-steel">Print each RFQ for its supplier, and mark it as sent.</p>
          <div className="flex gap-3">
            <Link href={`/rfqs/${state.rfq.id}`} onClick={onClose} className={bigButton}>Open {state.rfq.label.split(", ")[0]}</Link>
            <button type="button" onClick={onClose} className="rounded-md px-3 py-2 text-sm hover:bg-slate-100">Back to the quote</button>
          </div>
        </div>
      ) : s && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            startTransition(() => action(fd));
          }}
          className="space-y-4"
        >
          <p className="font-medium">{s.description}</p>
          <div className="flex flex-wrap items-end gap-4">
            <label className="flex flex-col text-sm">Quantity to ask for ({s.unit})
              <input name="quantity" defaultValue={s.quantity} inputMode="decimal" className="w-32 rounded-md border border-slate-300 px-2 py-1.5 text-right" />
            </label>
            <label className="flex flex-col text-sm">Put it on
              <select name="requestId" value={requestId} onChange={(e) => setRequestId(e.target.value)} className="rounded-md border border-slate-300 bg-white px-2 py-1.5">
                <option value="">New RFQs</option>
                {ctx.drafts.map((d) => <option key={d.id} value={d.id}>{d.label} (draft{d.suppliers.length ? `: ${d.suppliers.join(", ")}` : ""})</option>)}
              </select>
            </label>
            {!requestId && (
              <label className="flex flex-col text-sm">Respond by
                <input name="respondBy" type="date" className="rounded-md border border-slate-300 px-2 py-1.5" />
              </label>
            )}
          </div>
          <label className="flex flex-col text-sm">Note for the supplier
            <input name="note" defaultValue={s.note} className="rounded-md border border-slate-300 px-2 py-1.5" />
          </label>
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">
              Suppliers to ask{draft ? ` (besides ${draft.suppliers.join(", ") || "none yet"})` : ""}
            </legend>
            {ctx.suppliers.length > 8 && (
              <input value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find a supplier" placeholder="Find a supplier" className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm" />
            )}
            {ctx.suppliers.length === 0 ? (
              <p className="text-sm text-steel">No suppliers yet. Add them under Purchasing → Suppliers.</p>
            ) : (
              <div className="grid max-h-56 gap-1 overflow-y-auto sm:grid-cols-2">
                {ctx.suppliers.map((x) => (
                  <label key={x.id} className={`flex items-center gap-2 text-sm ${shown.includes(x) ? "" : "hidden"}`}>
                    <input type="checkbox" name="supplierId" value={x.id} /> {x.name}
                  </label>
                ))}
              </div>
            )}
          </fieldset>
          {state?.error && <p role="alert" className="text-sm text-red-700">{state.fields ? Object.values(state.fields)[0] : state.error}</p>}
          <div className="flex gap-3">
            <button disabled={pending} className={bigButton}>{requestId ? "Add to the RFQs" : "Start the RFQs"}</button>
            <button type="button" onClick={onClose} className="rounded-md px-3 py-2 text-sm hover:bg-slate-100">Cancel</button>
          </div>
        </form>
      )}
    </div>
  );
}
