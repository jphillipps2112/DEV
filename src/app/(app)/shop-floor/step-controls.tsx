"use client";

import { useActionState, useId } from "react";
import type { JobOperationStatus } from "@/generated/prisma/client";
import { completeOutsideStepAction, recordQuantityAction, startStepAction } from "./actions";

type Step = {
  id: string;
  status: JobOperationStatus;
  quantityDone: number;
  suggestedQuantity: number;
  isFirst?: boolean;
};

const big = "rounded-md px-4 py-2.5 text-base font-medium disabled:opacity-60";

/**
 * Sent out / count back / complete for an outside-service step. Large buttons for gloved hands on a
 * tablet. In-house steps are worked with time entries instead (time-controls.tsx).
 */
export function StepControls({ jobId, step }: { jobId: string; step: Step }) {
  const [startState, start, starting] = useActionState(startStepAction.bind(null, jobId, step.id), undefined);
  const [countState, count, counting] = useActionState(recordQuantityAction.bind(null, jobId, step.id), undefined);
  const [doneState, done, finishing] = useActionState(completeOutsideStepAction.bind(null, jobId, step.id), undefined);
  const qtyId = useId();
  const busy = starting || counting || finishing;
  const error = startState?.error ?? countState?.error ?? doneState?.error;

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
        {step.isFirst && (
          <label className="flex w-full items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" name="confirmOver" className="h-4 w-4" /> Yes, more than the job quantity
          </label>
        )}
      </form>
      {countState?.ok && !error && <p role="status" className="text-sm text-green-800">{countState.ok}</p>}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    </div>
  );
}
