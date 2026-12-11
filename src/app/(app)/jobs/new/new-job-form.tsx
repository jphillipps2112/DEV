"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { AssemblyChoice } from "../assembly-choice";
import { Field, FormError, SelectField, SubmitButton, TextAreaField } from "@/components/form";
import { createJobAction, suggestStockAction } from "../actions";

export type JobPartOption = { id: string; customerId: string | null; label: string; hasRouting: boolean; isAssembly: boolean; made: boolean };
type Purpose = "order" | "stock";
type Mode = "part" | "freeform" | "new";

const link = "text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal";

export function NewJobForm({
  customers,
  parts,
  initial = {},
}: {
  customers: { id: string; name: string }[];
  parts: JobPartOption[];
  initial?: { customerId?: string; partId?: string; forStock?: boolean };
}) {
  const [state, action, pending] = useActionState(createJobAction, undefined);
  const [customerId, setCustomerId] = useState(initial.customerId ?? "");
  const [mode, setMode] = useState<Mode>("part");
  const [partId, setPartId] = useState(initial.partId ?? "");
  const [purpose, setPurpose] = useState<Purpose>(initial.forStock ? "stock" : "order");
  const [quantity, setQuantity] = useState("");
  const [stock, setStock] = useState("");
  const [hint, setHint] = useState("");
  const err = (k: string) => state?.fields?.[k];
  const forStock = purpose === "stock";
  // A customer's own parts first, then the shop's parts (no customer). For stock: every part, including purchased
  // parts that have a routing (sometimes made in house).
  const forOrders = parts.filter((p) => p.made);
  const choices = forStock
    ? parts
    : customerId
      ? [...forOrders.filter((p) => p.customerId === customerId), ...forOrders.filter((p) => p.customerId === null)]
      : [];
  const suggest = async () => {
    const r = await suggestStockAction(partId, quantity);
    setStock(r.quantity ? String(r.quantity) : "");
    setHint(r.message);
  };
  const chosen = choices.find((p) => p.id === partId);
  return (
    <form action={action} className="space-y-4 rounded-lg border border-slate-200 bg-white p-5">
      <FormError message={state?.fields ? undefined : state?.error} />
      <fieldset className="flex flex-wrap gap-4 text-sm" data-testid="job-purpose">
        <legend className="mb-1 font-medium">Who it&apos;s for</legend>
        <label className="flex items-center gap-2">
          <input type="radio" name="purpose" value="order" checked={!forStock} onChange={() => setPurpose("order")} />
          A customer order (with extra for stock if wanted)
        </label>
        <label className="flex items-center gap-2">
          <input type="radio" name="purpose" value="stock" checked={forStock} onChange={() => { setPurpose("stock"); setMode("part"); setPartId(""); }} />
          Stock only
        </label>
      </fieldset>
      {!forStock && (<>
      <SelectField
        label="Customer"
        name="customerId"
        value={customerId}
        onChange={(e) => {
          setCustomerId(e.target.value);
          setPartId("");
        }}
        error={err("customerId")}
        options={[{ value: "", label: "Choose a customer…" }, ...customers.map((c) => ({ value: c.id, label: c.name }))]}
      />
      <p className="-mt-2 text-sm">
        <Link href="/customers/new?then=job" className="text-sm text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal">New customer</Link>
      </p>
      </>)}
      {!forStock && <fieldset className="flex flex-wrap gap-4 text-sm">
        <legend className="mb-1 font-medium">What is being made</legend>
        {(
          [
            ["part", "Existing part"],
            ["freeform", "Quick job (no part record)"],
            ["new", "New part"],
          ] as const
        ).map(([v, label]) => (
          <label key={v} className="flex items-center gap-2">
            <input type="radio" name="mode" value={v} checked={mode === v} onChange={() => setMode(v)} />
            {label}
          </label>
        ))}
      </fieldset>}

      {mode === "part" && (
        <div className="space-y-1">
          <SelectField
            label="Part"
            name="partId"
            value={partId}
            onChange={(e) => setPartId(e.target.value)}
            disabled={!customerId && !forStock}
            error={err("partId")}
            options={[
              { value: "", label: forStock || customerId ? (choices.length ? "Choose a part…" : "No parts for this customer yet") : "Choose a customer first" },
              ...choices.map((p) => ({ value: p.id, label: !p.made ? `${p.label} (usually bought)` : p.customerId ? p.label : `${p.label} (shop part)` })),
            ]}
          />
          {chosen && (
            <p className="text-sm text-steel">
              {chosen.hasRouting ? "The part’s routing will be copied in as the job’s steps." : "This part has no routing yet; add steps on the job."}
            </p>
          )}
          {chosen?.isAssembly && <AssemblyChoice key={chosen.id} name="assemblyMode" />}
        </div>
      )}
      {mode === "freeform" && (
        <div className="grid gap-4 sm:grid-cols-[1fr_2fr]">
          <Field label="Customer part number" name="freeformNumber" placeholder="optional" error={err("freeformNumber")} />
          <Field label="What is being made" name="freeformDescription" error={err("freeformDescription") ?? err("partId")} />
        </div>
      )}
      {mode === "new" && (
        <p className="text-sm">
          {customerId ? (
            <>
              Set up the part with its routing and bill of materials, then start the job from the part page.{" "}
              <Link href={`/parts/new?customer=${customerId}&job=${customerId}`} className={link}>Create a new part</Link>
            </>
          ) : (
            "Choose the customer first."
          )}
        </p>
      )}

      {mode !== "new" && forStock && (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Quantity to make for stock" name="quantity" inputMode="numeric" required error={err("quantity")} />
            <Field label="Due date" name="dueDate" type="date" required error={err("dueDate")} />
          </div>
          <p className="text-sm text-steel">When the last step is finished, the good pieces go into stock.</p>
        </>
      )}
      {mode !== "new" && !forStock && (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Quantity" name="quantity" inputMode="numeric" required value={quantity} onChange={(e) => setQuantity(e.target.value)} error={err("quantity")} />
            <Field label="Unit price ($)" name="unitPrice" inputMode="decimal" required error={err("unitPrice")} />
            <Field label="Due date" name="dueDate" type="date" required error={err("dueDate")} />
          </div>
          {mode === "part" && (
            <div className="space-y-1" data-testid="extra-for-stock">
              <div className="flex flex-wrap items-end gap-2">
                <div className="w-48">
                  <Field label="Extra for stock" name="stockQuantity" inputMode="numeric" placeholder="optional" value={stock}
                    onChange={(e) => setStock(e.target.value)} error={err("stockQuantity")} />
                </div>
                <button type="button" onClick={suggest} disabled={!partId}
                  className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm hover:bg-slate-100 disabled:opacity-50">
                  Suggest
                </button>
              </div>
              {hint && <p className="text-sm text-steel" data-testid="stock-hint">{hint}</p>}
              <p className="text-sm text-steel">
                The job makes the order quantity plus this. When it&apos;s finished, the order is filled first and the rest goes into stock.
              </p>
            </div>
          )}
          <Field label="Customer PO" name="customerPo" error={err("customerPo")} />
        </>
      )}
      {mode !== "new" && (
        <>
          <TextAreaField label="Notes" name="notes" error={err("notes")} />
          <div className="w-48"><SubmitButton pending={pending}>Create job</SubmitButton></div>
        </>
      )}
    </form>
  );
}
