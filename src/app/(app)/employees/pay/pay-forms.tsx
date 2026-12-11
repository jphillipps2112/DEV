"use client";

import { useActionState } from "react";
import { Field, FormError, FormSuccess, SubmitButton } from "@/components/form";
import { createRateClassAction, setBurdenAction, setRateClassActiveAction, updateRateClassAction } from "../actions";

export function BurdenForm({ value }: { value: string }) {
  const [state, action, pending] = useActionState(setBurdenAction, undefined);
  return (
    <form action={action} className="flex flex-wrap items-end gap-3" data-testid="burden-form">
      <div className="w-48">
        <Field label="Labor burden %" name="laborBurdenPercent" inputMode="decimal" defaultValue={value} error={state?.fields?.laborBurdenPercent} />
      </div>
      <div className="w-32"><SubmitButton pending={pending}>Save</SubmitButton></div>
      <div className="w-full"><FormError message={state?.fields ? undefined : state?.error} /><FormSuccess message={state?.ok} /></div>
    </form>
  );
}

export function RateClassRow({ id, name, multiplier, active }: { id: string; name: string; multiplier: string; active: boolean }) {
  const [state, action, pending] = useActionState(updateRateClassAction.bind(null, id), undefined);
  const [toggleState, toggle, toggling] = useActionState(setRateClassActiveAction.bind(null, id, !active), undefined);
  return (
    <tr className="border-t border-slate-100" data-testid="rate-class-row">
      <td className="px-4 py-2" colSpan={2}>
        <form action={action} className="flex flex-wrap items-center gap-2">
          <input name="name" aria-label="Pay class name" defaultValue={name} className="w-40 rounded-md border border-slate-300 px-2 py-1" />
          <span className="text-slate-500">×</span>
          <input name="multiplier" aria-label={`Multiplier for ${name}`} defaultValue={multiplier} inputMode="decimal" className="w-20 rounded-md border border-slate-300 px-2 py-1 text-right tabular-nums" />
          <button disabled={pending} className="rounded-md border border-slate-300 bg-white px-2 py-1 text-sm hover:bg-slate-100">Save</button>
          {!active && <span className="text-xs text-amber-800">Not in use</span>}
          {state?.ok && <span role="status" className="text-sm text-green-800">{state.ok}</span>}
          {(state?.error || state?.fields) && <span role="alert" className="text-sm text-red-700">{state.fields ? Object.values(state.fields)[0] : state.error}</span>}
        </form>
      </td>
      <td className="px-4 py-2 text-right">
        <form action={toggle}>
          <button disabled={toggling} className="rounded-md px-2 py-1 text-sm text-slate-700 hover:bg-slate-100">{active ? "Stop using" : "Use again"}</button>
        </form>
        {toggleState?.error && <p role="alert" className="text-sm text-red-700">{toggleState.error}</p>}
      </td>
    </tr>
  );
}

export function AddRateClassForm() {
  const [state, action, pending] = useActionState(createRateClassAction, undefined);
  return (
    <form action={action} key={state?.ok ?? ""} className="flex flex-wrap items-end gap-3" data-testid="add-rate-class">
      <div className="w-48"><Field label="New pay class" name="name" placeholder="e.g. Holiday" error={state?.fields?.name} /></div>
      <div className="w-32"><Field label="Multiplier" name="multiplier" inputMode="decimal" placeholder="e.g. 2.5" error={state?.fields?.multiplier} /></div>
      <div className="w-36"><SubmitButton pending={pending}>Add pay class</SubmitButton></div>
      <div className="w-full"><FormError message={state?.fields ? undefined : state?.error} /><FormSuccess message={state?.ok} /></div>
    </form>
  );
}
