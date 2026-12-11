"use client";

import { useActionState } from "react";
import { ActionButton } from "@/components/action-button";
import { AddRow } from "@/components/line-grid";
import { StepAddCells } from "@/components/step-add-cells";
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
      cells={(formId) => (
        <>
          <StepAddCells formId={formId} workCenters={workCenters} costNames={showCosts ? { perPiece: "outsideCostPerPiece", lot: "outsideLotCharge" } : null} />
          <td />{/* Progress */}
        </>
      )}
    />
  );
}

