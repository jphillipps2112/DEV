"use client";

import { startTransition, useActionState, useCallback, useEffect, useState } from "react";
import { Field, FormError, SubmitButton } from "@/components/form";
import { ActionButton } from "@/components/action-button";
import { bigButton, PartSearchDialog, SearchIcon } from "@/components/part-search";
import { listIcon, RequirementsDialog, type RequirementOption } from "@/components/requirement-search";
import {
  addRfqPartAction, addRfqQuickLineAction, addRfqRequirementsAction, addRfqSupplierAction, awardRfqLineAction, createPosFromRfqAction,
  removeRfqLineAction, removeRfqSupplierAction, saveSupplierPricesAction, setRfqStatusAction,
} from "../actions";

export function RfqStatusButtons({ id, status }: { id: string; status: string }) {
  return (
    <div className="flex flex-wrap gap-2">
      {status === "DRAFT" && <ActionButton action={setRfqStatusAction.bind(null, id, "SENT")} tone="primary">Mark as sent</ActionButton>}
      {status === "SENT" && <ActionButton action={setRfqStatusAction.bind(null, id, "DRAFT")}>Back to draft</ActionButton>}
      {status === "SENT" && (
        <ActionButton action={setRfqStatusAction.bind(null, id, "CLOSED")} confirmText="Close this RFQ? Lines not yet on a purchase order won't be ordered from it.">Close RFQ</ActionButton>
      )}
      {status === "CLOSED" && <ActionButton action={setRfqStatusAction.bind(null, id, "SENT")}>Reopen</ActionButton>}
      {(status === "DRAFT" || status === "SENT") && (
        <ActionButton action={setRfqStatusAction.bind(null, id, "CANCELLED")} confirmText="Cancel this RFQ?" tone="danger">Cancel RFQ</ActionButton>
      )}
    </div>
  );
}

/** "Create purchase orders": shows which POs were made. */
export function CreatePosButton({ id }: { id: string }) {
  const [state, action, pending] = useActionState(createPosFromRfqAction.bind(null, id), undefined);
  return (
    <form action={action} className="inline-block">
      <button disabled={pending} className="rounded-md bg-safety px-3 py-1.5 text-sm font-medium text-charcoal hover:bg-safety-dark disabled:opacity-60">Create purchase orders</button>
      {state?.error && <p role="alert" className="mt-1 text-sm text-red-700">{state.error}</p>}
      {state?.ok && <p role="status" className="mt-1 text-sm text-green-800" data-testid="rfq-pos-made">{state.ok}</p>}
    </form>
  );
}

export function AddRfqSupplierForm({ id, suppliers }: { id: string; suppliers: { value: string; label: string }[] }) {
  const [state, action, pending] = useActionState(addRfqSupplierAction.bind(null, id), undefined);
  return (
    <form action={action} key={state?.ok ? JSON.stringify(state) : "form"} className="flex flex-wrap items-end gap-2 text-sm" data-testid="add-rfq-supplier">
      <label className="flex flex-col">Ask another supplier
        <select name="supplierId" defaultValue="" className="max-w-72 rounded-md border border-slate-300 bg-white px-2 py-1.5">
          <option value="">Choose…</option>
          {suppliers.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
        </select>
      </label>
      <button disabled={pending} className="rounded-md border border-slate-300 bg-white px-3 py-1.5 hover:bg-slate-100 disabled:opacity-60">Add supplier</button>
      {state?.error && <p role="alert" className="w-full text-red-700">{state.error}</p>}
    </form>
  );
}

export function RemoveRfqSupplierButton({ id, rfqSupplierId, name }: { id: string; rfqSupplierId: string; name: string }) {
  return (
    <ActionButton action={removeRfqSupplierAction.bind(null, id, rfqSupplierId)} confirmText={`Take ${name} off this RFQ? Any prices entered for them are removed.`} tone="danger">
      Remove
    </ActionButton>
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

/** One supplier's reply: a price, lead time and note per line. A failed save keeps what was typed. */
export function SupplierPricesForm({
  id, rfqSupplierId, name, lines,
}: {
  id: string;
  rfqSupplierId: string;
  name: string;
  lines: { id: string; sequence: number; description: string; quantity: string; unit: string; unitPrice: string; leadDays: string; note: string }[];
}) {
  const [state, action, pending] = useActionState(saveSupplierPricesAction.bind(null, id, rfqSupplierId, lines.map((l) => l.id)), undefined);
  const input = "rounded-md border border-slate-300 bg-white px-2 py-1";
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        startTransition(() => action(fd));
      }}
      className="space-y-2"
      data-testid="supplier-prices"
      aria-label={`${name}'s prices`}
    >
      <table className="w-full text-sm">
        <thead className="text-left text-steel">
          <tr><th className="py-1 pr-2">Line</th><th className="py-1 pr-2">Price per unit ($)</th><th className="py-1 pr-2">Lead time (days)</th><th className="py-1">Note</th></tr>
        </thead>
        <tbody>
          {lines.map((l) => (
            <tr key={l.id} className="border-t border-slate-100">
              <td className="py-1 pr-2">{l.sequence} · {l.description} <span className="text-steel">({l.quantity} {l.unit})</span></td>
              <td className="py-1 pr-2"><input name={`${l.id}.unitPrice`} aria-label={`${name} price, line ${l.sequence}`} defaultValue={l.unitPrice} inputMode="decimal" className={`${input} w-28 text-right`} /></td>
              <td className="py-1 pr-2"><input name={`${l.id}.leadDays`} aria-label={`${name} lead time, line ${l.sequence}`} defaultValue={l.leadDays} inputMode="numeric" className={`${input} w-20 text-right`} /></td>
              <td className="py-1"><input name={`${l.id}.note`} aria-label={`${name} note, line ${l.sequence}`} defaultValue={l.note} className={`${input} w-full`} /></td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="flex items-center gap-3">
        <button disabled={pending} className="rounded-md bg-charcoal px-3 py-1.5 text-sm text-offwhite hover:bg-black disabled:opacity-60">Save {name}&apos;s prices</button>
        {state?.ok && <span role="status" className="text-sm text-green-800">{state.ok}</span>}
        {(state?.error || state?.fields) && <span role="alert" className="text-sm text-red-700">{state.fields ? Object.values(state.fields)[0] : state.error}</span>}
      </div>
    </form>
  );
}

/** Which supplier a line is ordered from (blank = the lowest price). Saves when changed. */
export function AwardSelect({
  id, lineId, value, options, lowestLabel,
}: { id: string; lineId: string; value: string; options: { value: string; label: string }[]; lowestLabel: string }) {
  const [state, action, pending] = useActionState(awardRfqLineAction.bind(null, id, lineId), undefined);
  return (
    <form action={action}>
      <select
        name="supplier"
        defaultValue={value}
        disabled={pending}
        aria-label="Order from"
        onChange={(e) => e.currentTarget.form?.requestSubmit()}
        className="max-w-56 rounded-md border border-slate-300 bg-white px-2 py-1 text-sm"
      >
        <option value="">{lowestLabel}</option>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
      {state?.error && <p role="alert" className="text-xs text-red-700">{state.error}</p>}
    </form>
  );
}
