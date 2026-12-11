"use client";

import { useActionState, useState } from "react";
import { ActionButton } from "@/components/action-button";
import { AddInput, AddRow, AddSelect } from "@/components/line-grid";
import { addJobOperationAction, cancelJobAction, moveJobOperationAction, removeJobOperationAction, reopenJobAction } from "../actions";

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

/** Last row of the routing grid: an in-house step (default) or an outside service. */
export function JobAddStepRow({ jobId, workCenters, showCosts }: { jobId: string; workCenters: { value: string; label: string }[]; showCosts: boolean }) {
  return (
    <AddRow
      action={addJobOperationAction.bind(null, jobId)}
      button="Add step"
      testId="add-step"
      cells={(formId) => <AddStepCells formId={formId} workCenters={workCenters} showCosts={showCosts} />}
    />
  );
}

// Its own component so the choice goes back to "In-house work center" after each step is added.
function AddStepCells({ formId, workCenters, showCosts }: { formId: string; workCenters: { value: string; label: string }[]; showCosts: boolean }) {
  const [kind, setKind] = useState<"WORK_CENTER" | "OUTSIDE">("WORK_CENTER");
  const radio = (value: "WORK_CENTER" | "OUTSIDE", text: string) => (
    <label className="flex items-center gap-1 whitespace-nowrap text-xs">
      <input type="radio" form={formId} name="kind" value={value} checked={kind === value} onChange={() => setKind(value)} />
      {text}
    </label>
  );
  const inHouse = kind === "WORK_CENTER";
  return (
    <>
      <td className="px-2 py-1.5">
        <div className="space-y-0.5">{radio("WORK_CENTER", "In-house work center")}{radio("OUTSIDE", "Outside service")}</div>
      </td>
      <td className="px-2 py-1.5">
        {inHouse ? (
          <AddSelect label="Work center" name="workCenterId" defaultValue="" options={[{ value: "", label: "Choose…" }, ...workCenters]} />
        ) : (
          <AddInput label="Vendor" name="vendor" placeholder="Vendor" />
        )}
      </td>
      <td className="px-2 py-1.5">
        {inHouse ? <AddInput label="Step description" name="description" placeholder="Description" />
          : <AddInput label="Service" name="description" placeholder="e.g. Heat treat" />}
      </td>
      {inHouse ? (
        <>
          <td className="px-2 py-1.5"><AddInput label="Setup hours" name="setupHours" inputMode="decimal" placeholder="0" className="w-20 text-right" /></td>
          <td className="px-2 py-1.5"><AddInput label="Run min/pc" name="runMinutesPerPiece" inputMode="decimal" placeholder="0" className="w-20 text-right" /></td>
          {showCosts && <><td /><td /></>}
        </>
      ) : (
        <>
          <td className="px-2 py-1.5 text-right text-slate-400">—<input type="hidden" form={formId} name="setupHours" value="" /></td>
          <td className="px-2 py-1.5 text-right text-slate-400">—<input type="hidden" form={formId} name="runMinutesPerPiece" value="" /></td>
          {showCosts && (
            <>
              <td className="px-2 py-1.5"><AddInput label="Cost/pc ($)" name="outsideCostPerPiece" inputMode="decimal" placeholder="0" className="w-24 text-right" /></td>
              <td className="px-2 py-1.5"><AddInput label="Lot charge ($)" name="outsideLotCharge" inputMode="decimal" placeholder="0" className="w-24 text-right" /></td>
            </>
          )}
        </>
      )}
      <td />
    </>
  );
}
