"use client";

import { useActionState, useId, useState } from "react";
import { clockOffAction, clockOnAction, finishStepAction } from "./actions";

export type RunningEntry = { id: string; employeeName: string; kind: "SETUP" | "PRODUCTION"; since: string };

type Step = {
  id: string;
  status: "PENDING" | "IN_PROGRESS" | "DONE";
  needsSetup: boolean;
  setupDone: boolean;
  hasPlannedSetup: boolean;
  isFirst: boolean;
  quantityDone: number;
  /** Most good pieces still expected (what the step before passed on, else the job quantity, less what's done). */
  remaining: number;
};

const big = "rounded-md px-4 py-2.5 text-base font-medium disabled:opacity-60";
const input = "rounded-md border border-slate-300 px-3 py-2 text-base";

/**
 * Time on an in-house step at the shop tablet: who is clocked on, a Stop form for each (pieces made,
 * scrap and why, setup % complete, step finished), and a Clock on form (badge + PIN, Setup or Production).
 */
export function TimeControls({ jobId, step, running, manager, reasons }: { jobId: string; step: Step; running: RunningEntry[]; manager: boolean; reasons: ReasonOption[] }) {
  const [onState, clockOn, clockingOn] = useActionState(clockOnAction.bind(null, jobId, step.id), undefined);
  const [finState, finish, finishing] = useActionState(finishStepAction.bind(null, jobId, step.id), undefined);
  const ids = { badge: useId(), pin: useId() };
  const defaultKind = step.needsSetup ? "SETUP" : "PRODUCTION";

  return (
    <div className="w-full max-w-md space-y-3">
      {running.map((r) => (
        <StopForm key={r.id} jobId={jobId} entry={r} step={step} manager={manager} reasons={reasons} />
      ))}

      <form action={clockOn} className="space-y-2 rounded-md border border-slate-200 bg-slate-50 p-3" data-testid="clock-on-form" key={running.length}>
        <div className="flex flex-wrap items-end gap-2">
          <div>
            <label htmlFor={ids.badge} className="block text-sm text-slate-600">Badge number</label>
            <input id={ids.badge} name="badge" required autoComplete="off" className={`${input} w-28`} />
          </div>
          <div>
            <label htmlFor={ids.pin} className="block text-sm text-slate-600">PIN</label>
            <input id={ids.pin} name="pin" type="password" inputMode="numeric" autoComplete="off" className={`${input} w-24`} />
          </div>
        </div>
        <fieldset className="flex flex-wrap gap-4 text-base">
          <legend className="sr-only">What are you doing?</legend>
          {step.hasPlannedSetup && (
            <label className="flex items-center gap-2">
              <input type="radio" name="kind" value="SETUP" defaultChecked={defaultKind === "SETUP"} disabled={step.setupDone} className="h-5 w-5" />
              Setup{step.setupDone ? " (complete)" : ""}
            </label>
          )}
          <label className="flex items-center gap-2">
            <input type="radio" name="kind" value="PRODUCTION" defaultChecked={defaultKind === "PRODUCTION"} disabled={step.needsSetup} className="h-5 w-5" />
            Production{step.needsSetup ? " (after setup)" : ""}
          </label>
        </fieldset>
        {manager && (
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" name="override" className="h-4 w-4" />
            Allow anyway if they aren&apos;t on this machine&apos;s list
          </label>
        )}
        <button disabled={clockingOn} className={`${big} bg-safety text-charcoal hover:bg-safety-dark`}>Clock on</button>
        {onState?.error && <p role="alert" className="text-sm text-red-700">{onState.error}</p>}
      </form>

      {running.length === 0 && step.status === "IN_PROGRESS" && (
        <form action={finish}>
          <button disabled={finishing} className={`${big} bg-green-700 text-white hover:bg-green-800`}>
            Finish step ({step.quantityDone.toLocaleString("en-US")} good)
          </button>
          {finState?.error && <p role="alert" className="mt-1 text-sm text-red-700">{finState.error}</p>}
        </form>
      )}
    </div>
  );
}

export type ReasonOption = { id: string; name: string; needsNote: boolean };

/**
 * What an operator fills in when stopping time: good and scrap pieces, the scrap reason (company list;
 * some ask what happened), setup % complete (setup time), and whether the step is finished.
 * Shared by the step cards and the scan station.
 */
