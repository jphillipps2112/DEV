"use client";

import { startTransition, useActionState, useCallback, useEffect, useState } from "react";
import { Field, FormError, SubmitButton } from "@/components/form";
import { ActionButton } from "@/components/action-button";
import { bigButton, PartSearchDialog, SearchIcon } from "@/components/part-search";
import { listIcon, RequirementsDialog, type RequirementOption } from "@/components/requirement-search";
import {
  acceptRfqAction, addRfqPartAction, addRfqQuickLineAction, addRfqRequirementsAction, askAnotherSupplierAction, removeRfqLineAction, setRfqStatusAction,
} from "../actions";

export function RfqStatusButtons({ id, status }: { id: string; status: string }) {
  return (
    <div className="flex flex-wrap gap-2">
      {status === "DRAFT" && <ActionButton action={setRfqStatusAction.bind(null, id, "SENT")}>Mark as sent</ActionButton>}
      {status === "SENT" && <ActionButton action={setRfqStatusAction.bind(null, id, "DRAFT")}>Back to draft</ActionButton>}
      {status === "SENT" && (
        <ActionButton action={setRfqStatusAction.bind(null, id, "CLOSED")} confirmText="Close this RFQ without accepting it?">Close RFQ</ActionButton>
      )}
      {(status === "CLOSED" || status === "NOT_CHOSEN" || status === "ACCEPTED") && (
        <ActionButton action={setRfqStatusAction.bind(null, id, "SENT")} confirmText="Reopen this RFQ? It goes back to Sent.">Reopen</ActionButton>
      )}
      {(status === "DRAFT" || status === "SENT") && (
        <ActionButton action={setRfqStatusAction.bind(null, id, "CANCELLED")} confirmText="Cancel this RFQ?" tone="danger">Cancel RFQ</ActionButton>
      )}
    </div>
  );
}

/** "Accept this RFQ": makes the purchase order and opens it; the request's other RFQs become Not chosen. */
export function AcceptRfqButton({ id, label, supplier, others }: { id: string; label: string; supplier: string; others: number }) {
  const [state, action, pending] = useActionState(acceptRfqAction.bind(null, id), undefined);
  const confirmText =
    `Accept ${label} from ${supplier}? Its priced lines become a draft purchase order (lines asked for a quote put their price on the quote)` +
    (others > 0 ? `, and the other ${others === 1 ? "RFQ" : `${others} RFQs`} in this request ${others === 1 ? "is" : "are"} marked Not chosen.` : ".");
  return (
    <form action={action} onSubmit={(e) => { if (!confirm(confirmText)) e.preventDefault(); }} className="inline-block">
      <button disabled={pending} className="whitespace-nowrap rounded-md bg-safety px-3 py-1.5 text-sm font-medium text-charcoal hover:bg-safety-dark disabled:opacity-60">
        Accept this RFQ
      </button>
      {state?.error && <p role="alert" className="mt-1 max-w-64 text-sm text-red-700">{state.error}</p>}
    </form>
  );
}

/** "Ask another supplier": a new RFQ with the same lines, linked to this one; opens it. */
export function AskAnotherSupplierForm({ id, suppliers }: { id: string; suppliers: { value: string; label: string }[] }) {
  const [state, action, pending] = useActionState(askAnotherSupplierAction.bind(null, id), undefined);
  const [open, setOpen] = useState(false);
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="whitespace-nowrap rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm hover:bg-slate-100">
        Ask another supplier
      </button>
    );
  }
  return (
    <form action={action} className="flex flex-wrap items-center gap-2 text-sm" data-testid="ask-another-supplier">
      <select name="supplierId" defaultValue="" aria-label="Supplier to ask" className="max-w-60 rounded-md border border-slate-300 bg-white px-2 py-1.5">
        <option value="">Choose a supplier…</option>
        {suppliers.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
      </select>
      <button disabled={pending} className="rounded-md bg-safety px-3 py-1.5 font-medium text-charcoal hover:bg-safety-dark disabled:opacity-60">Make RFQ</button>
      <button type="button" onClick={() => setOpen(false)} className="rounded-md px-2 py-1.5 hover:bg-slate-100">Cancel</button>
      {state?.error && <p role="alert" className="w-full text-red-700">{state.error}</p>}
    </form>
  );
}

