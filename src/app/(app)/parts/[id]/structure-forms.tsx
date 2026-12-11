"use client";

import { useActionState, useState } from "react";
import { ActionButton } from "@/components/action-button";
import { Field, FormError, FormSuccess, SelectField, SubmitButton } from "@/components/form";
import {
  addBomLineAction, addPartOperationAction, movePartOperationAction, removeBomLineAction,
  removePartOperationAction, switchBomLineAction, updateBomLineAction,
} from "../structure-actions";

export function StepButtons({ partId, opId, first, last }: { partId: string; opId: string; first: boolean; last: boolean }) {
  return (
    <span className="inline-flex gap-1">
      {!first && <ActionButton action={movePartOperationAction.bind(null, partId, opId, "up")}>↑<span className="sr-only"> Move up</span></ActionButton>}
      {!last && <ActionButton action={movePartOperationAction.bind(null, partId, opId, "down")}>↓<span className="sr-only"> Move down</span></ActionButton>}
      <ActionButton action={removePartOperationAction.bind(null, partId, opId)} tone="danger">Remove</ActionButton>
    </span>
  );
}

export function AddRoutingStepForm({ partId, workCenters }: { partId: string; workCenters: { value: string; label: string }[] }) {
  const [state, action, pending] = useActionState(addPartOperationAction.bind(null, partId), undefined);
  const [kind, setKind] = useState<"WORK_CENTER" | "OUTSIDE">("WORK_CENTER");
  // Each new step starts as an in-house work center again, even after adding an outside service.
  const [seen, setSeen] = useState(state);
  if (state !== seen) {
    setSeen(state);
    if (state?.ok) setKind("WORK_CENTER");
  }
  const err = (k: string) => state?.fields?.[k];
  return (
    <form action={action} key={state?.ok ?? JSON.stringify(state)} className="space-y-3 rounded-lg border border-dashed border-slate-300 p-4">
      <fieldset className="flex gap-4 text-sm">
        <legend className="mb-1 font-medium">Add a routing step</legend>
        <label className="flex items-center gap-2">
          <input type="radio" name="kind" value="WORK_CENTER" checked={kind === "WORK_CENTER"} onChange={() => setKind("WORK_CENTER")} />
          In-house work center
        </label>
        <label className="flex items-center gap-2">
          <input type="radio" name="kind" value="OUTSIDE" checked={kind === "OUTSIDE"} onChange={() => setKind("OUTSIDE")} />
          Outside service
        </label>
      </fieldset>
      {state?.error && !state.fields && <FormError message={state.error} />}
      {kind === "WORK_CENTER" ? (
        <div className="grid items-end gap-3 sm:grid-cols-[2fr_2fr_1fr_1fr]">
          <SelectField label="Work center" name="workCenterId" defaultValue="" error={err("workCenterId")}
            options={[{ value: "", label: "Choose…" }, ...workCenters]} />
          <Field label="Step description" name="description" error={err("description")} />
          <Field label="Setup hours" name="setupHours" inputMode="decimal" placeholder="0" error={err("setupHours")} />
          <Field label="Run min/pc" name="runMinutesPerPiece" inputMode="decimal" placeholder="0" error={err("runMinutesPerPiece")} />
        </div>
      ) : (
        <div className="grid items-end gap-3 sm:grid-cols-[2fr_2fr_1fr_1fr]">
          <Field label="Service" name="description" placeholder="e.g. Anodize" error={err("description")} />
          <Field label="Vendor" name="vendor" error={err("vendor")} />
          <Field label="Cost/pc ($)" name="costPerPiece" inputMode="decimal" placeholder="0" error={err("costPerPiece")} />
          <Field label="Lot charge ($)" name="lotCharge" inputMode="decimal" placeholder="0" error={err("lotCharge")} />
          <input type="hidden" name="setupHours" value="" />
          <input type="hidden" name="runMinutesPerPiece" value="" />
        </div>
      )}
      <div className="w-36"><SubmitButton pending={pending}>Add step</SubmitButton></div>
    </form>
  );
}

export type ComponentOption = { id: string; label: string; unit: string };

export type StepOption = { value: string; label: string };

const stepOptions = (steps: StepOption[]) => [{ value: "", label: "First step" }, ...steps];

