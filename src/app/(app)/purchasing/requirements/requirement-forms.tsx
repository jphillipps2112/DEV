"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { ActionButton } from "@/components/action-button";
import { FormError, SelectField, SubmitButton } from "@/components/form";
import { DataTable } from "@/components/data-table";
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
      <DataTable
        id="job-requirements"
        columns={[
          { key: "pick", label: "Buy", plain: true },
          { key: "job", label: "Job" },
          { key: "customer", label: "Customer" },
          { key: "material", label: "Material" },
          { key: "needed", label: "Needed", kind: "number" },
          { key: "ordered", label: "On order", kind: "number" },
          { key: "toBuy", label: "To buy", kind: "number" },
          { key: "onHand", label: "In stock", kind: "number" },
          { key: "neededBy", label: "Needed by", kind: "date" },
          { key: "remove", label: "", plain: true },
        ]}
        rows={rows.map((r) => ({
          id: r.id,
          testId: "requirement-row",
          values: {
            pick: null,
            job: r.job.label,
            customer: r.job.customer,
            material: r.description,
            needed: r.quantity,
            ordered: r.ordered,
            toBuy: r.toBuy,
            onHand: r.onHand,
            neededBy: r.neededBy,
            remove: null,
          },
          cells: {
            pick: r.needsBuying ? <input type="checkbox" form="buy" name="requirementIds" value={r.id} aria-label={`Buy ${r.description} for ${r.job.label}`} /> : null,
            job: <Link href={`/jobs/${r.job.id}`} className={link}>{r.job.label}</Link>,
            material: r.part ? <Link href={`/parts/${r.part.id}`} className={link}>{r.description}</Link> : <>{r.description} <span className="text-xs text-slate-500">(typed in)</span></>,
            needed: `${r.quantity} ${r.unit}`,
            ordered: (
              <>
                {r.ordered}
                {r.pos.length > 0 && (
                  <span className="block text-xs">
                    {r.pos.map((p, i) => <span key={p.id}>{i > 0 && ", "}<Link href={`/purchasing/${p.id}`} className={link}>{p.label}</Link></span>)}
                  </span>
                )}
              </>
            ),
            toBuy: <span className="font-medium" data-testid="requirement-to-buy">{r.toBuy} {r.unit}</span>,
            onHand: r.onHand ?? "—",
            remove: <ActionButton action={cancelRequirementAction.bind(null, r.id)} confirmText="Remove this requirement? Anything already on a PO stays bought for the job.">Remove</ActionButton>,
          },
        }))}
      />
    </div>
  );
}
