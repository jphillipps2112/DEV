"use client";

import { useActionState, useId } from "react";
import type { JobOperationStatus } from "@/generated/prisma/client";
import { completeStepAction, recordQuantityAction, reopenStepAction, startStepAction } from "./actions";

type Step = {
  id: string;
  status: JobOperationStatus;
  quantityDone: number;
  suggestedQuantity: number;
  completedByName?: string | null;
};

const big = "rounded-md px-4 py-2.5 text-base font-medium disabled:opacity-60";

/**
 * Start / count / complete / undo for one step. Large buttons for gloved hands on a tablet.
 * Used on the shop floor screen and on the job page.
 */
export function StepControls({ jobId, step }: { jobId: string; step: Step }) {
  const [startState, start, starting] = useActionState(startStepAction.bind(null, jobId, step.id), undefined);
  const [countState, count, counting] = useActionState(recordQuantityAction.bind(null, jobId, step.id), undefined);
  const [doneState, done, finishing] = useActionState(completeStepAction.bind(null, jobId, step.id), undefined);
  const [undoState, undo, undoing] = useActionState(reopenStepAction.bind(null, jobId, step.id), undefined);
  const qtyId = useId();
  const busy = starting || counting || finishing || undoing;
  const error = startState?.error ?? countState?.error ?? doneState?.error ?? undoState?.error;

  if (step.status === "DONE") {
    return (
      <form action={undo} className="flex flex-wrap items-center gap-3">
        <span className="text-sm text-slate-700">
          <span className="font-semibold text-green-800">Done</span> · {step.quantityDone.toLocaleString("en-US")} pcs
          {step.completedByName ? ` · ${step.completedByName}` : ""}
        </span>
        <button disabled={busy} className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm hover:bg-slate-100 disabled:opacity-60">
          Undo
        </button>
        {error && <p role="alert" className="w-full text-sm text-red-700">{error}</p>}
      </form>
    );
  }

  return (
    <div className="space-y-2">
      {step.status === "PENDING" && (
        <form action={start}>
          <button disabled={busy} className={`${big} bg-safety text-charcoal hover:bg-safety-dark`}>Start</button>
        </form>
      )}
      <form action={done} className="flex flex-wrap items-end gap-2">
        <div>
          <label htmlFor={qtyId} className="block text-sm text-slate-600">Good pieces</label>
          <input
            id={qtyId}
            name="quantity"
            inputMode="numeric"
            required
            defaultValue={step.quantityDone || step.suggestedQuantity}
            key={`${step.status}-${step.quantityDone}`}
            className="w-24 rounded-md border border-slate-300 px-3 py-2 text-base tabular-nums"
          />
        </div>
        <button formAction={count} disabled={busy} className={`${big} border border-slate-300 bg-white hover:bg-slate-100`}>
          Save count
        </button>
        <button disabled={busy} className={`${big} bg-green-700 text-white hover:bg-green-800`}>Complete</button>
      </form>
      {countState?.ok && !error && <p role="status" className="text-sm text-green-800">{countState.ok}</p>}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    </div>
  );
}
