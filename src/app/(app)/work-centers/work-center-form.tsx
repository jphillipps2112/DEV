"use client";

import { useActionState } from "react";
import { Field, FormError, FormSuccess, SelectField, SubmitButton, type FormState } from "@/components/form";

export function WorkCenterForm({
  action,
  values,
  groups,
  submitLabel,
}: {
  action: (prev: FormState, fd: FormData) => Promise<FormState>;
  values?: { name: string; description: string | null; hourlyRate: string; machineRate: string | null; groupId: string | null };
  groups: { value: string; label: string }[];
  submitLabel: string;
}) {
  const [state, formAction, pending] = useActionState(action, undefined);
  return (
    <form action={formAction} key={state?.ok} className="space-y-4 rounded-lg border border-slate-200 bg-white p-4">
      <FormError message={state?.error} />
      <FormSuccess message={state?.ok} />
      <Field label="Work center name" name="name" required placeholder="e.g. Haas VF-2" defaultValue={values?.name ?? ""} error={state?.fields?.name} />
      <Field label="Description" name="description" placeholder="Optional" defaultValue={values?.description ?? ""} error={state?.fields?.description} />
      <Field
        label="Hourly rate ($)"
        name="hourlyRate"
        inputMode="decimal"
        required
        placeholder="95.00"
        defaultValue={values?.hourlyRate ?? ""}
        error={state?.fields?.hourlyRate}
      />
      <p className="text-sm text-slate-600">
        Use your full shop rate for this machine: labor, machine cost and overhead together. Quotes use this.
      </p>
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
      <SelectField
        label="Alternates group"
        name="groupId"
        defaultValue={values?.groupId ?? ""}
        error={state?.fields?.groupId}
        options={[{ value: "", label: "None" }, ...groups]}
      />
      <p className="text-sm text-slate-600">Work centers in one group can stand in for each other when scheduling.</p>
      <SubmitButton pending={pending}>{submitLabel}</SubmitButton>
    </form>
  );
}
