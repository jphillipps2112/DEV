"use client";

import { useActionState, useState } from "react";
import { Field, FormError, FormSuccess, SelectField, SubmitButton } from "@/components/form";
import { adjustStockAction, receiveStockAction, setStandardCostAction, setValuationAction } from "./actions";

/** Receive stock by hand: opening balances, or material that came in without a purchase order. */
export function ReceiveStockForm({ partId, stockUnit, buyUnit, factor }: { partId: string; stockUnit: string; buyUnit: string | null; factor: string }) {
  const [state, action, pending] = useActionState(receiveStockAction.bind(null, partId), undefined);
  const [per, setPer] = useState<"stock" | "buy">(buyUnit ? "buy" : "stock");
  const unit = per === "buy" && buyUnit ? buyUnit : stockUnit;
  const err = (k: string) => state?.fields?.[k];
  return (
    <form action={action} key={state?.ok ?? JSON.stringify(state)} className="space-y-3 rounded-lg border border-dashed border-slate-300 p-4">
      <p className="text-sm font-medium">Receive stock</p>
      <FormError message={state?.fields ? undefined : state?.error} />
      <FormSuccess message={state?.ok} />
      {buyUnit && (
        <fieldset className="flex gap-4 text-sm">
          <legend className="sr-only">Counted in</legend>
          <label className="flex items-center gap-2"><input type="radio" name="per" value="buy" checked={per === "buy"} onChange={() => setPer("buy")} /> In {buyUnit} ({factor} {stockUnit} each)</label>
          <label className="flex items-center gap-2"><input type="radio" name="per" value="stock" checked={per === "stock"} onChange={() => setPer("stock")} /> In {stockUnit}</label>
        </fieldset>
      )}
      {!buyUnit && <input type="hidden" name="per" value="stock" />}
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label={`Quantity (${unit})`} name="quantity" inputMode="decimal" error={err("quantity")} />
        <Field label={`Cost per ${unit} ($)`} name="unitCost" inputMode="decimal" error={err("unitCost")} />
        <Field label="Lot / heat number" name="lotNumber" error={err("lotNumber")} />
        <Field label="Cert note" name="certNote" placeholder="e.g. MTR on file" error={err("certNote")} />
        <Field label="Bin / location" name="location" placeholder="e.g. Rack 3" error={err("location")} />
        <Field label="Note" name="note" error={err("note")} />
      </div>
      <div className="w-40"><SubmitButton pending={pending}>Receive</SubmitButton></div>
    </form>
  );
}

export function AdjustStockForm({ partId, stockUnit, lots }: { partId: string; stockUnit: string; lots: { value: string; label: string }[] }) {
  const [state, action, pending] = useActionState(adjustStockAction.bind(null, partId), undefined);
  const [direction, setDirection] = useState<"remove" | "add">("remove");
  const err = (k: string) => state?.fields?.[k];
  return (
    <form action={action} key={state?.ok ?? JSON.stringify(state)} className="space-y-3 rounded-lg border border-dashed border-slate-300 p-4">
      <p className="text-sm font-medium">Adjust stock</p>
      <FormError message={state?.fields ? undefined : state?.error} />
      <FormSuccess message={state?.ok} />
      <fieldset className="flex gap-4 text-sm">
        <legend className="sr-only">Direction</legend>
        <label className="flex items-center gap-2"><input type="radio" name="direction" value="remove" checked={direction === "remove"} onChange={() => setDirection("remove")} /> Remove (scrap, count short)</label>
        <label className="flex items-center gap-2"><input type="radio" name="direction" value="add" checked={direction === "add"} onChange={() => setDirection("add")} /> Add (found, count over)</label>
      </fieldset>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label={`Quantity (${stockUnit})`} name="quantity" inputMode="decimal" error={err("quantity")} />
        {direction === "remove" ? (
          <SelectField label="From lot" name="lotId" defaultValue="" error={err("lotId")} options={[{ value: "", label: "Oldest first" }, ...lots]} />
        ) : (
          <>
            <Field label={`Cost per ${stockUnit} ($)`} name="unitCost" inputMode="decimal" placeholder="current cost" error={err("unitCost")} />
            <Field label="Lot / heat number" name="lotNumber" error={err("lotNumber")} />
          </>
        )}
        <Field label="Reason" name="reason" error={err("reason")} />
      </div>
      <div className="w-40"><SubmitButton pending={pending}>Adjust</SubmitButton></div>
    </form>
  );
}

export function StandardCostForm({ partId, stockUnit, value }: { partId: string; stockUnit: string; value: string | null }) {
  const [state, action, pending] = useActionState(setStandardCostAction.bind(null, partId), undefined);
  return (
    <form action={action} className="flex flex-wrap items-end gap-3">
      <div className="w-48"><Field label={`Standard cost per ${stockUnit} ($)`} name="standardCost" inputMode="decimal" defaultValue={value ?? ""} error={state?.fields?.standardCost} /></div>
      <div className="w-28"><SubmitButton pending={pending}>Save</SubmitButton></div>
      <FormError message={state?.fields ? undefined : state?.error} />
      <FormSuccess message={state?.ok} />
    </form>
  );
}

export function ValuationForm({ method, options, locked }: { method: string; options: { value: string; label: string }[]; locked: boolean }) {
  const [state, action, pending] = useActionState(setValuationAction, undefined);
  return (
    <form action={action} className="space-y-3">
      <FormError message={state?.error} />
      <FormSuccess message={state?.ok} />
      <div className="max-w-sm">
        <SelectField label="Value stock at" name="method" defaultValue={method} options={options} disabled={locked} />
      </div>
      {locked ? (
        <p className="text-sm text-steel">Fixed now that stock has been received or used.</p>
      ) : (
        <>
          <p className="text-sm text-steel">Choose before receiving stock: it can’t be changed once stock has moved.</p>
          <div className="w-40"><SubmitButton pending={pending}>Save</SubmitButton></div>
        </>
      )}
    </form>
  );
}
