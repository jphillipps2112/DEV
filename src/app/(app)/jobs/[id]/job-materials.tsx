"use client";

import { useActionState, useState } from "react";
import { ActionButton } from "@/components/action-button";
import { AddInput, AddRow, AddSelect } from "@/components/line-grid";
import { addJobMaterialAction, buyForJobAction, issueMaterialAction, removeJobMaterialAction, returnMaterialAction } from "../actions";

export type MaterialPartOption = { id: string; label: string; unit: string };

export function RemoveMaterialButton({ jobId, materialId }: { jobId: string; materialId: string }) {
  return (
    <ActionButton action={removeJobMaterialAction.bind(null, jobId, materialId)} tone="danger">Remove</ActionButton>
  );
}

/** Last row of the materials grid: one of the shop's parts, or anything typed in. */
export function JobAddMaterialRow({
  jobId, parts, steps, showCost,
}: { jobId: string; parts: MaterialPartOption[]; steps: { value: string; label: string }[]; showCost: boolean }) {
  return (
    <AddRow
      action={addJobMaterialAction.bind(null, jobId)}
      button="Add material"
      testId="add-material"
      cells={(formId) => <AddMaterialCells formId={formId} parts={parts} steps={steps} showCost={showCost} />}
    />
  );
}

const TYPED = "__typed";

function AddMaterialCells({
  formId, parts, steps, showCost,
}: { formId: string; parts: MaterialPartOption[]; steps: { value: string; label: string }[]; showCost: boolean }) {
  const [pick, setPick] = useState(parts.length ? "" : TYPED);
  const typed = pick === TYPED;
  const unit = parts.find((p) => p.id === pick)?.unit;
  return (
    <>
      <td className="px-2 py-1.5">
        <div className="space-y-1">
          <AddSelect label="Part" value={pick} onChange={(e) => setPick(e.target.value)}
            options={[{ value: "", label: "Choose a part…" }, ...parts.map((p) => ({ value: p.id, label: p.label })), { value: TYPED, label: "Something else (type it in)" }]} />
          <input type="hidden" form={formId} name="partId" value={typed ? "" : pick} />
          {typed && <AddInput label="Material" name="description" placeholder="e.g. 1/4 in 6061 plate" />}
        </div>
      </td>
      <td className="px-2 py-1.5">
        <div className="space-y-1">
          {steps.length > 0 && (
            <AddSelect label="Used at step" name="operationId" defaultValue="" options={[{ value: "", label: "First step" }, ...steps]} />
          )}
          <AddSelect label="Issue" name="issueMethod" defaultValue=""
            options={[
              { value: "", label: typed ? "By hand" : "As set on the part" },
              { value: "MANUAL", label: "By hand" },
              { value: "BACKFLUSH", label: "Backflush when its step is done" },
            ]} />
        </div>
      </td>
      <td className="px-2 py-1.5">
        <div className="flex items-center justify-end gap-1">
          <AddInput label={`Qty per piece${unit ? ` (${unit})` : ""}`} name="quantityPer" inputMode="decimal" placeholder="0" className="w-20 text-right" />
          {typed ? <AddInput label="Unit" name="unit" placeholder="ea" className="w-16" /> : unit && <span className="text-slate-600">{unit}</span>}
        </div>
      </td>
      <td />
      <td />
      {showCost && (
        <td className="px-2 py-1.5">
          <AddInput label={typed ? "Unit cost ($)" : "Unit cost ($, optional)"} name="unitCost" inputMode="decimal" placeholder={typed ? "0" : "part's cost"} className="w-24 text-right" />
        </td>
      )}
    </>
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
