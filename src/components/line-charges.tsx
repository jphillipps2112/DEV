"use client";

import { useActionState } from "react";
import { formatMoney } from "@/lib/money";
import { ActionButton } from "@/components/action-button";
import { FormError, SelectField, SubmitButton, Field, type FormState } from "@/components/form";

type Action = (prev: FormState, fd: FormData) => Promise<FormState>;

export type ChargeRow = { id: string; description: string; amount: string; update: Action; remove: Action };

/**
 * Flat charges on a quote or sales order line (tooling, handling…): change or remove each one, and add more from the
 * company's list or typed in.
 */
export function LineCharges({
  charges, total, options, add, editable,
}: {
  charges: ChargeRow[];
  total: string;
  options: { id: string; name: string; defaultAmount: string }[];
  add: Action;
  editable: boolean;
}) {
  if (!editable) {
    if (charges.length === 0) return null;
    return (
      <section className="space-y-1" data-testid="line-charges">
        <h4 className="font-semibold">Charges</h4>
        <ul className="text-sm">
          {charges.map((c) => (
            <li key={c.id} data-testid="charge-row">{c.description}: <strong>{formatMoney(c.amount)}</strong></li>
          ))}
        </ul>
      </section>
    );
  }
  return (
    <section className="space-y-2" data-testid="line-charges">
      <h4 className="font-semibold">
        Charges <span className="text-sm font-normal text-slate-600">· a flat amount each, whatever the quantity</span>
      </h4>
      {charges.map((c) => <ChargeEditRow key={c.id} charge={c} />)}
      {charges.length > 1 && <p className="text-sm" data-testid="charges-total">Charges total <strong>{formatMoney(total)}</strong></p>}
      <AddChargeForm add={add} options={options} />
    </section>
  );
}

function ChargeEditRow({ charge }: { charge: ChargeRow }) {
  const [state, action, pending] = useActionState(charge.update, undefined);
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="charge-row">
      <form action={action} className="flex flex-wrap items-center gap-2">
        <input name="description" aria-label="Charge" defaultValue={charge.description} className="w-56 rounded-md border border-slate-300 px-2 py-1 text-sm" />
        <span className="text-sm text-slate-500">$</span>
        <input name="amount" aria-label={`Amount for ${charge.description}`} defaultValue={charge.amount} inputMode="decimal"
          className="w-28 rounded-md border border-slate-300 px-2 py-1 text-right text-sm tabular-nums" />
        <button disabled={pending} className="rounded-md border border-slate-300 bg-white px-2 py-1 text-sm hover:bg-slate-100">Save</button>
        {state?.ok && <span role="status" className="text-sm text-green-800">{state.ok}</span>}
        {(state?.error || state?.fields) && <span role="alert" className="text-sm text-red-700">{state.fields ? Object.values(state.fields)[0] : state.error}</span>}
      </form>
      <ActionButton action={charge.remove} tone="danger">Remove</ActionButton>
    </div>
  );
}

function AddChargeForm({ add, options }: { add: Action; options: { id: string; name: string; defaultAmount: string }[] }) {
  const [state, action, pending] = useActionState(add, undefined);
  return (
    <form action={action} key={state?.ok ? JSON.stringify(state) : "add"} className="flex flex-wrap items-end gap-3" data-testid="add-charge">
      <div className="w-64">
        <SelectField label="Add a charge" name="miscChargeId" defaultValue=""
          options={[{ value: "", label: "Type one in…" }, ...options.map((o) => ({ value: o.id, label: `${o.name} (${formatMoney(o.defaultAmount)})` }))]} />
      </div>
      <div className="w-56"><Field label="Description" name="description" placeholder="Blank = the charge's name" /></div>
      <div className="w-32"><Field label="Amount ($)" name="amount" inputMode="decimal" placeholder="Usual amount" /></div>
      <div className="w-36"><SubmitButton pending={pending}>Add charge</SubmitButton></div>
      <FormError message={state?.error} />
    </form>
  );
}
