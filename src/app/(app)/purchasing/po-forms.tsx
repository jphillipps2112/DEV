"use client";

import Link from "next/link";
import { useActionState } from "react";
import { ActionButton } from "@/components/action-button";
import { Field, FormError, SelectField, SubmitButton } from "@/components/form";
import {
  addAllocationAction, createPurchaseOrderAction, receivePoLineAction, removeAllocationAction, removePoLineAction,
  setPoStatusAction,
} from "./actions";

const link = "text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal";

export function NewPoForm({ suppliers, defaultSupplier, partId }: { suppliers: { value: string; label: string }[]; defaultSupplier?: string; partId?: string }) {
  const [state, action, pending] = useActionState(createPurchaseOrderAction, undefined);
  const err = (k: string) => state?.fields?.[k];
  return (
    <form action={action} className="space-y-4 rounded-lg border border-slate-200 bg-white p-5">
      <FormError message={state?.fields ? undefined : state?.error} />
      {partId && <input type="hidden" name="partId" value={partId} />}
      <SelectField label="Supplier" name="supplierId" defaultValue={defaultSupplier ?? ""} error={err("supplierId")}
        options={[{ value: "", label: "Choose a supplier…" }, ...suppliers]} />
      <p className="-mt-2 text-sm"><Link href="/suppliers/new?then=po" className={link}>New supplier</Link></p>
      <Field label="Due date" name="dueDate" type="date" error={err("dueDate")} />
      <SubmitButton pending={pending}>Start purchase order</SubmitButton>
    </form>
  );
}

export function PoStatusButtons({ id, status }: { id: string; status: string }) {
  return (
    <div className="flex flex-wrap gap-2">
      {status === "DRAFT" && <ActionButton action={setPoStatusAction.bind(null, id, "ORDERED")} tone="primary">Mark as ordered</ActionButton>}
      {status === "ORDERED" && <ActionButton action={setPoStatusAction.bind(null, id, "DRAFT")}>Back to draft</ActionButton>}
      {(status === "ORDERED" || status === "PARTIAL") && (
        <ActionButton action={setPoStatusAction.bind(null, id, "CLOSED")} confirmText="Close this order? Anything not yet received won't come.">Close short</ActionButton>
      )}
      {(status === "DRAFT" || status === "ORDERED") && (
        <ActionButton action={setPoStatusAction.bind(null, id, "CANCELLED")} confirmText="Cancel this purchase order?" tone="danger">Cancel PO</ActionButton>
      )}
    </div>
  );
}



export function RemovePoLineButton({ id, lineId }: { id: string; lineId: string }) {
  return <ActionButton action={removePoLineAction.bind(null, id, lineId)} tone="danger">Remove</ActionButton>;
}

/** Put part of a line toward a job; the rest of the line stays for stock. */
export function AddAllocationForm({ id, lineId, unit, jobs }: { id: string; lineId: string; unit: string; jobs: { value: string; label: string }[] }) {
  const [state, action, pending] = useActionState(addAllocationAction.bind(null, id, lineId), undefined);
  return (
    <details className="text-sm">
      <summary className="cursor-pointer text-steel">Buy some of this line for a job</summary>
      <form action={action} key={state?.ok ?? JSON.stringify(state)} className="mt-2 flex flex-wrap items-end gap-2" data-testid="add-allocation">
        <label className="flex flex-col">Job
          <select name="jobId" defaultValue="" className="max-w-72 rounded-md border border-slate-300 bg-white px-2 py-1">
            <option value="">Choose…</option>
            {jobs.map((j) => <option key={j.value} value={j.value}>{j.label}</option>)}
          </select>
        </label>
        <label className="flex flex-col">Quantity ({unit})
          <input name="quantity" inputMode="decimal" className="w-24 rounded-md border border-slate-300 bg-white px-2 py-1 text-right" />
        </label>
        <button disabled={pending} className="rounded-md border border-slate-300 bg-white px-2 py-1 hover:bg-slate-100 disabled:opacity-60">Add job</button>
        {(state?.error || state?.fields) && <p role="alert" className="w-full text-red-700">{state.fields?.jobId ?? state.fields?.quantity ?? state.error}</p>}
      </form>
    </details>
  );
}

export function RemoveAllocationButton({ id, allocationId }: { id: string; allocationId: string }) {
  return <ActionButton action={removeAllocationAction.bind(null, id, allocationId)} tone="danger">Take off</ActionButton>;
}

export function ReceiveLineForm({
  id, lineId, unit, remaining, stocked, forJobs,
}: { id: string; lineId: string; unit: string; remaining: string; stocked: boolean; forJobs: boolean }) {
  const [state, action, pending] = useActionState(receivePoLineAction.bind(null, id, lineId), undefined);
  const err = (k: string) => state?.fields?.[k];
  return (
    <form action={action} key={state?.ok ?? JSON.stringify(state)} className="space-y-2" data-testid="receive-form">
      <FormError message={state?.fields ? undefined : state?.error} />
      <div className="grid items-end gap-2 sm:grid-cols-6">
        <Field label={`Receive (${unit})`} name="quantity" inputMode="decimal" defaultValue={remaining} error={err("quantity")} />
        <Field label="Price if changed ($)" name="unitPrice" inputMode="decimal" error={err("unitPrice")} />
        {stocked && <Field label="Lot / heat number" name="lotNumber" error={err("lotNumber")} />}
        {stocked && <Field label="Bin / location" name="location" error={err("location")} />}
        {stocked && <Field label="Cert note" name="certNote" error={err("certNote")} />}
        <div><SubmitButton pending={pending}>Receive</SubmitButton></div>
      </div>
      {forJobs && <p className="text-xs text-steel">The jobs’ portions go straight onto the jobs (work in progress); the rest goes into stock.</p>}
    </form>
  );
}
