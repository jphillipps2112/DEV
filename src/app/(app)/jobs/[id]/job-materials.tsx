"use client";

import { startTransition, useActionState, useCallback, useEffect, useState } from "react";
import { ActionButton } from "@/components/action-button";
import { Field, FormError, SelectField, SubmitButton } from "@/components/form";
import { bigButton, PartSearchButton } from "@/components/part-search";
import { addJobMaterialAction, addJobMaterialPartAction, buyForJobAction, reserveStockAction, issueMaterialAction, removeJobMaterialAction, returnMaterialAction } from "../actions";

export function RemoveMaterialButton({ jobId, materialId }: { jobId: string; materialId: string }) {
  return (
    <ActionButton action={removeJobMaterialAction.bind(null, jobId, materialId)} tone="danger">Remove</ActionButton>
  );
}

/**
 * Under the materials grid (owner 2026-12-12: "clearer on how … to add additional materials"): PART SEARCH (a part
 * from the part master) and QUICK MATERIAL (typed in: not a part record, not stocked). Open until the job ships.
 */
export function JobAddButtons({
  jobId, steps, showCost, productClasses,
}: {
  jobId: string;
  steps: { value: string; label: string }[];
  showCost: boolean;
  productClasses: { id: string; name: string }[];
}) {
  const [quick, setQuick] = useState(false);
  const closeQuick = useCallback(() => setQuick(false), []);
  return (
    <div className="space-y-3" data-testid="material-add">
      <div className="flex flex-wrap items-center gap-3">
        <PartSearchButton
          big
          purpose="ANY"
          productClasses={productClasses}
          intro="Any part, active revisions only (bar stock, hardware, made parts). Type the quantity per piece first; each Add makes a material line at the part's cost and reserves it from stock, or asks Purchasing for it."
          quantityLabel="Qty per piece"
          addedTo="the job's materials"
          emptyHint="Try fewer words or another filter, or use Quick material."
          onAdd={addJobMaterialPartAction.bind(null, jobId)}
        />
        <button type="button" className={bigButton} onClick={() => setQuick((v) => !v)} aria-expanded={quick}>
          <span aria-hidden="true">＋</span> Quick material
        </button>
        <p className="text-sm text-steel">Add materials any time until the job ships.</p>
      </div>
      {quick && <QuickMaterialForm jobId={jobId} steps={steps} showCost={showCost} onClose={closeQuick} />}
    </div>
  );
}

function QuickMaterialForm({
  jobId, steps, showCost, onClose,
}: { jobId: string; steps: { value: string; label: string }[]; showCost: boolean; onClose: () => void }) {
  const [state, action, pending] = useActionState(addJobMaterialAction.bind(null, jobId), undefined);
  useEffect(() => {
    if (state?.ok) onClose();
  }, [state, onClose]);
  const err = (k: string) => state?.fields?.[k];
  return (
    // Submitted by hand (not as a form action) so a failed add keeps everything typed.
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        startTransition(() => action(fd));
      }}
      className="space-y-3 rounded-lg border border-safety/60 bg-white p-4 shadow-sm" data-testid="quick-material">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="font-semibold">Quick material</h3>
        <p className="text-xs text-steel">Typed in, not a part record and not stocked (e.g. Loctite, a special fastener). Purchasing is asked to buy it.</p>
      </div>
      <FormError message={state?.fields ? undefined : state?.error} />
      <div className={`grid gap-3 ${showCost ? "sm:grid-cols-[2fr_8rem_6rem_8rem]" : "sm:grid-cols-[2fr_8rem_6rem]"}`}>
        <Field label="Material" name="description" placeholder="e.g. 1/4 in 6061 plate" error={err("description")} />
        <Field label="Qty per piece" name="quantityPer" inputMode="decimal" error={err("quantityPer")} />
        <Field label="Unit" name="unit" placeholder="ea" error={err("unit")} />
        {showCost && <Field label="Unit cost ($)" name="unitCost" inputMode="decimal" error={err("unitCost")} />}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {steps.length > 0 && (
          <SelectField label="Used at step" name="operationId" defaultValue="" options={[{ value: "", label: "First step" }, ...steps]} error={err("operationId")} />
        )}
        <SelectField label="Issue" name="issueMethod" defaultValue=""
          options={[{ value: "", label: "By hand" }, { value: "BACKFLUSH", label: "Backflush when its step is done" }]} error={err("issueMethod")} />
      </div>
      <div className="flex items-center gap-3">
        <div className="w-40"><SubmitButton pending={pending}>Add material</SubmitButton></div>
        <button type="button" onClick={onClose} className="rounded-md px-3 py-2 text-sm hover:bg-slate-100">Close</button>
      </div>
    </form>
  );
}

/** "Reserve stock & request the rest": holds free stock for the job and asks Purchasing for what isn't there. */
export function ReserveStockButton({ jobId, uncovered }: { jobId: string; uncovered: number }) {
  const [state, action, pending] = useActionState(reserveStockAction.bind(null, jobId), undefined);
  return (
    <form action={action} className="flex flex-wrap items-center gap-2" data-testid="reserve-stock">
      <button disabled={pending}
        className="rounded-md bg-safety px-3 py-1.5 text-sm font-medium text-charcoal hover:bg-safety-dark disabled:opacity-60">
        Reserve stock &amp; request the rest{uncovered > 0 ? ` (${uncovered})` : ""}
      </button>
      {state?.ok && <p role="status" className="text-sm text-green-800">{state.ok}</p>}
      {state?.error && <p role="alert" className="text-sm text-red-700">{state.error}</p>}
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

/**
 * Shown in a line's Status cell only while some of it isn't covered (not reserved, requested, ordered or issued):
 * one click asks Purchasing to buy exactly that much; "Different quantity" lets you type another amount.
 */
export function BuyForJobForm({ jobId, materialId, unit, left }: { jobId: string; materialId: string; unit: string; left: string }) {
  const [state, action, pending] = useActionState(buyForJobAction.bind(null, jobId, materialId), undefined);
  const [other, setOther] = useState(false);
  return (
    <form action={action} key={state?.ok ?? JSON.stringify(state)} className="mt-1 flex flex-wrap items-center gap-2 text-sm" data-testid="buy-for-job">
      {other ? (
        <>
          <label className="sr-only" htmlFor={`bq-${materialId}`}>Quantity to buy ({unit})</label>
          <input id={`bq-${materialId}`} name="quantity" inputMode="decimal" defaultValue={left} autoFocus
            className="w-24 rounded-md border border-slate-300 bg-white px-2 py-1 text-right tabular-nums" />
          <span className="text-slate-600">{unit}</span>
          <button disabled={pending} className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm hover:bg-slate-100 disabled:opacity-60">
            Ask Purchasing to buy
          </button>
          <button type="button" onClick={() => setOther(false)} className="text-xs text-steel underline">Cancel</button>
        </>
      ) : (
        <>
          <button disabled={pending} className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm hover:bg-slate-100 disabled:opacity-60">
            Ask Purchasing to buy {left} {unit}
          </button>
          <button type="button" onClick={() => setOther(true)} className="text-xs text-steel underline">Different quantity</button>
        </>
      )}
      {(state?.error || state?.fields) && <p role="alert" className="w-full text-red-700">{state.fields?.quantity ?? state.error}</p>}
    </form>
  );
}
