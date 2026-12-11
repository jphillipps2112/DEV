"use client";

import { startTransition, useActionState, useState } from "react";
import { Field, FormError, SubmitButton } from "@/components/form";
import { createReceiverAction } from "../actions";

export type ReceiveLine = {
  id: string;
  sequence: number;
  description: string;
  unit: string;
  stockPerUnit: string | null;
  quantity: string;
  received: string;
  remaining: string;
  unitPrice: string;
  stocked: boolean;
  forJobs: { label: string; due: string; quantity: string; received: string }[];
  forStock: string;
};

const cell = "w-full rounded-md border border-slate-300 bg-white px-2 py-1";

/**
 * A new receiver for one PO: the delivery's date and packing slip, then each open line with the quantity that came
 * (blank = didn't come), and for stocked parts the lot/heat number, bin and cert note.
 */
export function ReceiverForm({ poId, lines, today }: { poId: string; lines: ReceiveLine[]; today: string }) {
  const [state, action, pending] = useActionState(createReceiverAction.bind(null, poId, lines.map((l) => l.id)), undefined);
  const [qty, setQty] = useState<Record<string, string>>({});
  const err = (k: string) => state?.fields?.[k];
  return (
    <form
      // Submitted by hand so a failed save keeps everything typed.
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        startTransition(() => action(fd));
      }}
      className="space-y-5"
      data-testid="receiver-form"
    >
      <FormError message={state?.error} />
      <div className="grid gap-4 rounded-lg border border-slate-200 bg-white p-5 shadow-sm sm:grid-cols-3">
        <Field label="Date received" name="receivedAt" type="date" defaultValue={today} max={today} error={err("receivedAt")} />
        <Field label="Packing slip number" name="packingSlip" placeholder="The supplier's packing slip / delivery no." error={err("packingSlip")} />
        <Field label="Notes" name="notes" placeholder="e.g. one bundle damaged" error={err("notes")} />
      </div>

      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-sm text-steel">Enter what came on each line; leave a line blank if it didn’t come. Jobs are filled earliest due date first, the rest goes to stock.</p>
        <button
          type="button"
          onClick={() => setQty(Object.fromEntries(lines.map((l) => [l.id, l.remaining])))}
          className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm hover:bg-slate-100"
        >
          Fill in everything still to come
        </button>
      </div>

      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
        <table className="w-full text-sm" data-testid="receive-lines">
          <thead className="bg-charcoal text-left text-offwhite">
            <tr>
              <th className="px-2 py-2">#</th>
              <th className="px-2 py-2">Item</th>
              <th className="px-2 py-2 text-right">Ordered</th>
              <th className="px-2 py-2 text-right">To come</th>
              <th className="px-2 py-2">For</th>
              <th className="px-2 py-2">Received now</th>
              <th className="px-2 py-2">Lot / heat no.</th>
              <th className="px-2 py-2">Bin / location</th>
              <th className="px-2 py-2">Cert note</th>
              <th className="px-2 py-2">Price if changed ($)</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => {
              const e = (k: string) => err(`${l.id}.${k}`);
              return (
                <tr key={l.id} className="border-t border-slate-100 align-top" data-testid="receive-line">
                  <td className="px-2 py-2 text-steel">{l.sequence}</td>
                  <td className="px-2 py-2">
                    {l.description}
                    {l.stockPerUnit && <span className="block text-xs text-steel">{l.stockPerUnit} per {l.unit}</span>}
                    {!l.stocked && <span className="block text-xs text-steel">Not stocked</span>}
                  </td>
                  <td className="whitespace-nowrap px-2 py-2 text-right tabular-nums">{l.quantity} {l.unit}</td>
                  <td className="whitespace-nowrap px-2 py-2 text-right font-medium tabular-nums">{l.remaining} {l.unit}</td>
                  <td className="px-2 py-2">
                    {l.forJobs.length > 0 ? (
                      <ul className="space-y-0.5">
                        {l.forJobs.map((j) => (
                          <li key={j.label} className="whitespace-nowrap">{j.label}: {j.quantity} {l.unit} <span className="text-steel">(due {j.due})</span></li>
                        ))}
                        <li className="text-steel">Stock: {l.forStock} {l.unit}</li>
                      </ul>
                    ) : (
                      <span className="text-steel">{l.stocked ? "Stock" : "—"}</span>
                    )}
                  </td>
                  <td className="px-2 py-2">
                    <input
                      name={`${l.id}.quantity`}
                      aria-label={`Received now, line ${l.sequence} (${l.unit})`}
                      inputMode="decimal"
                      value={qty[l.id] ?? ""}
                      onChange={(ev) => setQty((q) => ({ ...q, [l.id]: ev.target.value }))}
                      className={`${cell} w-24 text-right`}
                    />
                    {e("quantity") && <span role="alert" className="block text-xs text-red-700">{e("quantity")}</span>}
                  </td>
                  <td className="px-2 py-2">
                    {l.stocked && <input name={`${l.id}.lotNumber`} aria-label={`Lot / heat number, line ${l.sequence}`} className={`${cell} w-28`} />}
                  </td>
                  <td className="px-2 py-2">
                    {l.stocked && <input name={`${l.id}.location`} aria-label={`Bin / location, line ${l.sequence}`} className={`${cell} w-28`} />}
                  </td>
                  <td className="px-2 py-2">
                    {l.stocked && <input name={`${l.id}.certNote`} aria-label={`Cert note, line ${l.sequence}`} className={`${cell} w-36`} />}
                  </td>
                  <td className="px-2 py-2">
                    <input name={`${l.id}.unitPrice`} aria-label={`Price if changed, line ${l.sequence}`} inputMode="decimal" placeholder={l.unitPrice} className={`${cell} w-24 text-right`} />
                    {e("unitPrice") && <span role="alert" className="block text-xs text-red-700">{e("unitPrice")}</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="w-48"><SubmitButton pending={pending}>Save receiver</SubmitButton></div>
    </form>
  );
}
