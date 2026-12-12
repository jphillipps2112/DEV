"use client";

import { useActionState } from "react";
import { Field, FormError, SelectField, SubmitButton } from "@/components/form";
import { createRfqAction } from "../actions";

export function NewRfqForm({ suppliers, defaultSupplier }: { suppliers: { value: string; label: string }[]; defaultSupplier?: string }) {
  const [state, action, pending] = useActionState(createRfqAction, undefined);
  const err = (k: string) => state?.fields?.[k];
  return (
    <form action={action} className="space-y-4 rounded-lg border border-slate-200 bg-white p-5">
      <FormError message={state?.fields ? undefined : state?.error} />
      <SelectField label="First supplier to ask" name="supplierId" defaultValue={defaultSupplier ?? ""} error={err("supplierId")}
        options={[{ value: "", label: "Choose later…" }, ...suppliers]} />
      <Field label="Respond by" name="respondBy" type="date" error={err("respondBy")} />
      <Field label="Notes (printed on the RFQ)" name="notes" placeholder="e.g. Mill certs required; quote lead time" error={err("notes")} />
      <SubmitButton pending={pending}>Start RFQ</SubmitButton>
    </form>
  );
}
