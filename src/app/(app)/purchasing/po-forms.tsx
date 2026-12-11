"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { ActionButton } from "@/components/action-button";
import { Field, FormError, FormSuccess, SelectField, SubmitButton, TextAreaField } from "@/components/form";
import {
  addAllocationAction, addPoLineAction, createPurchaseOrderAction, receivePoLineAction, removeAllocationAction, removePoLineAction,
  setPoStatusAction, updatePoLineAction, updatePurchaseOrderAction,
} from "./actions";

const link = "text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal";

export function NewPoForm({ suppliers, defaultSupplier }: { suppliers: { value: string; label: string }[]; defaultSupplier?: string }) {
  const [state, action, pending] = useActionState(createPurchaseOrderAction, undefined);
  const err = (k: string) => state?.fields?.[k];
  return (
    <form action={action} className="space-y-4 rounded-lg border border-slate-200 bg-white p-5">
      <FormError message={state?.fields ? undefined : state?.error} />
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

export function PoDetailsForm({ id, dueDate, notes }: { id: string; dueDate: string; notes: string }) {
  const [state, action, pending] = useActionState(updatePurchaseOrderAction.bind(null, id), undefined);
  return (
    <form action={action} className="space-y-3">
      <FormError message={state?.fields ? undefined : state?.error} />
      <FormSuccess message={state?.ok} />
      <div className="max-w-xs"><Field label="Due date" name="dueDate" type="date" defaultValue={dueDate} error={state?.fields?.dueDate} /></div>
      <TextAreaField label="Notes (printed on the PO)" name="notes" defaultValue={notes} error={state?.fields?.notes} />
      <div className="w-32"><SubmitButton pending={pending}>Save</SubmitButton></div>
    </form>
  );
}

export type PoPartOption = { id: string; label: string; unit: string; price: string | null };

export function AddPoLineForm({ id, parts, jobs }: { id: string; parts: PoPartOption[]; jobs: { value: string; label: string }[] }) {
  const [state, action, pending] = useActionState(addPoLineAction.bind(null, id), undefined);
  const [source, setSource] = useState<"PART" | "TYPED">(parts.length ? "PART" : "TYPED");
  const [partId, setPartId] = useState("");
  const chosen = parts.find((p) => p.id === partId);
  const err = (k: string) => state?.fields?.[k];
  return (
    <form action={action} key={state?.ok ?? JSON.stringify(state)} className="space-y-3 rounded-lg border border-dashed border-slate-300 p-4">
      <fieldset className="flex gap-4 text-sm">
        <legend className="mb-1 font-medium">Add a line</legend>
        <label className="flex items-center gap-2"><input type="radio" name="source" value="PART" checked={source === "PART"} onChange={() => setSource("PART")} /> A part (goes into stock)</label>
        <label className="flex items-center gap-2"><input type="radio" name="source" value="TYPED" checked={source === "TYPED"} onChange={() => setSource("TYPED")} /> Something else</label>
      </fieldset>
      {state?.error && !state.fields && <FormError message={state.error} />}
      {source === "PART" ? (
        <div className="grid items-end gap-3 sm:grid-cols-[3fr_1fr_1fr]">
          <SelectField label="Part" name="partId" value={partId} onChange={(e) => setPartId(e.target.value)} error={err("partId")}
            options={[{ value: "", label: "Choose…" }, ...parts.map((p) => ({ value: p.id, label: p.label }))]} />
          <Field label={`Quantity${chosen ? ` (${chosen.unit})` : ""}`} name="quantity" inputMode="decimal" error={err("quantity")} />
          <Field label={`Price${chosen ? ` per ${chosen.unit}` : ""} ($)`} name="unitPrice" inputMode="decimal" placeholder={chosen?.price ?? ""} error={err("unitPrice")} />
        </div>
      ) : (
        <div className="grid items-end gap-3 sm:grid-cols-[3fr_1fr_1fr_1fr]">
          <Field label="What" name="description" placeholder="e.g. 1/2 in end mill" error={err("description") ?? err("partId")} />
          <Field label="Quantity" name="quantity" inputMode="decimal" error={err("quantity")} />
          <Field label="Unit" name="unit" placeholder="ea" error={err("unit")} />
          <Field label="Price per unit ($)" name="unitPrice" inputMode="decimal" error={err("unitPrice")} />
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-3">
        <SelectField label="For job (optional)" name="jobId" defaultValue="" error={err("jobId")} options={[{ value: "", label: "Stock / none" }, ...jobs]} />
        <Field label="How much is for the job (blank = all; the rest goes to stock)" name="jobQuantity" inputMode="decimal" error={err("jobQuantity")} />
        <Field label="Line due date (optional)" name="dueDate" type="date" error={err("dueDate")} />
      </div>
      <div className="w-36"><SubmitButton pending={pending}>Add line</SubmitButton></div>
    </form>
  );
}

export function RemovePoLineButton({ id, lineId }: { id: string; lineId: string }) {
  return <ActionButton action={removePoLineAction.bind(null, id, lineId)} tone="danger">Remove</ActionButton>;
}

export function EditPoLineForm({ id, lineId, unit, quantity, unitPrice }: { id: string; lineId: string; unit: string; quantity: string; unitPrice: string }) {
  const [state, action, pending] = useActionState(updatePoLineAction.bind(null, id, lineId), undefined);
  return (
    <form action={action} className="flex flex-wrap items-end gap-2 text-sm" data-testid="edit-po-line">
      <label className="flex flex-col">Quantity ({unit})
        <input name="quantity" defaultValue={quantity} inputMode="decimal" className="w-24 rounded-md border border-slate-300 bg-white px-2 py-1 text-right" />
      </label>
      <label className="flex flex-col">Price per {unit} ($)
        <input name="unitPrice" defaultValue={unitPrice} inputMode="decimal" className="w-24 rounded-md border border-slate-300 bg-white px-2 py-1 text-right" />
      </label>
      <button disabled={pending} className="rounded-md border border-slate-300 bg-white px-2 py-1 hover:bg-slate-100 disabled:opacity-60">Save line</button>
      {(state?.error || state?.fields) && <p role="alert" className="w-full text-red-700">{state.fields?.quantity ?? state.fields?.unitPrice ?? state.error}</p>}
    </form>
  );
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
