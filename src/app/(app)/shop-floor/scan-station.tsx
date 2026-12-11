"use client";

import { useEffect, useId, useRef, useState, useTransition } from "react";
import { StopFields, type ReasonOption } from "./time-controls";
import {
  scanIssueAction, scanIssueJobAction, scanIssuePartAction, scanLookupAction, scanStartAction, scanStartUnplannedAction, scanStopAction, scanWhoAction, scanWorkCenterAction,
} from "./scan-actions";

type Running = { id: string; kind: "SETUP" | "PRODUCTION"; job: string; step: number; workCenter: string; isFirst: boolean; remaining: number };
type Step = { id: string; sequence: number; workCenter: string; description: string | null; job: string };
type Kind = "SETUP" | "PRODUCTION";

type Screen =
  | { at: "who" }
  | { at: "menu" }
  | { at: "scan"; kind: Kind }
  | { at: "step"; kind: Kind; jobId: string; job: string; steps: Step[] }
  | { at: "workCenter"; kind: Kind; jobId: string; job: string }
  | { at: "stop"; entry?: Running }
  | { at: "issueJob" }
  | { at: "issuePart"; job: string; materials: IssueMaterial[] }
  | { at: "issueQty"; job: string; material: IssueMaterial; lots: IssueLot[] };

type IssueMaterial = { id: string; part: string; description: string; unit: string; needed: string; issued: string; reserved: string; suggest: string };
type IssueLot = { id: string; lotNumber: string; bin: string; left: string };

const big = "rounded-md px-5 py-3 text-lg font-semibold disabled:opacity-60";
const input = "rounded-md border border-slate-300 px-3 py-2 text-lg";
const KIND = { SETUP: "Setup", PRODUCTION: "Production" } as const;

/**
 * The scan station (owner 2026-12-11): badge + PIN, then Start setup / Start production and scan the
 * step barcode on the traveler (or the job barcode, then the step number; 0 = unplanned work on a
 * scanned work center), or Stop with pieces, scrap and setup %. Everything can be typed or picked too.
 * After each start or stop the station clears for the next person.
 */
