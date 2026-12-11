"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { Field, FormError, FormSuccess, SelectField, SubmitButton, TextAreaField } from "@/components/form";
import { AssemblyChoice } from "../jobs/assembly-choice";
import {
  addSalesOrderLineAction, cancelSalesOrderAction, createSalesOrderAction, releaseLineAction, removeSalesOrderLineAction,
  reopenSalesOrderAction, updateSalesOrderAction, updateSalesOrderLineAction,
} from "./actions";

type Option = { value: string; label: string };
const link = "text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal";
const dateValue = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString().slice(0, 10) : "");

export function NewSalesOrderForm({ customers, customerId }: { customers: Option[]; customerId?: string }) {
  const [state, action, pending] = useActionState(createSalesOrderAction, undefined);
  const err = (k: string) => state?.fields?.[k];
  return (
    <form action={action} className="space-y-4 rounded-lg border border-slate-200 bg-white p-5">
      <FormError message={state?.error} />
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

type Header = {
  customerPo: string | null;
  needBy: Date | null;
  promiseDate: Date | null;
  notes: string | null;
  paymentTerms: string;
  shipTo: { name: string; line1: string | null; line2: string | null; city: string | null; state: string | null; postal: string | null; country: string | null };
};

export function HeaderForm({ id, header, terms }: { id: string; header: Header; terms: Option[] }) {
  const [state, action, pending] = useActionState(updateSalesOrderAction.bind(null, id), undefined);
  const err = (k: string) => state?.fields?.[k];
  const s = header.shipTo;
  return (
    <form action={action} className="space-y-4" data-testid="so-header-form">
      <FormError message={state?.fields ? undefined : state?.error} />
      <FormSuccess message={state?.ok} />
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Customer PO" name="customerPo" defaultValue={header.customerPo ?? ""} error={err("customerPo")} />
        <Field label="Need-by date" name="needBy" type="date" defaultValue={dateValue(header.needBy)} error={err("needBy")} />
        <Field label="Promise date" name="promiseDate" type="date" defaultValue={dateValue(header.promiseDate)} error={err("promiseDate")} />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Ship to" name="shipToName" defaultValue={s.name} error={err("shipToName")} />
        <SelectField label="Payment terms" name="paymentTerms" defaultValue={header.paymentTerms} options={terms} />
        <Field label="Address line 1" name="shipToLine1" defaultValue={s.line1 ?? ""} />
        <Field label="Address line 2" name="shipToLine2" defaultValue={s.line2 ?? ""} />
      </div>
      <div className="grid gap-4 sm:grid-cols-4">
        <Field label="City" name="shipToCity" defaultValue={s.city ?? ""} />
        <Field label="State" name="shipToState" defaultValue={s.state ?? ""} />
        <Field label="Postal code" name="shipToPostal" defaultValue={s.postal ?? ""} />
        <Field label="Country" name="shipToCountry" defaultValue={s.country ?? ""} />
      </div>
      <TextAreaField label="Notes" name="notes" defaultValue={header.notes ?? ""} error={err("notes")} />
      <p className="text-xs text-steel">A new customer PO is copied onto this order&apos;s jobs.</p>
      <div className="w-40"><SubmitButton pending={pending}>Save order</SubmitButton></div>
    </form>
  );
}

export function AddLineForm({ id, parts }: { id: string; parts: Option[] }) {
  const [mode, setMode] = useState<"part" | "freeform">(parts.length ? "part" : "freeform");
  const [state, action, pending] = useActionState(addSalesOrderLineAction.bind(null, id), undefined);
  const err = (k: string) => state?.fields?.[k];
  return (
    <form action={action} key={state?.ok ?? JSON.stringify(state?.fields ?? {})} className="space-y-3 rounded-lg border border-dashed border-slate-300 bg-white p-4" data-testid="so-add-line">
      <fieldset className="flex flex-wrap gap-4 text-sm">
        <legend className="mb-1 font-medium">Add a line</legend>
        <label className="flex items-center gap-2"><input type="radio" checked={mode === "part"} onChange={() => setMode("part")} />Existing part</label>
        <label className="flex items-center gap-2"><input type="radio" checked={mode === "freeform"} onChange={() => setMode("freeform")} />Quick item (no part record)</label>
      </fieldset>
      <FormError message={state?.fields ? undefined : state?.error} />
      <FormSuccess message={state?.ok} />
      {mode === "part" ? (
        <SelectField label="Part" name="partId" defaultValue="" error={err("partId")} options={[{ value: "", label: "Choose a part…" }, ...parts]} />
      ) : (
        <div className="grid gap-3 sm:grid-cols-[1fr_2fr]">
          <Field label="Customer part number" name="freeformNumber" placeholder="optional" error={err("freeformNumber")} />
          <Field label="What is being made" name="freeformDescription" error={err("freeformDescription") ?? err("partId")} />
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-4">
        <Field label="Quantity" name="quantity" inputMode="numeric" error={err("quantity")} />
        <Field label="Unit price ($)" name="unitPrice" inputMode="decimal" error={err("unitPrice")} />
        <Field label="Need by" name="needBy" type="date" error={err("needBy")} />
        <Field label="Promise date" name="promiseDate" type="date" error={err("promiseDate")} />
      </div>
      <p className="text-xs text-steel">Leave the dates blank to use the order&apos;s dates.</p>
      <div className="w-40"><SubmitButton pending={pending}>Add line</SubmitButton></div>
    </form>
  );
}

type LineValues = {
  id: string;
  quantity: number;
  unitPrice: string;
  ownNeedBy: Date | null;
  ownPromiseDate: Date | null;
  notes: string | null;
};

export function EditLineForm({ id, line }: { id: string; line: LineValues }) {
  const [state, action, pending] = useActionState(updateSalesOrderLineAction.bind(null, id, line.id), undefined);
  const err = (k: string) => state?.fields?.[k];
  return (
    <details className="text-sm">
      <summary className="cursor-pointer text-charcoal">Change line</summary>
      <form action={action} className="mt-2 space-y-3 rounded-md border border-slate-200 bg-white p-3">
        <FormError message={state?.fields ? undefined : state?.error} />
        <FormSuccess message={state?.ok} />
        <div className="grid gap-3 sm:grid-cols-4">
          <Field label="Quantity" name="quantity" inputMode="numeric" defaultValue={line.quantity} error={err("quantity")} />
          <Field label="Unit price ($)" name="unitPrice" inputMode="decimal" defaultValue={line.unitPrice} error={err("unitPrice")} />
          <Field label="Need by" name="needBy" type="date" defaultValue={dateValue(line.ownNeedBy)} error={err("needBy")} />
          <Field label="Promise date" name="promiseDate" type="date" defaultValue={dateValue(line.ownPromiseDate)} error={err("promiseDate")} />
        </div>
        <Field label="Line notes" name="notes" defaultValue={line.notes ?? ""} error={err("notes")} />
        <p className="text-xs text-steel">Jobs already made keep their own quantity, price and due date.</p>
        <div className="w-32"><SubmitButton pending={pending}>Save line</SubmitButton></div>
      </form>
    </details>
  );
}

export function ReleaseForm({
  id, lineId, toRelease, promiseDate, isAssembly, stock,
}: {
  id: string; lineId: string; toRelease: number; promiseDate: Date | null; isAssembly: boolean;
  /** Part lines: the suggested extra for stock and why. */
  stock: { quantity: number; reason: string } | null;
}) {
  const [state, action, pending] = useActionState(releaseLineAction.bind(null, id, lineId), undefined);
  const err = (k: string) => state?.fields?.[k];
  return (
    <form action={action} key={state?.ok ?? ""} className="space-y-2" data-testid="release-form">
      <div className="flex flex-wrap items-end gap-2">
        <div className="w-36"><Field label="Quantity for the order" name="quantity" inputMode="numeric" defaultValue={toRelease || ""} error={err("quantity")} /></div>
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

export function RemoveLineButton({ id, lineId }: { id: string; lineId: string }) {
  const [state, action, pending] = useActionState(removeSalesOrderLineAction.bind(null, id, lineId), undefined);
  return (
    <form action={action}>
      <button disabled={pending} className="rounded-md px-2 py-1 text-sm text-slate-700 hover:bg-slate-100">Remove line</button>
      {state?.error && <p role="alert" className="text-sm text-red-700">{state.error}</p>}
    </form>
  );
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
