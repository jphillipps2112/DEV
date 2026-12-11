"use client";

import { useActionState, type ReactNode } from "react";
import { Field, FormError, FormSuccess, SubmitButton, type FormState } from "@/components/form";

const hint = "block text-xs text-steel";

function Radio({ name, value, checked, children }: { name: string; value: string; checked: boolean; children: ReactNode }) {
  return (
    <label className="flex items-center gap-2 text-sm">
      <input type="radio" name={name} value={value} defaultChecked={checked} />
      {children}
    </label>
  );
}

/**
 * A work center's own fields, laid out like every record header: name, rates, scheduling. Adding a work center also
 * asks for its other billing rates and alternates; on its page those are grids of their own.
 */
export function WorkCenterForm({
  action,
  values,
  others = [],
  standardName,
  rates = [],
  submitLabel,
  adding = false,
}: {
  action: (prev: FormState, fd: FormData) => Promise<FormState>;
  values?: {
    code?: string;
    name: string;
    description: string | null;
    hourlyRate: string;
    machineRate: string | null;
    laborCostRate: string | null;
    reassignMode: "MANUAL" | "AUTOMATIC";
    scheduling: "FINITE" | "INFINITE";
  };
  /** Adding: the other work centers that could be alternates. */
  others?: { id: string; name: string; active: boolean }[];
  /** The company's Standard billing rate name (it may have been renamed). */
  standardName: string;
  /** Adding: the other billing rates. */
  rates?: { id: string; name: string; active: boolean; rate: string | null }[];
  submitLabel: string;
  adding?: boolean;
}) {
  const [state, formAction, pending] = useActionState(action, undefined);
  return (
    <form action={formAction} key={adding ? state?.ok : undefined} className="space-y-5">
      <FormError message={state?.error} />
      <FormSuccess message={state?.ok} />
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Work center name" name="name" required placeholder="e.g. Haas VF-2" defaultValue={values?.name ?? ""} error={state?.fields?.name} />
        <div>
          <Field label="Barcode code" name="code" placeholder="blank = from the name" defaultValue={values?.code ?? ""} error={state?.fields?.code} />
          <span className={hint}>Short code on traveler and work center barcodes, e.g. VF2.</span>
        </div>
        <div>
          <Field label="Description" name="description" placeholder="Optional" defaultValue={values?.description ?? ""} error={state?.fields?.description} />
        </div>
        <div>
          <Field
            label={`${standardName} rate ($/h)`}
            name="hourlyRate"
            inputMode="decimal"
            required
            placeholder="95.00"
            defaultValue={values?.hourlyRate ?? ""}
            error={state?.fields?.hourlyRate}
          />
          <span className={hint}>Full shop rate (labor, machine and overhead). Quotes charge this unless they pick another billing rate.</span>
        </div>
        <div>
          <Field
            label="Machine and overhead rate ($/h)"
            name="machineRate"
            inputMode="decimal"
            placeholder="Optional, e.g. 45.00"
            defaultValue={values?.machineRate ?? ""}
            error={state?.fields?.machineRate}
          />
          <span className={hint}>Without the operator&apos;s wages. Actual job cost adds each operator&apos;s own pay.</span>
        </div>
        <div>
          <Field
            label="Standard labor cost ($/h)"
            name="laborCostRate"
            inputMode="decimal"
            placeholder="Optional, e.g. 28.00"
            defaultValue={values?.laborCostRate ?? ""}
            error={state?.fields?.laborCostRate}
          />
          <span className={hint}>An operator&apos;s usual cost per hour before burden, for quotes priced Cost + markup.</span>
        </div>
        <fieldset className="space-y-1">
          <legend className="text-sm font-medium text-slate-700">Scheduling</legend>
          <Radio name="scheduling" value="FINITE" checked={(values?.scheduling ?? "FINITE") === "FINITE"}>Finite: only the hours on its calendar</Radio>
          <Radio name="scheduling" value="INFINITE" checked={values?.scheduling === "INFINITE"}>Infinite: no limit (e.g. a department or bench)</Radio>
        </fieldset>
        <fieldset className="space-y-1 sm:col-span-2">
          <legend className="text-sm font-medium text-slate-700">Moving work to alternates</legend>
          <Radio name="reassignMode" value="MANUAL" checked={(values?.reassignMode ?? "MANUAL") === "MANUAL"}>By hand: someone moves the work</Radio>
          <Radio name="reassignMode" value="AUTOMATIC" checked={values?.reassignMode === "AUTOMATIC"}>Automatically: the scheduler may move the work</Radio>
          <span className={hint}>Automatic moves start when the scheduling board is built; until then work moves by hand.</span>
        </fieldset>
      </div>

      {adding && rates.length > 0 && (
        <fieldset className="space-y-2" data-testid="wc-billing-rates">
          <legend className="text-sm font-medium text-slate-700">Other billing rates ($/h)</legend>
          <div className="grid gap-3 sm:grid-cols-3">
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
          <span className={hint}>Leave one blank to charge the {standardName} rate for it on this machine.</span>
        </fieldset>
      )}
      {adding && (
        <fieldset className="space-y-2" data-testid="wc-alternates">
          <legend className="text-sm font-medium text-slate-700">Alternates: machines that can take this one&apos;s work</legend>
          <input type="hidden" name="alternatesListed" value="1" />
          {others.length === 0 ? (
            <p className="text-sm text-slate-600">No other work centers yet.</p>
          ) : (
            <div className="grid grid-cols-2 gap-1 sm:grid-cols-4">
              {others.map((w) => (
                <label key={w.id} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" name="alternateIds" value={w.id} />
                  {w.name}
                </label>
              ))}
            </div>
          )}
          <span className={hint}>One direction only: ticking Lathe 2 lets this machine&apos;s work move to Lathe 2, not the other way round.</span>
          {state?.fields?.alternateIds && <p className="text-sm text-red-700">{state.fields.alternateIds}</p>}
        </fieldset>
      )}
      <div className="w-64"><SubmitButton pending={pending}>{submitLabel}</SubmitButton></div>
    </form>
  );
}
