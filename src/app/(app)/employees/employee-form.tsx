"use client";

import { useActionState } from "react";
import { CheckboxField, Field, FormError, SelectField, SubmitButton, type FormState } from "@/components/form";

type Option = { value: string; label: string };

export type EmployeeFormValues = {
  number: string;
  name: string;
  payRate: string | null;
  membershipId: string | null;
  hasPin: boolean;
  workCenterIds: string[];
};

export function EmployeeForm({
  action, values, logins, workCenters, submitLabel,
}: {
  action: (prev: FormState, fd: FormData) => Promise<FormState>;
  values?: EmployeeFormValues;
  logins: Option[];
  workCenters: { id: string; name: string; group: string | null }[];
  submitLabel: string;
}) {
  const [state, formAction, pending] = useActionState(action, undefined);
  const err = (k: string) => state?.fields?.[k];
  const chosen = new Set(values?.workCenterIds ?? []);
  return (
    <form action={formAction} className="space-y-5 rounded-lg border border-slate-200 bg-white p-5">
      <FormError message={state?.error} />
      <div className="grid gap-4 sm:grid-cols-[1fr_2fr]">
        <Field label="Badge number" name="number" required defaultValue={values?.number ?? ""} error={err("number")} placeholder="e.g. 104" />
        <Field label="Name" name="name" required defaultValue={values?.name ?? ""} error={err("name")} />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1">
          <Field label="Pay rate ($/hour)" name="payRate" inputMode="decimal" defaultValue={values?.payRate ?? ""} error={err("payRate")} placeholder="e.g. 28.50" />
          <p className="text-xs text-steel">Base wage. Only Admins see it. Overtime and other classes multiply it.</p>
        </div>
        <SelectField
          label="Login"
          name="membershipId"
          defaultValue={values?.membershipId ?? ""}
          error={err("membershipId")}
          options={[{ value: "", label: "No login (shop tablet only)" }, ...logins]}
        />
      </div>

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium text-slate-700">Work centers they may run</legend>
        {workCenters.length === 0 ? (
          <p className="text-sm text-steel">No work centers yet.</p>
        ) : (
          <div className="grid gap-x-6 gap-y-1 sm:grid-cols-2 lg:grid-cols-3">
            {workCenters.map((w) => (
              <CheckboxField
                key={w.id}
                name="workCenterIds"
                value={w.id}
                defaultChecked={chosen.has(w.id)}
                label={w.group ? `${w.name} (${w.group})` : w.name}
              />
            ))}
          </div>
        )}
        <p className="text-xs text-steel">They can record time only on these. A manager can override at the shop tablet later.</p>
      </fieldset>

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium text-slate-700">Shop tablet PIN</legend>
        <p className="text-xs text-steel">
          {values?.hasPin ? "A PIN is set. Type a new one to change it, or leave blank to keep it." : "No PIN yet. Without one, the badge number alone signs them in at the tablet."}
        </p>
        <div className="grid items-end gap-4 sm:grid-cols-2">
          <Field label={values?.hasPin ? "New PIN" : "PIN (4–8 digits)"} name="pin" type="password" inputMode="numeric" autoComplete="new-password" error={err("pin")} />
          {values?.hasPin && <CheckboxField name="clearPin" label="Remove the PIN" />}
        </div>
      </fieldset>

      <div className="w-48"><SubmitButton pending={pending}>{submitLabel}</SubmitButton></div>
    </form>
  );
}
