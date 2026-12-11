"use client";

import { useActionState } from "react";
import { Field, FormError, SubmitButton, TextAreaField } from "@/components/form";
import { createShipmentAction } from "../actions";

type Job = {
  id: string;
  number: number;
  status: string;
  part: { partNumber: string; revision: string | null; description: string };
  customerPo: string | null;
  dueDate: string;
  quantity: number;
  shipped: number;
  remaining: number;
};

const label = (j: Job) => `J-${j.number}`;

export function NewShipmentForm({
  customerId, shipTo, shipDate, jobs, preselectJobId,
}: {
  customerId: string;
  shipTo: Record<string, string>;
  shipDate: string;
  jobs: Job[];
  preselectJobId?: string;
}) {
  const [state, action, pending] = useActionState(createShipmentAction.bind(null, customerId, jobs.map((j) => j.id)), undefined);
  const err = (k: string) => state?.fields?.[k];
  return (
    <form action={action} className="space-y-6">
      <FormError message={state?.error} />
      <section className="space-y-2">
        <h2 className="text-lg font-semibold">What’s shipping</h2>
        <p className="text-sm text-slate-600">
          Enter a quantity for each job going out; leave it blank to skip a job. Tick “Final” to close a job even if fewer
          than ordered are shipping (nothing more will ship).
        </p>
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="px-3 py-2 font-medium">Job</th>
                <th className="px-3 py-2 font-medium">Part</th>
                <th className="px-3 py-2 font-medium">PO</th>
                <th className="px-3 py-2 font-medium">Due</th>
                <th className="px-3 py-2 text-right font-medium">Ordered</th>
                <th className="px-3 py-2 text-right font-medium">Shipped</th>
                <th className="px-3 py-2 text-right font-medium">Left</th>
                <th className="px-3 py-2 font-medium">Ship now</th>
                <th className="px-3 py-2 font-medium">Final</th>
              </tr>
            </thead>
            <tbody>
              {jobs.map((j) => (
                <tr key={j.id} className="border-t border-slate-100 align-top" data-testid="ship-line">
                  <td className="px-3 py-2 font-medium">{label(j)}{j.status !== "COMPLETE" && <span className="ml-1 text-xs text-amber-700">(not complete)</span>}</td>
                  <td className="px-3 py-2">{j.part.partNumber || "No part no."}{j.part.revision ? ` Rev ${j.part.revision}` : ""} — {j.part.description}</td>
                  <td className="px-3 py-2">{j.customerPo ?? "—"}</td>
                  <td className="px-3 py-2">{j.dueDate}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{j.quantity}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{j.shipped}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{j.remaining}</td>
                  <td className="px-3 py-2">
                    <input
                      name={`quantity_${j.id}`}
                      aria-label={`Ship now for ${label(j)}`}
                      inputMode="numeric"
                      defaultValue={j.id === preselectJobId ? j.remaining || "" : ""}
                      aria-invalid={err(`quantity_${j.id}`) ? true : undefined}
                      className="w-24 rounded-md border border-slate-300 px-2 py-1.5 tabular-nums"
                    />
                    {err(`quantity_${j.id}`) && <p className="text-sm text-red-700">{err(`quantity_${j.id}`)}</p>}
                  </td>
                  <td className="px-3 py-2">
                    <input type="checkbox" name={`final_${j.id}`} aria-label={`Final shipment for ${label(j)}`} className="h-4 w-4" />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="grid max-w-3xl gap-3 sm:grid-cols-2">
        <h2 className="text-lg font-semibold sm:col-span-2">Ship to</h2>
        <div className="sm:col-span-2"><Field label="Name" name="shipToName" required defaultValue={shipTo.shipToName} error={err("shipToName")} /></div>
        <Field label="Address line 1" name="shipToLine1" defaultValue={shipTo.shipToLine1} error={err("shipToLine1")} />
        <Field label="Address line 2" name="shipToLine2" defaultValue={shipTo.shipToLine2} error={err("shipToLine2")} />
        <Field label="City" name="shipToCity" defaultValue={shipTo.shipToCity} error={err("shipToCity")} />
        <Field label="State" name="shipToState" defaultValue={shipTo.shipToState} error={err("shipToState")} />
        <Field label="Postal code" name="shipToPostal" defaultValue={shipTo.shipToPostal} error={err("shipToPostal")} />
        <Field label="Country" name="shipToCountry" defaultValue={shipTo.shipToCountry} error={err("shipToCountry")} />
      </section>

      <section className="grid max-w-3xl gap-3 sm:grid-cols-3">
        <Field label="Ship date" name="shipDate" type="date" required defaultValue={shipDate} error={err("shipDate")} />
        <Field label="Carrier" name="carrier" placeholder="e.g. UPS Ground" error={err("carrier")} />
        <Field label="Tracking number" name="trackingNumber" error={err("trackingNumber")} />
        <div className="sm:col-span-3">
          <TextAreaField label="Notes (printed on the packing slip)" name="notes" error={err("notes")} />
        </div>
      </section>
      <div className="w-40"><SubmitButton pending={pending}>Ship</SubmitButton></div>
    </form>
  );
}
