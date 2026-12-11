"use client";

import { useActionState } from "react";
import { Field, FormError, FormSuccess, SubmitButton, type FormState } from "@/components/form";

export function WorkCenterForm({
  action,
  values,
  others,
  standardName,
  rates,
  submitLabel,
}: {
  action: (prev: FormState, fd: FormData) => Promise<FormState>;
  values?: {
    name: string;
    description: string | null;
    hourlyRate: string;
    machineRate: string | null;
    laborCostRate: string | null;
    reassignMode: "MANUAL" | "AUTOMATIC";
    scheduling: "FINITE" | "INFINITE";
    alternates: { id: string }[];
  };
  /** The other work centers that could be alternates (active ones, plus any already listed). */
  others: { id: string; name: string; active: boolean }[];
  /** The company's Standard billing rate name (it may have been renamed). */
  standardName: string;
  /** The other billing rates, with this work center's price (null = uses the standard price). */
  rates: { id: string; name: string; active: boolean; rate: string | null }[];
  submitLabel: string;
}) {
  const listed = new Set(values?.alternates.map((a) => a.id) ?? []);
  const [state, formAction, pending] = useActionState(action, undefined);
  return (
    <form action={formAction} key={state?.ok} className="space-y-4 rounded-lg border border-slate-200 bg-white p-4">
      <FormError message={state?.error} />
      <FormSuccess message={state?.ok} />
      <Field label="Work center name" name="name" required placeholder="e.g. Haas VF-2" defaultValue={values?.name ?? ""} error={state?.fields?.name} />
      <Field label="Description" name="description" placeholder="Optional" defaultValue={values?.description ?? ""} error={state?.fields?.description} />
      <Field
        label={`${standardName} rate ($/h)`}
        name="hourlyRate"
        inputMode="decimal"
        required
        placeholder="95.00"
        defaultValue={values?.hourlyRate ?? ""}
        error={state?.fields?.hourlyRate}
      />
      <p className="text-sm text-slate-600">
        Your full shop rate for this machine: labor, machine cost and overhead together. Quotes use this unless
        they pick another billing rate.
      </p>
      {rates.length > 0 && (
        <fieldset className="space-y-2" data-testid="wc-billing-rates">
          <legend className="text-sm font-medium">Other billing rates ($/h)</legend>
          <div className="grid grid-cols-2 gap-3">
            {rates.map((r) => (
              <Field
                key={r.id}
                label={r.active ? r.name : `${r.name} (no longer used)`}
                name={`rate:${r.id}`}
                inputMode="decimal"
                placeholder={`Same as ${standardName}`}
                defaultValue={r.rate ?? ""}
              />
            ))}
          </div>
          <p className="text-sm text-slate-600">Leave one blank to charge the {standardName} rate for it on this machine.</p>
        </fieldset>
      )}
      <Field
        label="Machine and overhead rate ($/h)"
        name="machineRate"
        inputMode="decimal"
        placeholder="Optional, e.g. 45.00"
        defaultValue={values?.machineRate ?? ""}
        error={state?.fields?.machineRate}
      />
      <p className="text-sm text-slate-600">
        The same rate without the operator&apos;s wages. Actual job cost will add each operator&apos;s own pay to this.
      </p>
      <Field
        label="Standard labor cost ($/h)"
        name="laborCostRate"
        inputMode="decimal"
        placeholder="Optional, e.g. 28.00"
        defaultValue={values?.laborCostRate ?? ""}
        error={state?.fields?.laborCostRate}
      />
      <p className="text-sm text-slate-600">
        What an operator on this machine usually costs per hour, before burden. Quotes priced with Cost + markup use it,
        with the company&apos;s labor burden % and the machine and overhead rate above.
      </p>
      <fieldset className="space-y-2" data-testid="wc-alternates">
        <legend className="text-sm font-medium">Alternates: machines that can take this one&apos;s work</legend>
        {others.length === 0 ? (
          <p className="text-sm text-slate-600">No other work centers yet.</p>
        ) : (
          <div className="grid grid-cols-2 gap-1">
            {others.map((w) => (
              <label key={w.id} className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="alternateIds" value={w.id} defaultChecked={listed.has(w.id)} />
                {w.name}
                {!w.active && <span className="text-xs text-steel">(inactive)</span>}
              </label>
            ))}
          </div>
        )}
        <p className="text-sm text-slate-600">
          One direction only: ticking Lathe 2 here lets this machine&apos;s work move to Lathe 2, not the other way round.
          Tick this machine on Lathe 2&apos;s page too if that&apos;s wanted.
        </p>
        {state?.fields?.alternateIds && <p className="text-sm text-red-700">{state.fields.alternateIds}</p>}
      </fieldset>
      <fieldset className="space-y-1">
        <legend className="text-sm font-medium">Moving work to alternates</legend>
        <label className="flex items-center gap-2 text-sm">
          <input type="radio" name="reassignMode" value="MANUAL" defaultChecked={(values?.reassignMode ?? "MANUAL") === "MANUAL"} />
          By hand: someone moves the work
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="radio" name="reassignMode" value="AUTOMATIC" defaultChecked={values?.reassignMode === "AUTOMATIC"} />
          Automatically: the scheduler may move the work
        </label>
        <p className="text-sm text-slate-600">Automatic moves start when the scheduling board is built; until then work moves by hand.</p>
      </fieldset>
      <fieldset className="space-y-1">
        <legend className="text-sm font-medium">Scheduling</legend>
        <label className="flex items-center gap-2 text-sm">
          <input type="radio" name="scheduling" value="FINITE" defaultChecked={(values?.scheduling ?? "FINITE") === "FINITE"} />
          Finite: only the hours on its calendar
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="radio" name="scheduling" value="INFINITE" defaultChecked={values?.scheduling === "INFINITE"} />
          Infinite: no limit (e.g. a department or bench)
        </label>
      </fieldset>
      <SubmitButton pending={pending}>{submitLabel}</SubmitButton>
    </form>
  );
}
