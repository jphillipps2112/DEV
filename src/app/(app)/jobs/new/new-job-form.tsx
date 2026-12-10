"use client";

import { useActionState } from "react";
import { Field, FormError, SelectField, SubmitButton, TextAreaField } from "@/components/form";
import { createJobAction } from "../actions";

export function NewJobForm({ parts }: { parts: { value: string; label: string }[] }) {
  const [state, action, pending] = useActionState(createJobAction, undefined);
  const err = (k: string) => state?.fields?.[k];
  return (
    <form action={action} className="space-y-4 rounded-lg border border-slate-200 bg-white p-5">
      <FormError message={state?.error} />
      <SelectField label="Customer and part" name="part" defaultValue="" error={err("part")}
        options={[{ value: "", label: "Choose a part…" }, ...parts]} />
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Quantity" name="quantity" inputMode="numeric" required error={err("quantity")} />
        <Field label="Unit price ($)" name="unitPrice" inputMode="decimal" required error={err("unitPrice")} />
        <Field label="Due date" name="dueDate" type="date" required error={err("dueDate")} />
      </div>
      <Field label="Customer PO" name="customerPo" error={err("customerPo")} />
      <TextAreaField label="Notes" name="notes" error={err("notes")} />
      <div className="w-48"><SubmitButton pending={pending}>Create job</SubmitButton></div>
    </form>
  );
}
