"use client";

import { useActionState, useState } from "react";
import { ActionButton } from "@/components/action-button";
import { Field, FormError, FormSuccess, SelectField, SubmitButton, TextAreaField } from "@/components/form";
import { addJobOperationAction, cancelJobAction, moveJobOperationAction, removeJobOperationAction, reopenJobAction, updateJobDetailsAction } from "../actions";

export function JobStatusButtons({ jobId, canCancel, canReopen }: { jobId: string; canCancel: boolean; canReopen: boolean }) {
  return (
    <div className="flex gap-2">
      {canCancel && (
        <ActionButton action={cancelJobAction.bind(null, jobId)} confirmText="Cancel this job?">Cancel job</ActionButton>
      )}
      {canReopen && <ActionButton action={reopenJobAction.bind(null, jobId)}>Reopen job</ActionButton>}
    </div>
  );
}

export function JobDetailsForm({
  jobId, values, stock,
}: {
  jobId: string;
  values: { dueDate: string; customerPo: string; notes: string };
  /** Part jobs that can still change their stock quantity; stockOnly = no customer order. */
  stock?: { quantity: number; stockOnly: boolean } | null;
}) {
  const [state, action, pending] = useActionState(updateJobDetailsAction.bind(null, jobId), undefined);
  return (
    <form action={action} className="space-y-3">
      <FormError message={state?.fields ? undefined : state?.error} />
      <FormSuccess message={state?.ok} />
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Due date" name="dueDate" type="date" required defaultValue={values.dueDate} error={state?.fields?.dueDate} />
        {!stock?.stockOnly && <Field label="Customer PO" name="customerPo" defaultValue={values.customerPo} error={state?.fields?.customerPo} />}
        {stock && (
          <Field label={stock.stockOnly ? "Quantity to make for stock" : "Extra for stock"} name="stockQuantity" inputMode="numeric"
            defaultValue={stock.quantity || ""} placeholder="none" error={state?.fields?.stockQuantity} />
        )}
      </div>
      <TextAreaField label="Notes (printed on the traveler)" name="notes" defaultValue={values.notes} error={state?.fields?.notes} />
      <div className="w-40"><SubmitButton pending={pending}>Save</SubmitButton></div>
    </form>
  );
}

/** Move a step to an alternate machine (same group only; the server checks it too). */
export function MoveStepForm({ jobId, opId, alternates }: { jobId: string; opId: string; alternates: { value: string; label: string }[] }) {
  const [state, action, pending] = useActionState(moveJobOperationAction.bind(null, jobId, opId), undefined);
  return (
    <form action={action} className="flex flex-wrap items-center justify-end gap-1" data-testid="move-step">
      <select name="workCenterId" aria-label="Move to alternate" defaultValue="" className="rounded-md border border-slate-300 bg-white px-2 py-1 text-sm">
        <option value="" disabled>Move to…</option>
        {alternates.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}
      </select>
      <button disabled={pending} className="rounded-md border border-slate-300 bg-white px-2 py-1 text-sm hover:bg-slate-100">Move</button>
      {state?.error && <p role="alert" className="w-full text-right text-sm text-red-700">{state.error}</p>}
    </form>
  );
}

export function RemoveStepButton({ jobId, opId }: { jobId: string; opId: string }) {
  return (
    <ActionButton action={removeJobOperationAction.bind(null, jobId, opId)} tone="danger">Remove</ActionButton>
  );
}

export function AddStepForm({ jobId, workCenters }: { jobId: string; workCenters: { value: string; label: string }[] }) {
  const [state, action, pending] = useActionState(addJobOperationAction.bind(null, jobId), undefined);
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
        <legend className="mb-1 font-medium">Add a step</legend>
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
        <div className="grid items-end gap-3 sm:grid-cols-2">
          <Field label="Service" name="description" placeholder="e.g. Heat treat" error={err("description")} />
          <Field label="Vendor" name="vendor" error={err("vendor")} />
          <Field label="Cost/pc ($)" name="outsideCostPerPiece" inputMode="decimal" placeholder="0" error={err("outsideCostPerPiece")} />
          <Field label="Lot charge ($)" name="outsideLotCharge" inputMode="decimal" placeholder="0" error={err("outsideLotCharge")} />
          <input type="hidden" name="setupHours" value="" />
          <input type="hidden" name="runMinutesPerPiece" value="" />
        </div>
      )}
      <div className="w-36"><SubmitButton pending={pending}>Add step</SubmitButton></div>
    </form>
  );
}