export function RemoveRfqLineButton({ id, lineId }: { id: string; lineId: string }) {
  return <ActionButton action={removeRfqLineAction.bind(null, id, lineId)} tone="danger">Remove</ActionButton>;
}

/** Under a draft RFQ's lines: SEARCH JOB REQUIREMENTS, PART SEARCH and QUICK PART, as on a purchase order. */
export function RfqAddButtons({
  id, requirements, productClasses,
}: { id: string; requirements: RequirementOption[]; productClasses: { id: string; name: string }[] }) {
  const [reqs, setReqs] = useState(false);
  const [search, setSearch] = useState(false);
  const [quick, setQuick] = useState(false);
  const closeQuick = useCallback(() => setQuick(false), []);
  return (
    <div className="space-y-3" data-testid="rfq-add">
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className={bigButton} onClick={() => setReqs(true)}>
          {listIcon} Search job requirements{requirements.length > 0 ? ` (${requirements.length})` : ""}
        </button>
        <button type="button" className={bigButton} onClick={() => setSearch(true)}>
          <SearchIcon /> Part search
        </button>
        <button type="button" className={bigButton} onClick={() => setQuick((v) => !v)} aria-expanded={quick}>
          <span aria-hidden="true">＋</span> Quick part
        </button>
      </div>
      {quick && <RfqQuickPartForm id={id} onClose={closeQuick} />}
      <RequirementsDialog
        open={reqs}
        onClose={() => setReqs(false)}
        requirements={requirements}
        onAdd={(ids) => addRfqRequirementsAction(id, ids)}
        addTo="to this RFQ"
        intro="Material and outside services jobs are waiting to have bought. Tick them to ask for prices: one line per part (rounded up to whole buy units and the minimum order), with each job’s share kept for the purchase order. A part already on this RFQ gets the jobs added to its line."
      />
      <PartSearchDialog
        open={search}
        onClose={() => setSearch(false)}
        purpose="ANY"
        productClasses={productClasses}
        intro="Any part, active revisions only. Type the quantity (in the part's buy unit) first; each Add makes a line."
        quantityLabel="Quantity"
        addedTo="the RFQ"
        emptyHint="Try fewer words or another filter, or add a Quick part."
        onAdd={(partId, extra) => addRfqPartAction(id, partId, { quantity: extra.quantity })}
      />
    </div>
  );
}

function RfqQuickPartForm({ id, onClose }: { id: string; onClose: () => void }) {
  const [state, action, pending] = useActionState(addRfqQuickLineAction.bind(null, id), undefined);
  useEffect(() => {
    if (state?.ok) onClose();
  }, [state, onClose]);
  const err = (k: string) => state?.fields?.[k];
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        startTransition(() => action(fd));
      }}
      className="space-y-3 rounded-lg border border-safety/60 bg-white p-4 shadow-sm"
      data-testid="quick-part"
    >
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="font-semibold">Quick part</h3>
        <p className="text-xs text-steel">Something not in the part master (tooling, a service, a part not set up yet).</p>
      </div>
      <FormError message={state?.fields ? undefined : state?.error} />
      <div className="grid gap-3 sm:grid-cols-[2fr_7rem_6rem_2fr]">
        <Field label="What" name="description" placeholder="e.g. Heat treat to 28-32 HRC" error={err("description")} />
        <Field label="Quantity" name="quantity" inputMode="decimal" error={err("quantity")} />
        <Field label="Unit" name="unit" placeholder="ea" error={err("unit")} />
        <Field label="Note for the supplier" name="note" error={err("note")} />
      </div>
      <div className="flex items-center gap-3">
        <div className="w-40"><SubmitButton pending={pending}>Add to RFQ</SubmitButton></div>
        <button type="button" onClick={onClose} className="rounded-md px-3 py-2 text-sm hover:bg-slate-100">Close</button>
      </div>
    </form>
  );
}
