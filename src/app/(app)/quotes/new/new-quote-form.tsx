"use client";

import Link from "next/link";
import { useActionState } from "react";
import { FormError, SelectField, SubmitButton } from "@/components/form";
import { createQuoteAction } from "../actions";

export function NewQuoteForm({
  customers,
  defaultCustomer,
  partId,
}: {
  customers: { value: string; label: string }[];
  defaultCustomer?: string;
  partId?: string;
}) {
  const [state, action, pending] = useActionState(createQuoteAction, undefined);
  return (
    <form action={action} className="space-y-4 rounded-lg border border-slate-200 bg-white p-5">
      <FormError message={state?.error} />
      {partId && <input type="hidden" name="partId" value={partId} />}
      <SelectField
        label="Customer"
        name="customerId"
        defaultValue={defaultCustomer ?? ""}
        error={state?.fields?.customerId}
        options={[{ value: "", label: "Choose a customer…" }, ...customers]}
      />
      <p className="-mt-2 text-sm">
        <Link href="/customers/new?then=quote" className="text-sm text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal">New customer</Link>
      </p>
      <SubmitButton pending={pending}>Start quote</SubmitButton>
    </form>
  );
}
