"use client";

import { useActionState } from "react";
import { Field, FormError, FormSuccess, SelectField, SubmitButton, TextAreaField, type FormState } from "@/components/form";

export type PartValues = {
  customerId?: string;
  partNumber?: string;
  revision?: string;
  description?: string;
  material?: string | null;
  notes?: string | null;
};

export function PartForm({
  action,
  customers,
  values = {},
  submitLabel,
}: {
  action: (prev: FormState, fd: FormData) => Promise<FormState>;
  customers: { id: string; name: string }[];
  values?: PartValues;
  submitLabel: string;
}) {
  const [state, formAction, pending] = useActionState(action, undefined);
  const err = (k: string) => state?.fields?.[k];
  return (
    <form action={formAction} className="space-y-4">
      <FormError message={state?.error} />
      <FormSuccess message={state?.ok} />
      <SelectField
        label="Customer"
        name="customerId"
        required
        defaultValue={values.customerId ?? ""}
        error={err("customerId")}
        options={[{ value: "", label: "Choose a customer…" }, ...customers.map((c) => ({ value: c.id, label: c.name }))]}
      />
      <div className="grid gap-4 sm:grid-cols-[2fr_1fr]">
        <Field label="Part number" name="partNumber" required defaultValue={values.partNumber ?? ""} error={err("partNumber")} />
        <Field label="Revision" name="revision" placeholder="e.g. A" defaultValue={values.revision ?? ""} error={err("revision")} />
      </div>
      <Field label="Description" name="description" required defaultValue={values.description ?? ""} error={err("description")} />
      <Field label="Material" name="material" placeholder="e.g. 6061-T6 Aluminum" defaultValue={values.material ?? ""} error={err("material")} />
      <TextAreaField label="Notes" name="notes" defaultValue={values.notes ?? ""} error={err("notes")} />
      <div className="max-w-xs">
        <SubmitButton pending={pending}>{submitLabel}</SubmitButton>
      </div>
    </form>
  );
}

export function RevisionForm({ action }: { action: (prev: FormState, fd: FormData) => Promise<FormState> }) {
  const [state, formAction, pending] = useActionState(action, undefined);
  return (
    <form action={formAction} className="space-y-3 rounded-lg border border-slate-200 bg-white p-4">
      <p className="text-sm text-slate-600">
        Customer sent a new drawing? Start a new revision. It copies these details; the current revision stays unchanged.
      </p>
      <FormError message={state?.error} />
      <div className="flex items-end gap-2">
        <div className="w-32">
          <Field label="New revision" name="revision" required error={state?.fields?.revision} />
        </div>
        <div className="w-48"><SubmitButton pending={pending}>Create revision</SubmitButton></div>
      </div>
    </form>
  );
}
