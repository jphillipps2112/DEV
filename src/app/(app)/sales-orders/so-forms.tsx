"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { Field, FormError, FormSuccess, SelectField, SubmitButton, TextAreaField } from "@/components/form";
import { ActionButton } from "@/components/action-button";
import { AddInput, AddRow } from "@/components/line-grid";
import { AssemblyChoice } from "../jobs/assembly-choice";
import {
  addSalesOrderLineAction, cancelSalesOrderAction, createSalesOrderAction, releaseLineAction, releaseLineAndOpenAction, releaseAllLinesAction, removeSalesOrderLineAction,
  reopenSalesOrderAction,
} from "./actions";

type Option = { value: string; label: string };
const link = "text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal";
const dateValue = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString().slice(0, 10) : "");

export function NewSalesOrderForm({ customers, customerId, partId }: { customers: Option[]; customerId?: string; partId?: string }) {
  const [state, action, pending] = useActionState(createSalesOrderAction, undefined);
  const err = (k: string) => state?.fields?.[k];
  return (
    <form action={action} className="space-y-4 rounded-lg border border-slate-200 bg-white p-5">
      <FormError message={state?.error} />
      {partId && <input type="hidden" name="partId" value={partId} />}
      <div className="space-y-1">
        <SelectField label="Customer" name="customerId" defaultValue={customerId ?? ""} error={err("customerId")}
          options={[{ value: "", label: "Choose a customer…" }, ...customers]} />
        <Link href="/customers/new?then=so" className={`text-sm ${link}`}>New customer</Link>
      </div>
      <Field label="Customer PO" name="customerPo" error={err("customerPo")} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Need-by date (customer's request)" name="needBy" type="date" error={err("needBy")} />
        <Field label="Promise date (what you commit to)" name="promiseDate" type="date" error={err("promiseDate")} />
      </div>
      <TextAreaField label="Notes" name="notes" error={err("notes")} />
      <div className="w-48"><SubmitButton pending={pending}>Create sales order</SubmitButton></div>
    </form>
  );
}

const QUICK = "__quick";

/** The "add a line" row at the bottom of the order's grid. */
export function SoAddRow({ id, parts, defaultPart }: { id: string; parts: Option[]; defaultPart?: string }) {
  return (
    <AddRow
      action={addSalesOrderLineAction.bind(null, id)}
      testId="so-add-line"
      note="Pick a part or “Quick item” and type it in. Leave the dates blank to use the order’s dates."
      cells={() => <SoAddCells parts={parts} defaultPart={defaultPart} />}
    />
  );
}

function SoAddCells({ parts, defaultPart }: { parts: Option[]; defaultPart?: string }) {
  const [pick, setPick] = useState(defaultPart && parts.some((p) => p.value === defaultPart) ? defaultPart : parts.length ? "" : QUICK);
  const quick = pick === QUICK;
  return (
    <>
      <td className="px-2 py-1.5 text-steel">+</td>
      <td className="space-y-1 px-2 py-1.5">
        <select aria-label="Item" value={pick} onChange={(e) => setPick(e.target.value)}
          className="w-full min-w-48 rounded border border-slate-300 bg-white px-1.5 py-1">
          <option value="">Choose a part…</option>
          {parts.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
          <option value={QUICK}>Quick item (no part record)</option>
        </select>
        <AddInput label="partId" name="partId" type="hidden" value={quick ? "" : pick} readOnly />
        {quick && (
          <div className="flex gap-1">
            <AddInput label="Customer part number" name="freeformNumber" placeholder="Part no. (optional)" className="w-32" />
            <AddInput label="What is being made" name="freeformDescription" placeholder="What is being made" />
          </div>
        )}
      </td>
      <td className="px-2 py-1.5"><AddInput label="Quantity" name="quantity" inputMode="numeric" className="w-20 text-right" /></td>
      <td className="px-2 py-1.5"><AddInput label="Unit price ($)" name="unitPrice" inputMode="decimal" className="w-24 text-right" /></td>
      <td className="px-2 py-1.5" />
      <td className="px-2 py-1.5"><AddInput label="Need by" name="needBy" type="date" className="w-36" /></td>
      <td className="px-2 py-1.5"><AddInput label="Promise date" name="promiseDate" type="date" className="w-36" /></td>
      <td className="px-2 py-1.5" colSpan={2} />
    </>
  );
}

export function ReleaseForm({
  id, lineId, toRelease, promiseDate, isAssembly, stock, openJob = false,
}: {
  id: string; lineId: string; toRelease: number; promiseDate: Date | null; isAssembly: boolean;
  /** Part lines: the suggested extra for stock and why. */
  stock: { quantity: number; reason: string } | null;
  /** Go to the new job once it's made (New job → From a sales order). */
  openJob?: boolean;
}) {
  const [state, action, pending] = useActionState((openJob ? releaseLineAndOpenAction : releaseLineAction).bind(null, id, lineId), undefined);
  const err = (k: string) => state?.fields?.[k];
  return (
    <form action={action} key={state?.ok ?? ""} className="space-y-2" data-testid="release-form">
      <div className="flex flex-wrap items-end gap-2">
        <div className="w-44"><Field label="Quantity for the order" name="quantity" inputMode="numeric" defaultValue={toRelease || ""} error={err("quantity")} /></div>
        {stock && (
          <div className="w-32"><Field label="Extra for stock" name="stockQuantity" inputMode="numeric" defaultValue={stock.quantity || ""} placeholder="none" error={err("stockQuantity")} /></div>
        )}
        <div className="w-44"><Field label="Job due date" name="dueDate" type="date" defaultValue={dateValue(promiseDate)} error={err("dueDate")} /></div>
        <div className="w-32"><SubmitButton pending={pending}>Make job</SubmitButton></div>
      </div>
      {stock && stock.quantity > 0 && <p className="text-sm text-steel" data-testid="stock-hint">{stock.reason} Clear it to make only the order.</p>}
      {isAssembly && <AssemblyChoice name="assemblyMode" />}
      <FormError message={state?.fields ? undefined : state?.error} />
      <FormSuccess message={state?.ok} />
    </form>
  );
}

export function CreateJobsButton({ id }: { id: string }) {
  return <ActionButton action={releaseAllLinesAction.bind(null, id)} tone="primary">Create jobs</ActionButton>;
}

export function RemoveLineButton({ id, lineId }: { id: string; lineId: string }) {
  return <ActionButton action={removeSalesOrderLineAction.bind(null, id, lineId)} tone="danger">Remove</ActionButton>;
}

export function CancelReopenButton({ id, cancelled }: { id: string; cancelled: boolean }) {
  const [state, action, pending] = useActionState(
    (cancelled ? reopenSalesOrderAction : cancelSalesOrderAction).bind(null, id),
    undefined,
  );
  return (
    <form action={action}>
      <button disabled={pending} className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm hover:bg-slate-100">
        {cancelled ? "Reopen order" : "Cancel order"}
      </button>
      {state?.error && <p role="alert" className="mt-1 max-w-xs text-sm text-red-700">{state.error}</p>}
    </form>
  );
}
