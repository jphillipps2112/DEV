"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { ActionButton } from "@/components/action-button";
import { AddInput, AddRow, AddSelect } from "@/components/line-grid";
import { Field, FormError, SelectField, SubmitButton } from "@/components/form";
import {
  addAllocationAction, addPoLineAction, createPurchaseOrderAction, receivePoLineAction, removeAllocationAction, removePoLineAction,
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

export type PoPartOption = { id: string; label: string; unit: string; price: string | null };

const TYPED = "__typed";

/** The "add a line" row at the bottom of the PO grid (drafts). */
export function PoAddRow({ id, parts, jobs, defaultPart }: { id: string; parts: PoPartOption[]; jobs: { value: string; label: string }[]; defaultPart?: string }) {
  return (
    <AddRow
      action={addPoLineAction.bind(null, id)}
      testId="add-po-line"
      note="Pick a part (it goes into stock) or “Something else” and type it in. A job is optional; blank “for the job” = the whole line, the rest goes to stock."
      cells={() => <PoAddCells parts={parts} jobs={jobs} defaultPart={defaultPart} />}
    />
  );
}

// Its own component so the add row starts fresh after each line is added.
function PoAddCells({ parts, jobs, defaultPart }: { parts: PoPartOption[]; jobs: { value: string; label: string }[]; defaultPart?: string }) {
  const [pick, setPick] = useState(defaultPart && parts.some((p) => p.id === defaultPart) ? defaultPart : parts.length ? "" : TYPED);
  const chosen = parts.find((p) => p.id === pick);
  const typed = pick === TYPED;
  return (
    <>
      <td className="px-2 py-1.5 text-steel">+</td>
      <td className="space-y-1 px-2 py-1.5">
        <select aria-label="Item" value={pick} onChange={(e) => setPick(e.target.value)}
          className="w-full min-w-48 rounded border border-slate-300 bg-white px-1.5 py-1">
          <option value="">Choose a part…</option>
          {parts.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          <option value={TYPED}>Something else (type it in)</option>
        </select>
        <HiddenField name="partId" value={typed ? "" : pick} />
        {typed && <AddInput label="What" name="description" placeholder="e.g. 1/2 in end mill" />}
      </td>
      <td className="px-2 py-1.5"><AddInput label="Quantity" name="quantity" inputMode="decimal" className="w-20 text-right" /></td>
      <td className="px-2 py-1.5">
        {typed ? <AddInput label="Unit" name="unit" placeholder="ea" className="w-16" /> : <span className="text-steel">{chosen?.unit ?? ""}</span>}
      </td>
      <td className="px-2 py-1.5"><AddInput label="Price ($)" name="unitPrice" inputMode="decimal" placeholder={chosen?.price ?? ""} className="w-24 text-right" /></td>
      <td className="px-2 py-1.5" />
      <td className="px-2 py-1.5"><AddInput label="Line due date" name="dueDate" type="date" className="w-36" /></td>
      <td className="space-y-1 px-2 py-1.5">
        <AddSelect label="For job" name="jobId" defaultValue="" options={[{ value: "", label: "Stock / none" }, ...jobs]} className="max-w-56" />
        <AddInput label="How much is for the job" name="jobQuantity" inputMode="decimal" placeholder="for the job (blank = all)" className="w-40" />
      </td>
    </>
  );
}

function HiddenField({ name, value }: { name: string; value: string }) {
  return <AddInput label={name} name={name} value={value} type="hidden" readOnly />;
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
