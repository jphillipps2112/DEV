"use client";

import { useActionState } from "react";
import { Field, FormError, FormSuccess, SubmitButton, type FormState } from "@/components/form";

export function WorkCenterForm({
  action,
  values,
  submitLabel,
}: {
  action: (prev: FormState, fd: FormData) => Promise<FormState>;
  values?: { name: string; description: string | null; hourlyRate: string };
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
        Use your full shop rate for this machine: labor, machine cost and overhead together.
      </p>
      <SubmitButton pending={pending}>{submitLabel}</SubmitButton>
    </form>
  );
}
