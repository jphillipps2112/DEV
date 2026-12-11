"use client";

import { useActionState, useState } from "react";
import { ActionButton } from "@/components/action-button";
import { Field, FormError, SelectField, SubmitButton } from "@/components/form";
import { addJobMaterialAction, buyForJobAction, issueMaterialAction, removeJobMaterialAction, returnMaterialAction } from "../actions";

export type MaterialPartOption = { id: string; label: string; unit: string };

export function RemoveMaterialButton({ jobId, materialId }: { jobId: string; materialId: string }) {
  return (
    <ActionButton action={removeJobMaterialAction.bind(null, jobId, materialId)} tone="danger">Remove</ActionButton>
  );
}

/** Add a material to the job: one of the shop's parts, or anything typed in. */
export function AddMaterialForm({
  jobId, parts, steps,
}: { jobId: string; parts: MaterialPartOption[]; steps: { value: string; label: string }[] }) {
  const [state, action, pending] = useActionState(addJobMaterialAction.bind(null, jobId), undefined);
  const [source, setSource] = useState<"PART" | "TYPED">(parts.length ? "PART" : "TYPED");
  const [partId, setPartId] = useState("");
  const unit = parts.find((p) => p.id === partId)?.unit;
  const err = (k: string) => state?.fields?.[k];
  return (
    <form action={action} key={state?.ok ?? JSON.stringify(state)} className="space-y-3 rounded-lg border border-dashed border-slate-300 p-4">
      <fieldset className="flex gap-4 text-sm">
        <legend className="mb-1 font-medium">Add material</legend>
        <label className="flex items-center gap-2">
          <input type="radio" name="source" value="PART" checked={source === "PART"} onChange={() => setSource("PART")} />
          A part
        </label>
        <label className="flex items-center gap-2">
          <input type="radio" name="source" value="TYPED" checked={source === "TYPED"} onChange={() => setSource("TYPED")} />
          Type it in
        </label>
      </fieldset>
      {state?.error && !state.fields && <FormError message={state.error} />}
      {source === "PART" ? (
        <div className="grid items-end gap-3 sm:grid-cols-[3fr_1fr_1fr]">
          <SelectField
            label="Part"
            name="partId"
            value={partId}
            onChange={(e) => setPartId(e.target.value)}
            error={err("partId")}
            options={[{ value: "", label: "Choose…" }, ...parts.map((p) => ({ value: p.id, label: p.label }))]}
          />
          <Field label={`Qty per piece${unit ? ` (${unit})` : ""}`} name="quantityPer" inputMode="decimal" error={err("quantityPer")} />
          <Field label="Unit cost ($, optional)" name="unitCost" inputMode="decimal" placeholder="part's cost" error={err("unitCost")} />
        </div>
      ) : (
        <div className="grid items-end gap-3 sm:grid-cols-[3fr_1fr_1fr_1fr]">
          <Field label="Material" name="description" placeholder="e.g. 1/4 in 6061 plate" error={err("description") ?? err("partId")} />
          <Field label="Qty per piece" name="quantityPer" inputMode="decimal" error={err("quantityPer")} />
          <Field label="Unit" name="unit" placeholder="ea" error={err("unit")} />
          <Field label="Unit cost ($)" name="unitCost" inputMode="decimal" error={err("unitCost")} />
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        {steps.length > 0 && (
          <SelectField label="Used at step" name="operationId" defaultValue="" error={err("operationId")}
            options={[{ value: "", label: "First step" }, ...steps]} />
        )}
        <SelectField
          label="Issue"
          name="issueMethod"
          defaultValue=""
          error={err("issueMethod")}
          options={[
            { value: "", label: source === "PART" ? "As set on the part" : "By hand" },
            { value: "MANUAL", label: "By hand" },
            { value: "BACKFLUSH", label: "Backflush when its step is done" },
          ]}
        />
      </div>
      <div className="w-40"><SubmitButton pending={pending}>Add material</SubmitButton></div>
    </form>
  );
}

/** Issue from stock to this job line, or return unused material. */
export function IssueMaterialForm({
  jobId, materialId, unit, suggested, lots, canReturn,
}: { jobId: string; materialId: string; unit: string; suggested: string; lots: { id: string; label: string }[]; canReturn: boolean }) {
  const [mode, setMode] = useState<"issue" | "return">("issue");
  const [state, action, pending] = useActionState(
    (mode === "issue" ? issueMaterialAction : returnMaterialAction).bind(null, jobId, materialId),
    undefined,
  );
  return (
    <form action={action} key={state?.ok ?? JSON.stringify(state)} className="flex flex-wrap items-end gap-2" data-testid="issue-form">
      {canReturn && (
        <select aria-label="Issue or return" value={mode} onChange={(e) => setMode(e.target.value as "issue" | "return")} className="rounded-md border border-slate-300 bg-white px-2 py-1 text-sm">
          <option value="issue">Issue</option>
          <option value="return">Return</option>
        </select>
      )}
      <label className="sr-only" htmlFor={`iq-${materialId}`}>Quantity ({unit})</label>
      <input key={mode} id={`iq-${materialId}`} name="quantity" defaultValue={mode === "issue" ? suggested : ""} inputMode="decimal" placeholder={unit}
        className="w-20 rounded-md border border-slate-300 bg-white px-2 py-1 text-right tabular-nums" />
      {mode === "issue" && lots.length > 0 && (
        <select name="lotId" aria-label="From lot" defaultValue="" className="max-w-40 rounded-md border border-slate-300 bg-white px-2 py-1 text-sm">
          <option value="">Oldest lot first</option>
          {lots.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
        </select>
      )}
      <button disabled={pending} className="rounded-md border border-slate-300 bg-white px-2 py-1 text-sm hover:bg-slate-100 disabled:opacity-60">
        {mode === "issue" ? "Issue" : "Return"}
      </button>
      {(state?.error || state?.fields) && <p role="alert" className="w-full text-sm text-red-700">{state.fields?.quantity ?? state.error}</p>}
    </form>
  );
}

/** "Buy for this job": asks Purchasing to buy material (blank quantity = what's still needed). */
export function BuyForJobForm({ jobId, materialId, unit }: { jobId: string; materialId: string; unit: string }) {
  const [state, action, pending] = useActionState(buyForJobAction.bind(null, jobId, materialId), undefined);
  return (
    <details className="text-sm">
      <summary className="cursor-pointer text-steel">Buy for this job</summary>
      <form action={action} key={state?.ok ?? JSON.stringify(state)} className="mt-1 flex flex-wrap items-end gap-2" data-testid="buy-for-job">
        <label className="sr-only" htmlFor={`bq-${materialId}`}>Quantity to buy ({unit})</label>
        <input id={`bq-${materialId}`} name="quantity" inputMode="decimal" placeholder="what's left"
          className="w-24 rounded-md border border-slate-300 bg-white px-2 py-1 text-right tabular-nums" />
        <span className="text-slate-600">{unit}</span>
        <button disabled={pending} className="rounded-md border border-slate-300 bg-white px-2 py-1 hover:bg-slate-100 disabled:opacity-60">Add to job requirements</button>
        {(state?.error || state?.fields) && <p role="alert" className="w-full text-red-700">{state.fields?.quantity ?? state.error}</p>}
      </form>
    </details>
  );
}
