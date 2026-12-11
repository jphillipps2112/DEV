"use client";

import { useActionState } from "react";
import { formatMoney } from "@/lib/money";
import { Field, FormError, FormSuccess, SubmitButton } from "@/components/form";
import { createMiscChargeAction, setMiscChargeActiveAction, updateMiscChargeAction } from "./actions";

export function MiscChargeRow({ id, name, defaultAmount, active, canEdit }: { id: string; name: string; defaultAmount: string; active: boolean; canEdit: boolean }) {
  const [state, action, pending] = useActionState(updateMiscChargeAction.bind(null, id), undefined);
  const [toggleState, toggle, toggling] = useActionState(setMiscChargeActiveAction.bind(null, id, !active), undefined);
  return (
    <tr className="border-t border-slate-100" data-testid="misc-charge-row">
      <td className="px-4 py-2">
        {canEdit ? (
          <form action={action} className="flex flex-wrap items-center gap-2">
            <input name="name" aria-label={`Name of ${name}`} defaultValue={name} className="w-56 rounded-md border border-slate-300 px-2 py-1" />
            <span className="text-slate-500">$</span>
            <input name="defaultAmount" aria-label={`Usual amount for ${name}`} defaultValue={defaultAmount} inputMode="decimal"
              className="w-28 rounded-md border border-slate-300 px-2 py-1 text-right tabular-nums" />
            <button disabled={pending} className="rounded-md border border-slate-300 bg-white px-2 py-1 text-sm hover:bg-slate-100">Save</button>
            {state?.ok && <span role="status" className="text-sm text-green-800">{state.ok}</span>}
            {(state?.error || state?.fields) && <span role="alert" className="text-sm text-red-700">{state.fields ? Object.values(state.fields)[0] : state.error}</span>}
          </form>
        ) : (
          <>{name} · {formatMoney(defaultAmount)}</>
        )}
      </td>
      <td className="px-4 py-2 text-sm">{active ? "In use" : <span className="text-amber-800">Not offered</span>}</td>
      <td className="px-4 py-2 text-right">
        {canEdit && (
          <form action={toggle}>
            <button disabled={toggling} className="rounded-md px-2 py-1 text-sm text-slate-700 hover:bg-slate-100">{active ? "Stop using" : "Use again"}</button>
          </form>
        )}
        {toggleState?.error && <p role="alert" className="text-sm text-red-700">{toggleState.error}</p>}
      </td>
    </tr>
  );
}

export function AddMiscChargeForm() {
  const [state, action, pending] = useActionState(createMiscChargeAction, undefined);
  return (
    <form action={action} key={state?.ok ?? ""} className="flex flex-wrap items-end gap-3" data-testid="add-misc-charge">
      <div className="w-56"><Field label="New charge" name="name" placeholder="e.g. One-time tooling" error={state?.fields?.name} /></div>
      <div className="w-36"><Field label="Usual amount ($)" name="defaultAmount" inputMode="decimal" placeholder="e.g. 250" error={state?.fields?.defaultAmount} /></div>
      <div className="w-36"><SubmitButton pending={pending}>Add charge</SubmitButton></div>
      <div className="w-full"><FormError message={state?.fields ? undefined : state?.error} /><FormSuccess message={state?.ok} /></div>
    </form>
  );
}
