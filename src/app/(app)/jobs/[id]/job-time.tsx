"use client";

import { useActionState, useId, useState } from "react";
import { correctEntryAction, deleteEntryAction } from "../../shop-floor/actions";
import type { FormState } from "@/components/form";

export type EntryRow = {
  id: string;
  step: number;
  employeeName: string;
  kind: "SETUP" | "PRODUCTION";
  started: string; // shown in the shop's time zone
  stopped: string | null;
  startedInput: string; // "2026-12-11T08:00" in the shop's time zone, for the correction form
  stoppedInput: string;
  hours: string | null;
  good: number;
  scrap: number;
  scrapReason: string | null;
  scrapReasonCode: string | null;
  scrapNote: string | null;
  setupComplete: boolean;
  setupPercent: number | null;
  rateClassId: string | null;
  rateClassName: string | null;
  laborCost: string | null; // Admin only
  machineCost: string | null; // Admin only
  missingRate: boolean;
  correctedByName: string | null;
};

const input = "rounded-md border border-slate-300 px-2 py-1 text-sm";

/** Admin/Office: fix a stopped entry's times, kind, pieces or pay class (owner's rule 5), or delete it. */
export function CorrectEntry({
  jobId, entry, rateClasses, reasons,
}: { jobId: string; entry: EntryRow; rateClasses: { id: string; name: string }[]; reasons: { id: string; name: string }[] }) {
  const [open, setOpen] = useState(false);
  const [state, save, saving] = useActionState(async (prev: FormState, fd: FormData) => {
    const result = await correctEntryAction(jobId, entry.id, prev, fd);
    if (result?.ok && !result.error) setOpen(false); // close once saved
    return result;
  }, undefined);
  const [delState, del, deleting] = useActionState(deleteEntryAction.bind(null, jobId, entry.id), undefined);
  const id = useId();
  if (!open)
    return (
      <span className="flex flex-col items-start gap-1">
        <button type="button" onClick={() => setOpen(true)} className="text-sm text-charcoal underline decoration-steel/50 underline-offset-2">
          Correct
        </button>
        {state?.ok && !state.error && <span role="status" className="text-xs text-green-800">{state.ok}</span>}
      </span>
    );
  return (
    <div className="space-y-2 text-left">
      <form action={save} className="grid gap-2 sm:grid-cols-2" data-testid="correct-entry">
        <label className="text-xs text-slate-600" htmlFor={`${id}-k`}>Kind
          <select id={`${id}-k`} name="kind" defaultValue={entry.kind} className={`${input} block w-full`}>
            <option value="SETUP">Setup</option>
            <option value="PRODUCTION">Production</option>
          </select>
        </label>
        <label className="text-xs text-slate-600" htmlFor={`${id}-c`}>Pay class
          <select id={`${id}-c`} name="rateClassId" defaultValue={entry.rateClassId ?? ""} className={`${input} block w-full`}>
            {!entry.rateClassId && <option value="">{entry.rateClassName ?? "Regular"}</option>}
            {rateClasses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
        <label className="text-xs text-slate-600" htmlFor={`${id}-s`}>Started
          <input id={`${id}-s`} name="startedAt" type="datetime-local" defaultValue={entry.startedInput} className={`${input} block w-full`} />
        </label>
        <label className="text-xs text-slate-600" htmlFor={`${id}-e`}>Stopped
          <input id={`${id}-e`} name="endedAt" type="datetime-local" defaultValue={entry.stoppedInput} className={`${input} block w-full`} />
        </label>
        <label className="text-xs text-slate-600" htmlFor={`${id}-g`}>Good pieces
          <input id={`${id}-g`} name="good" inputMode="numeric" defaultValue={entry.good} className={`${input} block w-full`} />
        </label>
        <label className="text-xs text-slate-600" htmlFor={`${id}-x`}>Scrap pieces
          <input id={`${id}-x`} name="scrap" inputMode="numeric" defaultValue={entry.scrap} className={`${input} block w-full`} />
        </label>
        <label className="text-xs text-slate-600" htmlFor={`${id}-r`}>Scrap reason
          <select id={`${id}-r`} name="scrapReason" defaultValue={entry.scrapReasonCode ?? ""} className={`${input} block w-full`}>
            <option value="">—</option>
            {reasons.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            {entry.scrapReasonCode && !reasons.some((r) => r.id === entry.scrapReasonCode) && (
              <option value={entry.scrapReasonCode}>{entry.scrapReason}</option>
            )}
          </select>
        </label>
        <label className="text-xs text-slate-600" htmlFor={`${id}-n`}>Scrap note
          <input id={`${id}-n`} name="scrapNote" defaultValue={entry.scrapNote ?? ""} className={`${input} block w-full`} />
        </label>
        <div className="flex items-center gap-3 sm:col-span-2">
          <button disabled={saving} className="rounded-md bg-safety px-3 py-1.5 text-sm font-medium text-charcoal hover:bg-safety-dark disabled:opacity-60">Save correction</button>
          <button type="button" onClick={() => setOpen(false)} className="text-sm text-slate-600 underline">Close</button>
          {state?.ok && !state.error && <span role="status" className="text-sm text-green-800">{state.ok}</span>}
        </div>
        {state?.error && <p role="alert" className="text-sm text-red-700 sm:col-span-2">{state.error}</p>}
      </form>
      <form action={del} onSubmit={(e) => { if (!confirm(`Delete ${entry.employeeName}'s entry?`)) e.preventDefault(); }}>
        <button disabled={deleting} className="text-sm text-red-700 hover:underline">Delete entry</button>
        {delState?.error && <p role="alert" className="text-sm text-red-700">{delState.error}</p>}
      </form>
    </div>
  );
}
