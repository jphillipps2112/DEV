"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { ActionButton } from "@/components/action-button";
import { FormError, SelectField, SubmitButton } from "@/components/form";
import { buyRequirementsAction, cancelRequirementAction } from "./actions";

const link = "text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal";

export type RequirementRow = {
  id: string;
  job: { id: string; label: string; customer: string };
  part: { id: string; label: string } | null;
  description: string;
  unit: string;
  quantity: string;
  ordered: string;
  toBuy: string;
  needsBuying: boolean;
  onHand: string | null;
  neededBy: string | null;
  pos: { id: string; label: string }[];
};

export function BuyRequirementsForm({
  rows, suppliers, drafts,
}: { rows: RequirementRow[]; suppliers: { value: string; label: string }[]; drafts: { id: string; label: string; supplierId: string }[] }) {
  const [state, action, pending] = useActionState(buyRequirementsAction, undefined);
  const [supplierId, setSupplierId] = useState("");
  const supplierDrafts = drafts.filter((d) => d.supplierId === supplierId);
  return (
    <div className="space-y-4">
      <form id="buy" action={action} className="space-y-3 rounded-lg border border-slate-200 bg-white p-4">
        <FormError message={state?.fields ? (state.fields.requirementIds ?? state.error) : state?.error} />
        <div className="grid items-end gap-3 sm:grid-cols-[2fr_2fr_1fr]">
          <SelectField label="Supplier" name="supplierId" value={supplierId} onChange={(e) => setSupplierId(e.target.value)} error={state?.fields?.supplierId}
            options={[{ value: "", label: "Choose a supplier…" }, ...suppliers]} />
          <SelectField label="Purchase order" name="poId" defaultValue="" key={supplierId}
            options={[{ value: "", label: "Start a new purchase order" }, ...supplierDrafts.map((d) => ({ value: d.id, label: `Add to draft ${d.label}` }))]} />
          <div><SubmitButton pending={pending}>Put on purchase order</SubmitButton></div>
        </div>
      </form>
      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50 text-slate-600">
            <tr>
              <th className="px-3 py-2"><span className="sr-only">Buy</span></th>
              <th className="px-3 py-2 font-medium">Job</th>
              <th className="px-3 py-2 font-medium">Material</th>
              <th className="px-3 py-2 text-right font-medium">Needed</th>
              <th className="px-3 py-2 text-right font-medium">On order</th>
              <th className="px-3 py-2 text-right font-medium">To buy</th>
              <th className="px-3 py-2 text-right font-medium">In stock</th>
              <th className="px-3 py-2 font-medium">Needed by</th>
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-t border-slate-100" data-testid="requirement-row">
                <td className="px-3 py-2">
                  {r.needsBuying && (
                    <input type="checkbox" form="buy" name="requirementIds" value={r.id} aria-label={`Buy ${r.description} for ${r.job.label}`} />
                  )}
                </td>
                <td className="px-3 py-2">
                  <Link href={`/jobs/${r.job.id}`} className={link}>{r.job.label}</Link>
                  <span className="block text-xs text-slate-500">{r.job.customer}</span>
                </td>
                <td className="px-3 py-2">
                  {r.part ? <Link href={`/parts/${r.part.id}`} className={link}>{r.description}</Link> : <>{r.description} <span className="text-xs text-slate-500">(typed in)</span></>}
                </td>
                <td className="px-3 py-2 text-right tabular-nums">{r.quantity} {r.unit}</td>
                <td className="px-3 py-2 text-right tabular-nums">
                  {r.ordered}
                  {r.pos.length > 0 && (
                    <span className="block text-xs">
                      {r.pos.map((p, i) => <span key={p.id}>{i > 0 && ", "}<Link href={`/purchasing/${p.id}`} className={link}>{p.label}</Link></span>)}
                    </span>
                  )}
                </td>
                <td className="px-3 py-2 text-right font-medium tabular-nums" data-testid="requirement-to-buy">{r.toBuy} {r.unit}</td>
                <td className="px-3 py-2 text-right tabular-nums">{r.onHand ?? "—"}</td>
                <td className="px-3 py-2">{r.neededBy ?? "—"}</td>
                <td className="px-3 py-2 text-right">
                  <ActionButton action={cancelRequirementAction.bind(null, r.id)} confirmText="Remove this requirement? Anything already on a PO stays bought for the job.">Remove</ActionButton>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