export function ScanStation({ reasons, workCenters, jobs }: { reasons: ReasonOption[]; workCenters: { id: string; name: string; code: string }[]; jobs: string[] }) {
  const [screen, setScreen] = useState<Screen>({ at: "who" });
  const [badge, setBadge] = useState("");
  const [pin, setPin] = useState("");
  const [who, setWho] = useState<{ name: string; running: Running[] } | null>(null);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const [busy, start] = useTransition();
  const ids = { badge: useId(), pin: useId(), scan: useId(), step: useId(), pick: useId(), wc: useId(), wcPick: useId(), jobs: useId() };
  const pinRef = useRef<HTMLInputElement>(null);
  const focusRef = useRef<HTMLInputElement>(null);
  const [scanText, setScanText] = useState("");
  const [stepText, setStepText] = useState("");
  const [qty, setQty] = useState("");

  useEffect(() => {
    focusRef.current?.focus();
  }, [screen]);

  const reset = (message = "") => {
    setScreen({ at: "who" });
    setBadge("");
    setPin("");
    setWho(null);
    setScanText("");
    setStepText("");
    setQty("");
    setError("");
    setDone(message);
  };
  const go = (s: Screen) => {
    setError("");
    setQty(s.at === "issueQty" ? s.material.suggest : "");
    setScanText("");
    setStepText("");
    setScreen(s);
  };

  const signIn = () =>
    start(async () => {
      setDone("");
      const r = await scanWhoAction(badge, pin);
      if (!r.ok) return setError(r.error);
      setWho(r.data);
      go({ at: "menu" });
    });

  const doStart = async (kind: Kind, operationId: string, what: string, note = "") => {
    const r = await scanStartAction({ badge, pin, kind, operationId });
    if (!r.ok) return setError(r.error);
    reset(`${r.data.employeeName} clocked on: ${what} · ${KIND[kind]}.${note}`);
  };
  const startOn = (kind: Kind, operationId: string, what: string) => start(() => doStart(kind, operationId, what));

  const lookup = (kind: Kind) =>
    start(async () => {
      const r = await scanLookupAction(scanText);
      if (!r.ok) return setError(r.error);
      if (r.data.kind === "step") {
        const s = r.data.step;
        const note = r.data.movedTo ? ` (This step now runs on ${r.data.movedTo}.)` : "";
        return doStart(kind, s.id, `${s.job} step ${s.sequence} (${s.workCenter})`, note);
      }
      go({ at: "step", kind, jobId: r.data.jobId, job: r.data.job, steps: r.data.steps });
    });

  const chooseStep = (s: Extract<Screen, { at: "step" }>) => {
    const n = stepText.trim();
    if (n === "0") return go({ at: "workCenter", kind: s.kind, jobId: s.jobId, job: s.job });
    const step = s.steps.find((x) => String(x.sequence) === n);
    if (!step) return setError(n ? `${s.job} has no open in-house step ${n}. Enter 0 for unplanned work.` : "Enter the step number (0 for unplanned work).");
    startOn(s.kind, step.id, `${s.job} step ${step.sequence} (${step.workCenter})`);
  };

  const startUnplanned = (s: Extract<Screen, { at: "workCenter" }>) =>
    start(async () => {
      const wc = await scanWorkCenterAction(scanText);
      if (!wc.ok) return setError(wc.error);
      const r = await scanStartUnplannedAction({ badge, pin, kind: s.kind, jobId: s.jobId, workCenter: wc.data.id });
      if (!r.ok) return setError(r.error);
      reset(`${r.data.employeeName} clocked on: ${r.data.job} new step ${r.data.step} (${r.data.workCenter}, unplanned work) · ${KIND[s.kind]}.`);
    });

  const stop = (entry: Running, fd: FormData) =>
    start(async () => {
      fd.set("pin", pin);
      const r = await scanStopAction(entry.id, fd);
      if (!r.ok) return setError(r.error);
      reset(`Stopped: ${entry.job} step ${entry.step} (${entry.workCenter}) · ${r.data.good.toLocaleString("en-US")} good on the step${r.data.finished ? ", step finished" : ""}.`);
    });

  const issueJob = () =>
    start(async () => {
      const r = await scanIssueJobAction(scanText);
      if (!r.ok) return setError(r.error);
      if (r.data.materials.length === 0) return setError(`${r.data.job} has no stock material to issue. Ask the office to add it to the job.`);
      go({ at: "issuePart", job: r.data.job, materials: r.data.materials });
    });
  const issuePart = (job: string, raw: string) =>
    start(async () => {
      const r = await scanIssuePartAction(job, raw);
      if (!r.ok) return setError(r.error);
      go({ at: "issueQty", job, material: r.data.material, lots: r.data.lots });
    });
  const issueNow = (s: Extract<Screen, { at: "issueQty" }>) =>
    start(async () => {
      const r = await scanIssueAction({ badge, pin, jobMaterialId: s.material.id, lot: scanText, quantity: qty });
      if (!r.ok) return setError(r.error);
      reset(`${r.data.employeeName} issued ${r.data.text} to ${r.data.job}.`);
    });

  /** Stop screen: scanning a step picks the matching running entry. */
  const pickRunningByScan = () => {
    const match = who?.running.find((e) => scanText.trim().toUpperCase().startsWith(`${e.job}*${e.step}*`.toUpperCase()) || scanText.trim().toUpperCase() === e.job.toUpperCase());
    if (!match) return setError("You aren't clocked on to that step.");
    go({ at: "stop", entry: match });
  };

  const enter = (fn: () => void) => (e: React.KeyboardEvent) => {
    if (e.key === "Enter") {
      e.preventDefault();
      fn();
    }
  };

  return (
    <section className="space-y-3 rounded-lg border-2 border-charcoal bg-white p-4" data-testid="scan-station" aria-label="Scan station">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xl font-semibold">Scan station</h2>
        {who && (
          <div className="flex items-center gap-3">
            <span className="text-lg" data-testid="scan-who">{who.name}</span>
            <button type="button" onClick={() => reset()} className="text-sm underline">Sign out</button>
          </div>
        )}
      </div>
      {done && <p role="status" className="rounded-md bg-green-50 px-3 py-2 text-base text-green-900" data-testid="scan-done">{done}</p>}

      {screen.at === "who" && (
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label htmlFor={ids.badge} className="block text-sm text-slate-600">Scan your badge (or type the number)</label>
            <input id={ids.badge} ref={focusRef} value={badge} onChange={(e) => setBadge(e.target.value)} onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  pinRef.current?.focus();
                }
              }} autoComplete="off" className={`${input} w-56`} />
          </div>
          <div>
            <label htmlFor={ids.pin} className="block text-sm text-slate-600">PIN</label>
            <input id={ids.pin} ref={pinRef} value={pin} onChange={(e) => setPin(e.target.value)} onKeyDown={enter(signIn)} type="password" inputMode="numeric" autoComplete="off" className={`${input} w-32`} />
          </div>
          <button type="button" disabled={busy || !badge.trim()} onClick={signIn} className={`${big} bg-safety text-charcoal hover:bg-safety-dark`}>Sign in</button>
        </div>
      )}

      {screen.at === "menu" && who && (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-3">
            <button type="button" onClick={() => go({ at: "scan", kind: "SETUP" })} className={`${big} bg-safety text-charcoal hover:bg-safety-dark`}>Start setup</button>
            <button type="button" onClick={() => go({ at: "scan", kind: "PRODUCTION" })} className={`${big} bg-safety text-charcoal hover:bg-safety-dark`}>Start production</button>
            <button type="button" disabled={who.running.length === 0} onClick={() => go({ at: "stop", entry: who.running.length === 1 ? who.running[0] : undefined })} className={`${big} bg-charcoal text-offwhite hover:bg-black`}>
              Stop{who.running.length > 1 ? ` (${who.running.length})` : ""}
            </button>
            <button type="button" onClick={() => go({ at: "issueJob" })} className={`${big} border border-charcoal bg-white text-charcoal hover:bg-slate-100`}>Issue material</button>
          </div>
          {who.running.length > 0 ? (
            <ul className="text-base" data-testid="scan-running">
              {who.running.map((e) => (
                <li key={e.id}>Clocked on: {e.job} step {e.step} ({e.workCenter}) · {KIND[e.kind]}</li>
              ))}
            </ul>
          ) : (
            <p className="text-slate-600">Not clocked on to anything.</p>
          )}
        </div>
      )}

      {screen.at === "scan" && (
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label htmlFor={ids.scan} className="block text-sm text-slate-600">{KIND[screen.kind]}: scan the step barcode (or the job)</label>
            <input id={ids.scan} ref={focusRef} list={ids.jobs} value={scanText} onChange={(e) => setScanText(e.target.value)} onKeyDown={enter(() => lookup(screen.kind))} autoComplete="off" className={`${input} w-72`} />
            <datalist id={ids.jobs}>{jobs.map((j) => <option key={j} value={j} />)}</datalist>
          </div>
          <button type="button" disabled={busy || !scanText.trim()} onClick={() => lookup(screen.kind)} className={`${big} bg-safety text-charcoal hover:bg-safety-dark`}>Next</button>
          <button type="button" onClick={() => go({ at: "menu" })} className="text-sm underline">Back</button>
        </div>
      )}

      {screen.at === "step" && (
        <div className="space-y-2">
          <p className="text-base">{screen.job}: which step?</p>
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <label htmlFor={ids.step} className="block text-sm text-slate-600">Step number (0 = unplanned work)</label>
              <input id={ids.step} ref={focusRef} value={stepText} onChange={(e) => setStepText(e.target.value)} onKeyDown={enter(() => chooseStep(screen))} inputMode="numeric" autoComplete="off" className={`${input} w-32`} />
            </div>
            <div>
              <label htmlFor={ids.pick} className="block text-sm text-slate-600">or pick</label>
              <select id={ids.pick} value={stepText} onChange={(e) => setStepText(e.target.value)} className={input}>
                <option value="">Choose…</option>
                {screen.steps.map((s) => (
                  <option key={s.id} value={String(s.sequence)}>Step {s.sequence}: {s.workCenter}{s.description ? ` · ${s.description}` : ""}</option>
                ))}
                <option value="0">0: unplanned work</option>
              </select>
            </div>
            <button type="button" disabled={busy || !stepText.trim()} onClick={() => chooseStep(screen)} className={`${big} bg-safety text-charcoal hover:bg-safety-dark`}>Next</button>
            <button type="button" onClick={() => go({ at: "scan", kind: screen.kind })} className="text-sm underline">Back</button>
          </div>
        </div>
      )}

      {screen.at === "workCenter" && (
        <div className="space-y-2">
          <p className="text-base">{screen.job}: unplanned work. Which work center?</p>
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <label htmlFor={ids.wc} className="block text-sm text-slate-600">Scan the work center (or type its code)</label>
              <input id={ids.wc} ref={focusRef} value={scanText} onChange={(e) => setScanText(e.target.value)} onKeyDown={enter(() => startUnplanned(screen))} autoComplete="off" className={`${input} w-56`} />
            </div>
            <div>
              <label htmlFor={ids.wcPick} className="block text-sm text-slate-600">or pick</label>
              <select id={ids.wcPick} value={workCenters.some((w) => w.id === scanText) ? scanText : ""} onChange={(e) => setScanText(e.target.value)} className={input}>
                <option value="">Choose…</option>
                {workCenters.map((w) => <option key={w.id} value={w.id}>{w.name} ({w.code})</option>)}
              </select>
            </div>
            <button type="button" disabled={busy || !scanText.trim()} onClick={() => startUnplanned(screen)} className={`${big} bg-safety text-charcoal hover:bg-safety-dark`}>Start {KIND[screen.kind].toLowerCase()}</button>
            <button type="button" onClick={() => go({ at: "menu" })} className="text-sm underline">Back</button>
          </div>
        </div>
      )}

      {screen.at === "issueJob" && (
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label htmlFor={ids.scan} className="block text-sm text-slate-600">Issue material: scan the job (or type it)</label>
            <input id={ids.scan} ref={focusRef} list={ids.jobs} value={scanText} onChange={(e) => setScanText(e.target.value)} onKeyDown={enter(issueJob)} autoComplete="off" className={`${input} w-72`} />
            <datalist id={ids.jobs}>{jobs.map((j) => <option key={j} value={j} />)}</datalist>
          </div>
          <button type="button" disabled={busy || !scanText.trim()} onClick={issueJob} className={`${big} bg-safety text-charcoal hover:bg-safety-dark`}>Next</button>
          <button type="button" onClick={() => go({ at: "menu" })} className="text-sm underline">Back</button>
        </div>
      )}

      {screen.at === "issuePart" && (
        <div className="space-y-2">
          <p className="text-base">{screen.job}: which material?</p>
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <label htmlFor={ids.scan} className="block text-sm text-slate-600">Scan the part tag (or type the part number)</label>
              <input id={ids.scan} ref={focusRef} value={scanText} onChange={(e) => setScanText(e.target.value)} onKeyDown={enter(() => issuePart(screen.job, scanText))} autoComplete="off" className={`${input} w-72`} />
            </div>
            <button type="button" disabled={busy || !scanText.trim()} onClick={() => issuePart(screen.job, scanText)} className={`${big} bg-safety text-charcoal hover:bg-safety-dark`}>Next</button>
            <button type="button" onClick={() => go({ at: "issueJob" })} className="text-sm underline">Back</button>
          </div>
          <ul className="flex flex-wrap gap-2" data-testid="issue-materials">
            {screen.materials.map((m) => (
              <li key={m.id}>
                <button type="button" disabled={busy} onClick={() => issuePart(screen.job, m.id)} className={`${big} border border-slate-300 bg-white text-left text-base hover:bg-slate-100`}>
                  {m.description}
                  <span className="block text-sm font-normal text-slate-600">Needed {m.needed} {m.unit} · issued {m.issued}{m.reserved !== "0" ? ` · reserved ${m.reserved}` : ""}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {screen.at === "issueQty" && (
        <div className="space-y-2">
          <p className="text-base">{screen.job}: {screen.material.description} (needed {screen.material.needed} {screen.material.unit}, issued {screen.material.issued})</p>
          {screen.lots.length === 0 && <p className="text-red-700">None of this part is in stock.</p>}
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <label htmlFor={ids.wc} className="block text-sm text-slate-600">Scan the lot or bin (blank = oldest first)</label>
              <input id={ids.wc} ref={focusRef} value={scanText} onChange={(e) => setScanText(e.target.value)} onKeyDown={enter(() => document.getElementById(ids.step)?.focus())} autoComplete="off" className={`${input} w-56`} />
            </div>
            <div>
              <label htmlFor={ids.wcPick} className="block text-sm text-slate-600">or pick a lot</label>
              <select id={ids.wcPick} value={screen.lots.some((l) => l.id === scanText) ? scanText : ""} onChange={(e) => setScanText(e.target.value)} className={input}>
                <option value="">Oldest first</option>
                {screen.lots.map((l) => (
                  <option key={l.id} value={l.id}>{l.lotNumber || "No lot no."}{l.bin ? ` · ${l.bin}` : ""} · {l.left} left</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor={ids.step} className="block text-sm text-slate-600">Quantity ({screen.material.unit})</label>
              <input id={ids.step} value={qty} onChange={(e) => setQty(e.target.value)} onKeyDown={enter(() => issueNow(screen))} inputMode="decimal" autoComplete="off" className={`${input} w-32`} />
            </div>
            <button type="button" disabled={busy || !qty.trim()} onClick={() => issueNow(screen)} className={`${big} bg-safety text-charcoal hover:bg-safety-dark`}>Issue</button>
            <button type="button" onClick={() => go({ at: "issueJob" })} className="text-sm underline">Back</button>
          </div>
        </div>
      )}

      {screen.at === "stop" && who && !screen.entry && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <label htmlFor={ids.scan} className="block text-sm text-slate-600">Scan the step you&apos;re stopping</label>
              <input id={ids.scan} ref={focusRef} value={scanText} onChange={(e) => setScanText(e.target.value)} onKeyDown={enter(pickRunningByScan)} autoComplete="off" className={`${input} w-72`} />
            </div>
            <button type="button" onClick={() => go({ at: "menu" })} className="text-sm underline">Back</button>
          </div>
          <ul className="flex flex-wrap gap-2">
            {who.running.map((e) => (
              <li key={e.id}>
                <button type="button" onClick={() => go({ at: "stop", entry: e })} className={`${big} border border-slate-300 bg-white text-base hover:bg-slate-100`}>
                  {e.job} step {e.step} ({e.workCenter}) · {KIND[e.kind]}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {screen.at === "stop" && screen.entry && (
        <form onSubmit={(e) => { e.preventDefault(); stop(screen.entry!, new FormData(e.currentTarget)); }} className="space-y-2" data-testid="scan-stop-form">
          <p className="text-base font-medium">Stop: {screen.entry.job} step {screen.entry.step} ({screen.entry.workCenter}) · {KIND[screen.entry.kind]}</p>
          <StopFields setup={screen.entry.kind === "SETUP"} isFirst={screen.entry.isFirst} remaining={screen.entry.remaining} reasons={reasons} pin={false} />
          <div className="flex gap-3">
            <button disabled={busy} className={`${big} bg-charcoal text-offwhite hover:bg-black`}>Stop time</button>
            <button type="button" onClick={() => go({ at: "menu" })} className="text-sm underline">Back</button>
          </div>
        </form>
      )}

      {error && <p role="alert" className="text-base text-red-700" data-testid="scan-error">{error}</p>}
    </section>
  );
}
