"use client";

import { useActionState, useState } from "react";
import { CheckboxField, Field, FormError, FormSuccess, SelectField, SubmitButton, TextAreaField, type FormState } from "@/components/form";

export type CustomerValues = Partial<Record<string, string | null>>;

const TERMS = [
  { value: "DUE_ON_RECEIPT", label: "Due on receipt" },
  { value: "NET_15", label: "Net 15" },
  { value: "NET_30", label: "Net 30" },
  { value: "NET_45", label: "Net 45" },
  { value: "NET_60", label: "Net 60" },
];

const ADDRESS = [
  ["Line1", "Address line 1"],
  ["Line2", "Address line 2"],
  ["City", "City"],
  ["State", "State / province"],
  ["PostalCode", "ZIP / postal code"],
  ["Country", "Country"],
] as const;

export function CustomerForm({
  action,
  values = {},
  submitLabel,
  showShipping = true,
}: {
  action: (prev: FormState, fd: FormData) => Promise<FormState>;
  values?: CustomerValues;
  submitLabel: string;
  /** New customers only: the shipping address becomes their first location, "Main". */
  showShipping?: boolean;
}) {
  const [state, formAction, pending] = useActionState(action, undefined);
  const sameInitially =
    !!values.billingLine1 && ADDRESS.every(([f]) => (values[`billing${f}`] ?? "") === (values[`shipping${f}`] ?? ""));
  const [same, setSame] = useState(sameInitially || !values.name);
  const v = (k: string) => values[k] ?? "";
  const err = (k: string) => state?.fields?.[k];

  return (
    <form action={formAction} className="space-y-6">
      <FormError message={state?.error} />
      <FormSuccess message={state?.ok} />
      <section className="grid gap-4 sm:grid-cols-2">
        <Field label="Customer name" name="name" required defaultValue={v("name")} error={err("name")} />
        <SelectField label="Payment terms" name="paymentTerms" options={TERMS} defaultValue={v("paymentTerms") || "NET_30"} error={err("paymentTerms")} />
        <Field label="Phone" name="phone" type="tel" defaultValue={v("phone")} error={err("phone")} />
        <Field label="Email" name="email" type="email" defaultValue={v("email")} error={err("email")} />
        <Field label="Website" name="website" defaultValue={v("website")} error={err("website")} />
      </section>
      <section className="grid gap-6 sm:grid-cols-2">
        <fieldset className="space-y-3">
          <legend className="mb-2 font-semibold">Billing address</legend>
          {ADDRESS.map(([f, label]) => (
            <Field key={f} label={label} name={`billing${f}`} defaultValue={v(`billing${f}`)} error={err(`billing${f}`)} />
          ))}
        </fieldset>
        {showShipping ? (
        <fieldset className="space-y-3">
          <legend className="mb-2 font-semibold">Shipping address</legend>
          <CheckboxField
            label="Same as billing"
            name="shippingSameAsBilling"
            checked={same}
            onChange={(e) => setSame(e.target.checked)}
          />
          {!same &&
            ADDRESS.map(([f, label]) => (
              <Field key={f} label={label} name={`shipping${f}`} defaultValue={v(`shipping${f}`)} error={err(`shipping${f}`)} />
            ))}
          <p className="text-sm text-steel">This becomes the customer&apos;s first location, &ldquo;Main&rdquo;. Add more locations on the customer&apos;s page.</p>
        </fieldset>
        ) : (
          <div className="text-sm text-steel">
            <div className="mb-2 font-semibold text-charcoal">Ship-to addresses</div>
            Kept as <strong>Locations</strong> below: add a plant or dock there and pick which one is the default.
          </div>
        )}
      </section>
      <TextAreaField label="Notes" name="notes" defaultValue={v("notes")} error={err("notes")} />
      <div className="max-w-xs">
        <SubmitButton pending={pending}>{submitLabel}</SubmitButton>
      </div>
    </form>
  );
}
