"use client";

import { useActionState } from "react";
import { Field, FormError, FormSuccess, SubmitButton } from "@/components/form";
import { createBillingRateAction, renameBillingRateAction, setBillingRateActiveAction, setRateOnAllAction } from "./actions";

export function BillingRateRow({ id, name, isStandard, active, canEdit }: { id: string; name: string; isStandard: boolean; active: boolean; canEdit: boolean }) {
  const [state, action, pending] = useActionState(renameBillingRateAction.bind(null, id), undefined);
  const [toggleState, toggle, toggling] = useActionState(setBillingRateActiveAction.bind(null, id, !active), undefined);
  return (
    <tr className="border-t border-slate-100" data-testid="billing-rate-row">
      <td className="px-4 py-2">
        {canEdit ? (
          <form action={action} className="flex flex-wrap items-center gap-2">
            <input name="name" aria-label={`Name of the ${name} rate`} defaultValue={name} className="w-48 rounded-md border border-slate-300 px-2 py-1" />
            <button disabled={pending} className="rounded-md border border-slate-300 bg-white px-2 py-1 text-sm hover:bg-slate-100">Save</button>
            {state?.ok && <span role="status" className="text-sm text-green-800">{state.ok}</span>}
            {(state?.error || state?.fields) && <span role="alert" className="text-sm text-red-700">{state.fields ? Object.values(state.fields)[0] : state.error}</span>}
          </form>
        ) : (
          name
        )}
        {canEdit && !isStandard && active && <SetOnAllForm id={id} name={name} />}
      </td>
      <td className="px-4 py-2 text-sm text-slate-600">
        {isStandard ? "Standard: the work center's main rate; used when a quote picks nothing else" : active ? "In use" : <span className="text-amber-800">Not offered on quotes</span>}
      </td>
      <td className="px-4 py-2 text-right">
        {canEdit && !isStandard && (
          <form action={toggle}>
            <button disabled={toggling} className="rounded-md px-2 py-1 text-sm text-slate-700 hover:bg-slate-100">{active ? "Stop using" : "Use again"}</button>
          </form>
        )}
        {toggleState?.error && <p role="alert" className="text-sm text-red-700">{toggleState.error}</p>}
      </td>
    </tr>
  );
}

function SetOnAllForm({ id, name }: { id: string; name: string }) {
  const [state, action, pending] = useActionState(setRateOnAllAction.bind(null, id), undefined);
  return (
    <form
      action={action}
      onSubmit={(e) => {
        if (!confirm(`Set ${name} to this price on every work center? Prices already set for ${name} are replaced.`)) e.preventDefault();
      }}
      className="mt-2 flex flex-wrap items-center gap-2"
      data-testid="set-on-all"
    >
      <span className="text-sm text-slate-600">Set every work center to $</span>
      <input name="amount" aria-label={`${name} price for every work center`} inputMode="decimal" placeholder="e.g. 140"
        className="w-24 rounded-md border border-slate-300 px-2 py-1 text-right text-sm tabular-nums" />
      <span className="text-sm text-slate-600">/h</span>
      <button disabled={pending} className="rounded-md border border-slate-300 bg-white px-2 py-1 text-sm hover:bg-slate-100">Set on all</button>
      {state?.ok && <span role="status" className="text-sm text-green-800">{state.ok}</span>}
      {state?.error && <span role="alert" className="text-sm text-red-700">{state.error}</span>}
    </form>
  );
}

export function AddBillingRateForm() {
  const [state, action, pending] = useActionState(createBillingRateAction, undefined);
  return (
    <form action={action} key={state?.ok ?? ""} className="flex flex-wrap items-end gap-3" data-testid="add-billing-rate">
      <div className="w-56"><Field label="New billing rate" name="name" placeholder="e.g. Rush" error={state?.fields?.name} /></div>
      <div className="w-56"><Field label="Price on every work center ($/h)" name="amount" inputMode="decimal" placeholder="Optional, e.g. 140" /></div>
      <div className="w-40"><SubmitButton pending={pending}>Add billing rate</SubmitButton></div>
      <div className="w-full"><FormError message={state?.fields ? undefined : state?.error} /><FormSuccess message={state?.ok} /></div>
    </form>
  );
}
