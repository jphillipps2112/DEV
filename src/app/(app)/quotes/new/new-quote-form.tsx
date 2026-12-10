"use client";

import { useActionState } from "react";
import { FormError, SelectField, SubmitButton } from "@/components/form";
import { createQuoteAction } from "../actions";

export function NewQuoteForm({
  customers,
  defaultCustomer,
}: {
  customers: { value: string; label: string }[];
  defaultCustomer?: string;
}) {
  const [state, action, pending] = useActionState(createQuoteAction, undefined);
  return (
    <form action={action} className="space-y-4 rounded-lg border border-slate-200 bg-white p-5">
      <FormError message={state?.error} />
      <SelectField
        label="Customer"
        name="customerId"
        defaultValue={defaultCustomer ?? ""}
        error={state?.fields?.customerId}
        options={[{ value: "", label: "Choose a customer…" }, ...customers]}
      />
      <SubmitButton pending={pending}>Start quote</SubmitButton>
    </form>
  );
}
