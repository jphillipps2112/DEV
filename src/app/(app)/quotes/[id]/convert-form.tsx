"use client";

import { useActionState } from "react";
import { CheckboxField, Field, FormError, SubmitButton } from "@/components/form";
import { createSalesOrderFromQuoteAction } from "../../sales-orders/actions";
import { AssemblyChoice } from "../../jobs/assembly-choice";

type Line = { id: string; label: string; isAssembly: boolean; quantities: { quantity: number; unitPrice: string }[] };

export function ConvertQuoteForm({ quoteId, lines }: { quoteId: string; lines: Line[] }) {
  const [state, action, pending] = useActionState(
    createSalesOrderFromQuoteAction.bind(null, quoteId, lines.map((l) => l.id)),
    undefined,
  );
  const err = (k: string) => state?.fields?.[k];
  return (
    <form action={action} className="space-y-4">
      <p className="text-sm text-slate-600">
        Enter the customer&apos;s PO and tick the parts they ordered, with the quantity and the date you promise. A quoted
        quantity uses its quoted price; any other quantity is priced with the same costs and markup.
      </p>
      <FormError message={state?.error} />
      <div className="grid max-w-2xl gap-3 sm:grid-cols-2">
        <Field label="Customer PO" name="customerPo" error={err("customerPo")} />
        <Field label="Need-by date (customer's request)" name="needBy" type="date" error={err("needBy")} />
      </div>
      <div className="space-y-3">
        {lines.map((l) => (
          <fieldset key={l.id} className="grid items-end gap-3 rounded-md border border-slate-200 p-3 sm:grid-cols-[2fr_1fr_1fr]" data-testid="convert-line">
            <label className="flex items-center gap-2 self-center font-medium">
              <input type="checkbox" name={`include_${l.id}`} defaultChecked className="h-4 w-4" />
              {l.label}
            </label>
            <div>
              <Field
                label={`Order quantity for ${l.label}`}
                name={`quantity_${l.id}`}
                inputMode="numeric"
                list={`qty_${l.id}`}
                defaultValue={l.quantities[0]?.quantity ?? ""}
                error={err(`quantity_${l.id}`)}
              />
              <datalist id={`qty_${l.id}`}>
                {l.quantities.map((q) => <option key={q.quantity} value={q.quantity} />)}
              </datalist>
            </div>
            <Field label={`Promise date for ${l.label}`} name={`dueDate_${l.id}`} type="date" error={err(`dueDate_${l.id}`)} />
            {l.isAssembly && (
              <div className="sm:col-span-3"><AssemblyChoice name={`assemblyMode_${l.id}`} /></div>
            )}
          </fieldset>
        ))}
      </div>
      <CheckboxField name="makeJobs" defaultChecked label="Make the jobs now (untick to release them from the sales order later)" />
      <div className="w-56"><SubmitButton pending={pending}>Create sales order</SubmitButton></div>
    </form>
  );
}