export function AddComponentForm({ partId, components, steps }: { partId: string; components: ComponentOption[]; steps: StepOption[] }) {
  const [state, action, pending] = useActionState(addBomLineAction.bind(null, partId), undefined);
  const [componentId, setComponentId] = useState("");
  const unit = components.find((c) => c.id === componentId)?.unit;
  const err = (k: string) => state?.fields?.[k];
  return (
    <form
      action={action}
      key={state?.ok ?? JSON.stringify(state)}
      className="space-y-3 rounded-lg border border-dashed border-slate-300 p-4"
    >
      <p className="text-sm font-medium">Add a component</p>
      {state?.error && !state.fields && <FormError message={state.error} />}
      <div className="grid items-end gap-3 sm:grid-cols-[3fr_1fr_2fr]">
        <SelectField
          label="Component"
          name="componentPartId"
          value={componentId}
          onChange={(e) => setComponentId(e.target.value)}
          error={err("componentPartId")}
          options={[{ value: "", label: "Choose a part…" }, ...components.map((c) => ({ value: c.id, label: c.label }))]}
        />
        <Field
          label={unit ? `Qty per (${unit})` : "Qty per"}
          name="quantityPer"
          inputMode="decimal"
          error={err("quantityPer")}
        />
        <Field label="Note" name="notes" placeholder="e.g. cut length 6.0 in" error={err("notes")} />
      </div>
      {steps.length > 0 && (
        <div className="max-w-xs">
          <SelectField label="Used at step" name="operationId" defaultValue="" error={err("operationId")} options={stepOptions(steps)} />
        </div>
      )}
      <div className="w-44"><SubmitButton pending={pending}>Add component</SubmitButton></div>
    </form>
  );
}

export function ComponentQuantityForm({
  partId, lineId, quantityPer, notes, unit, operationId, steps,
}: { partId: string; lineId: string; quantityPer: string; notes: string; unit: string; operationId: string | null; steps: StepOption[] }) {
  const [state, action, pending] = useActionState(updateBomLineAction.bind(null, partId, lineId), undefined);
  return (
    <form action={action} className="flex flex-wrap items-start gap-2">
      <label className="sr-only" htmlFor={`q-${lineId}`}>Quantity per</label>
      <input
        id={`q-${lineId}`}
        name="quantityPer"
        defaultValue={quantityPer}
        inputMode="decimal"
        aria-invalid={state?.fields?.quantityPer ? true : undefined}
        className="w-24 rounded-md border border-slate-300 bg-white px-2 py-1 text-right tabular-nums"
      />
      <span className="py-1 text-sm text-steel">{unit}</span>
      <label className="sr-only" htmlFor={`n-${lineId}`}>Note</label>
      <input id={`n-${lineId}`} name="notes" defaultValue={notes} placeholder="Note" className="w-40 rounded-md border border-slate-300 bg-white px-2 py-1" />
      {steps.length > 0 && (
        <>
          <label className="sr-only" htmlFor={`s-${lineId}`}>Used at step</label>
          <select id={`s-${lineId}`} name="operationId" defaultValue={operationId ?? ""} className="rounded-md border border-slate-300 bg-white px-2 py-1">
            {stepOptions(steps).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </>
      )}
      <button disabled={pending} className="rounded-md border border-slate-300 bg-white px-2 py-1 text-sm hover:bg-slate-100 disabled:opacity-60">Save</button>
      {state?.fields?.quantityPer && <p role="alert" className="w-full text-sm text-red-700">{state.fields.quantityPer}</p>}
      {state?.error && !state.fields && <p role="alert" className="w-full text-sm text-red-700">{state.error}</p>}
      <FormSuccess message={state?.ok} />
    </form>
  );
}

export function RemoveComponentButton({ partId, lineId }: { partId: string; lineId: string }) {
  return <ActionButton action={removeBomLineAction.bind(null, partId, lineId)} tone="danger">Remove</ActionButton>;
}

export function SwitchRevisionButton({ partId, lineId, label }: { partId: string; lineId: string; label: string }) {
  return <ActionButton action={switchBomLineAction.bind(null, partId, lineId)}>{label}</ActionButton>;
}
