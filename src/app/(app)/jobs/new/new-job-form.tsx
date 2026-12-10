"use client";

import { useActionState, useState } from "react";
import { Field, FormError, SelectField, SubmitButton, TextAreaField } from "@/components/form";
import { createJobAction } from "../actions";

export type JobPartOption = { id: string; customerId: string | null; label: string };

export function NewJobForm({
  customers,
  parts,
}: {
  customers: { id: string; name: string }[];
  parts: JobPartOption[];
}) {
  const [state, action, pending] = useActionState(createJobAction, undefined);
  const [customerId, setCustomerId] = useState("");
  const err = (k: string) => state?.fields?.[k];
  // A customer's own parts first, then the shop's parts (no customer).
  const choices = customerId
    ? [...parts.filter((p) => p.customerId === customerId), ...parts.filter((p) => p.customerId === null)]
    : [];
  return (
    <form action={action} className="space-y-4 rounded-lg border border-slate-200 bg-white p-5">
      <FormError message={state?.error} />
      <SelectField
        label="Customer"
        name="customerId"
        value={customerId}
        onChange={(e) => setCustomerId(e.target.value)}
        error={err("customerId")}
        options={[{ value: "", label: "Choose a customer…" }, ...customers.map((c) => ({ value: c.id, label: c.name }))]}
      />
      <SelectField
        key={customerId}
        label="Part"
        name="partId"
        defaultValue=""
        disabled={!customerId}
        error={err("partId")}
        options={[
          { value: "", label: customerId ? (choices.length ? "Choose a part…" : "No parts for this customer yet") : "Choose a customer first" },
          ...choices.map((p) => ({ value: p.id, label: p.customerId ? p.label : `${p.label} (shop part)` })),
        ]}
      />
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
