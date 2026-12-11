"use client";

import { useActionState } from "react";
import { Field, FormError, FormSuccess, SelectField, SubmitButton, TextAreaField } from "@/components/form";
import type { FormState } from "@/components/form";

export type SupplierValues = Partial<Record<
  "name" | "contactName" | "phone" | "email" | "website" | "addressLine1" | "addressLine2" | "city" | "state" | "postalCode" | "country" | "paymentTerms" | "notes",
  string
>>;

const TERMS = [
  { value: "DUE_ON_RECEIPT", label: "Due on receipt" },
  { value: "NET_15", label: "Net 15" },
  { value: "NET_30", label: "Net 30" },
  { value: "NET_45", label: "Net 45" },
  { value: "NET_60", label: "Net 60" },
];

export function SupplierForm({
  action, values = {}, submitLabel, adding = false,
}: {
  action: (prev: FormState, fd: FormData) => Promise<FormState>;
  values?: SupplierValues;
  submitLabel: string;
  /** Adding a supplier: ask for a first contact (later people are kept in the contacts grid). */
  adding?: boolean;
}) {
  const [state, formAction, pending] = useActionState(action, undefined);
  const err = (k: string) => state?.fields?.[k];
  const f = (label: string, name: keyof SupplierValues, extra: Record<string, string> = {}) => (
    <Field label={label} name={name} defaultValue={values[name] ?? ""} error={err(name)} {...extra} />
  );
  return (
    <form action={formAction} className="space-y-5">
      <FormError message={state?.fields ? undefined : state?.error} />
      <FormSuccess message={state?.ok} />
      <div className="grid gap-4 sm:grid-cols-2">
        {f("Supplier name", "name")}
        {adding && f("Contact", "contactName")}
        {f("Phone", "phone")}
        {f("Email", "email", { type: "email" })}
        {f("Website", "website")}
        <SelectField label="Payment terms" name="paymentTerms" defaultValue={values.paymentTerms ?? "NET_30"} options={TERMS} error={err("paymentTerms")} />
      </div>
      <fieldset className="space-y-4 rounded-md border border-slate-200 p-4">
        <legend className="px-1 text-sm font-medium">Address</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          {f("Address line 1", "addressLine1")}
          {f("Address line 2", "addressLine2")}
          {f("City", "city")}
          {f("State / province", "state")}
          {f("Postal code", "postalCode")}
          {f("Country", "country")}
        </div>
      </fieldset>
      <TextAreaField label="Notes" name="notes" defaultValue={values.notes ?? ""} error={err("notes")} />
      <div className="w-64"><SubmitButton pending={pending}>{submitLabel}</SubmitButton></div>
    </form>
  );
}