export function StopFields({ setup, isFirst, remaining, reasons, pin }: { setup: boolean; isFirst: boolean; remaining: number; reasons: ReasonOption[]; pin: boolean }) {
  const [scrap, setScrap] = useState("0");
  const [reason, setReason] = useState("");
  const ids = { pin: useId(), good: useId(), scrap: useId(), reason: useId(), note: useId(), pct: useId() };
  const chosen = reasons.find((r) => r.id === reason);
  return (
    <>
      <div className="flex flex-wrap items-end gap-2">
        {pin && (
          <div>
            <label htmlFor={ids.pin} className="block text-sm text-slate-600">PIN</label>
            <input id={ids.pin} name="pin" type="password" inputMode="numeric" autoComplete="off" className={`${input} w-24`} />
          </div>
        )}
        {setup && (
          <div>
            <label htmlFor={ids.pct} className="block text-sm text-slate-600">Setup % complete</label>
            <input id={ids.pct} name="setupPercent" inputMode="numeric" placeholder="0–100" className={`${input} w-24 tabular-nums`} />
          </div>
        )}
        <div>
          <label htmlFor={ids.good} className="block text-sm text-slate-600">Good pieces</label>
          <input id={ids.good} name="good" inputMode="numeric" defaultValue={setup ? "0" : String(Math.max(0, remaining))} className={`${input} w-24 tabular-nums`} />
        </div>
        <div>
          <label htmlFor={ids.scrap} className="block text-sm text-slate-600">Scrap pieces</label>
          <input id={ids.scrap} name="scrap" inputMode="numeric" value={scrap} onChange={(e) => setScrap(e.target.value)} className={`${input} w-24 tabular-nums`} />
        </div>
      </div>
      {scrap.trim() !== "" && scrap.trim() !== "0" && (
        <div className="flex flex-wrap items-end gap-2">
          <div>
            <label htmlFor={ids.reason} className="block text-sm text-slate-600">Scrap reason</label>
            <select id={ids.reason} name="scrapReason" value={reason} onChange={(e) => setReason(e.target.value)} className={input}>
              <option value="">Choose…</option>
              {reasons.map((r) => (
                <option key={r.id} value={r.id}>{r.name}{r.needsNote ? " (say what)" : ""}</option>
              ))}
            </select>
          </div>
          {chosen?.needsNote && (
            <div className="grow">
              <label htmlFor={ids.note} className="block text-sm text-slate-600">What happened</label>
              <input id={ids.note} name="scrapNote" className={`${input} w-full`} />
            </div>
          )}
        </div>
      )}
      <div className="space-y-1 text-base">
        <label className="flex items-center gap-2">
          <input type="checkbox" name="finishStep" className="h-5 w-5" /> This step is finished
        </label>
        {isFirst && (
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" name="confirmOver" className="h-4 w-4" /> Yes, more than the job quantity
          </label>
        )}
      </div>
    </>
  );
}

function StopForm({ jobId, entry, step, manager, reasons }: { jobId: string; entry: RunningEntry; step: Step; manager: boolean; reasons: ReasonOption[] }) {
  const [state, stop, stopping] = useActionState(clockOffAction.bind(null, jobId, entry.id), undefined);
  const [open, setOpen] = useState(false);
  const setup = entry.kind === "SETUP";

  return (
    <div className="rounded-md border-l-4 border-l-blue-600 bg-blue-50 p-3" data-testid="running-entry">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-base">
          <span className="font-semibold">{entry.employeeName}</span> · {setup ? "Setup" : "Production"} · since {entry.since}
        </span>
        {!open && (
          <button type="button" onClick={() => setOpen(true)} className={`${big} border border-slate-300 bg-white hover:bg-slate-100`}>
            Stop
          </button>
        )}
      </div>
      {open && (
        <form action={stop} className="mt-3 space-y-2">
          <StopFields setup={setup} isFirst={step.isFirst} remaining={step.remaining} reasons={reasons} pin={!manager} />
          <div className="flex gap-2">
            <button disabled={stopping} className={`${big} bg-charcoal text-offwhite hover:bg-black`}>Stop time</button>
            <button type="button" onClick={() => setOpen(false)} className="px-3 text-sm text-slate-600 underline">Cancel</button>
          </div>
          {state?.error && <p role="alert" className="text-sm text-red-700">{state.error}</p>}
        </form>
      )}
    </div>
  );
}
