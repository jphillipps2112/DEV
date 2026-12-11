"use client";

import { startTransition, useActionState, useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { UNITS } from "@/lib/units";
import { Field, FormError, SelectField, SubmitButton } from "@/components/form";
import { bigButton, PartSearchDialog, SearchIcon } from "@/components/part-search";
import { addPoLineAction, addPoPartAction, addRequirementsToPoAction } from "../actions";

export type RequirementOption = {
  id: string;
  job: { label: string; customer: string };
  part: { label: string } | null;
  description: string;
  unit: string;
  toBuy: string;
  onHand: string | null;
  neededBy: Date | null;
  note: string | null;
};

const fmt = (d: Date | null) => (d ? new Date(d).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : "—");
const listIcon = <span aria-hidden="true">☰</span>;

/**
 * Under a draft PO's lines (owner 2026-12-11): SEARCH JOB REQUIREMENTS (tick jobs' requirements; one line per part with
 * a portion for each job), PART SEARCH (a part from the part master, for stock) and QUICK PART (a one-off item typed in,
 * optionally added to the part master, optionally for a job).
 */
export function PoAddButtons({
  poId, supplierId, requirements, jobs, productClasses, startPartSearch, startQuery,
}: {
  poId: string;
  supplierId: string;
  requirements: RequirementOption[];
  jobs: { value: string; label: string }[];
  productClasses: { id: string; name: string }[];
  startPartSearch?: boolean;
  startQuery?: string;
}) {
  const [reqs, setReqs] = useState(false);
  const [search, setSearch] = useState(!!startPartSearch);
  const [quick, setQuick] = useState(false);
  const closeQuick = useCallback(() => setQuick(false), []);
  return (
    <div className="space-y-3" data-testid="po-add">
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className={bigButton} onClick={() => setReqs(true)}>
          {listIcon} Search job requirements{requirements.length > 0 ? ` (${requirements.length})` : ""}
        </button>
        <button type="button" className={bigButton} onClick={() => setSearch(true)}>
          <SearchIcon /> Part search
        </button>
        <button type="button" className={bigButton} onClick={() => setQuick((v) => !v)} aria-expanded={quick}>
          <span aria-hidden="true">＋</span> Quick part
        </button>
      </div>
      {quick && <QuickPartForm poId={poId} jobs={jobs} onClose={closeQuick} />}
      <RequirementsDialog open={reqs} onClose={() => setReqs(false)} poId={poId} supplierId={supplierId} requirements={requirements} />
      <PartSearchDialog
        open={search}
        onClose={() => setSearch(false)}
        purpose="ANY"
        productClasses={productClasses}
        initialQuery={startQuery}
        intro="Any part, active revisions only: purchased parts, and made parts you buy in. Type the quantity (and the price, or leave it blank for the part's cost) first; each Add makes a line in the part's buy unit, for stock. Use “Buy some of this line for a job” under a line to put part of it toward a job."
        quantityLabel="Quantity"
        priceLabel="Unit price ($)"
        addedTo="the PO"
        emptyHint="Try fewer words or another filter, or add a Quick part."
        onAdd={addPoPartAction.bind(null, poId)}
      />
    </div>
  );
}

// ---------- SEARCH JOB REQUIREMENTS ----------

function RequirementsDialog({
  open, onClose, poId, supplierId, requirements,
}: { open: boolean; onClose: () => void; poId: string; supplierId: string; requirements: RequirementOption[] }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      aria-label="Search job requirements"
      className="m-auto w-[min(72rem,96vw)] rounded-lg border-t-4 border-safety p-0 shadow-xl backdrop:bg-charcoal/50"
      data-testid="requirement-search"
    >
      {open && <RequirementsBody onClose={onClose} poId={poId} supplierId={supplierId} requirements={requirements} />}
    </dialog>
  );
}

function RequirementsBody({ onClose, poId, supplierId, requirements }: { onClose: () => void; poId: string; supplierId: string; requirements: RequirementOption[] }) {
  const [q, setQ] = useState("");
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [error, setError] = useState("");
  const [busy, start] = useTransition();
  const shown = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return requirements.filter((r) => {
      const text = [r.job.label, r.job.customer, r.part?.label ?? "", r.description, r.note ?? ""].join(" ").toLowerCase();
      return words.every((w) => text.includes(w));
    });
  }, [q, requirements]);
  const toggle = (id: string) =>
    setTicked((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const allShown = shown.length > 0 && shown.every((r) => ticked.has(r.id));
  const add = () =>
    start(async () => {
      setError("");
      const r = await addRequirementsToPoAction(poId, supplierId, [...ticked]);
      if (r?.error) return setError(r.fields ? Object.values(r.fields)[0] : r.error);
      onClose();
    });
  return (
    <div className="space-y-3 p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Search job requirements</h2>
          <p className="text-sm text-steel">
            Material and outside services jobs are waiting to have bought. Tick them and add them: one line per part (rounded up to whole buy units and the
            minimum order, the extra for stock), with each job’s share shown on the line. A part already on this PO gets the jobs added to its line.
          </p>
        </div>
        <button type="button" onClick={onClose} className="rounded-md px-3 py-1.5 text-sm hover:bg-slate-100">Close</button>
      </div>
      <label className="block">
        <span className="text-sm text-slate-600">Search (job, customer, part, description; any words)</span>
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2" />
      </label>
      {error && <p role="alert" className="text-red-700">{error}</p>}
      {requirements.length === 0 ? (
        <p className="text-slate-600">No job requirements are waiting to be bought.</p>
      ) : (
        <div className="max-h-[55vh] overflow-auto rounded-md border border-slate-200">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-charcoal text-left text-offwhite">
              <tr>
                <th className="px-2 py-1.5">
                  <input
                    type="checkbox"
                    aria-label="Tick all shown"
                    checked={allShown}
                    onChange={() => setTicked((cur) => {
                      const next = new Set(cur);
                      for (const r of shown) {
                        if (allShown) next.delete(r.id);
                        else next.add(r.id);
                      }
                      return next;
                    })}
                  />
                </th>
                <th className="px-2 py-1.5">Job</th>
                <th className="px-2 py-1.5">Customer</th>
                <th className="px-2 py-1.5">Item</th>
                <th className="px-2 py-1.5 text-right">To buy</th>
                <th className="px-2 py-1.5 text-right">In stock</th>
                <th className="px-2 py-1.5">Needed by</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.id} className="border-t border-slate-100 hover:bg-slate-50" data-testid="requirement-option">
                  <td className="px-2 py-1.5">
                    <input type="checkbox" aria-label={`Add ${r.job.label} ${r.part?.label ?? r.description}`} checked={ticked.has(r.id)} onChange={() => toggle(r.id)} />
                  </td>
                  <td className="px-2 py-1.5">{r.job.label}</td>
                  <td className="px-2 py-1.5">{r.job.customer}</td>
                  <td className="px-2 py-1.5">
                    {r.description}
                    {r.note && <span className="block text-xs text-steel">{r.note}</span>}
                  </td>
                  <td className="px-2 py-1.5 text-right tabular-nums">{r.toBuy} {r.unit}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums">{r.onHand ?? "—"}</td>
                  <td className="px-2 py-1.5">{fmt(r.neededBy)}</td>
                </tr>
              ))}
              {shown.length === 0 && (
                <tr><td colSpan={7} className="px-2 py-3 text-slate-600">Nothing matches. Try fewer words.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}
      <div className="flex items-center gap-3">
        <button type="button" disabled={busy || ticked.size === 0} onClick={add} className={bigButton}>
          Add {ticked.size || ""} to this PO
        </button>
        <button type="button" onClick={onClose} className="rounded-md px-3 py-2 text-sm hover:bg-slate-100">Cancel</button>
      </div>
    </div>
  );
}

// ---------- QUICK PART ----------

function QuickPartForm({ poId, jobs, onClose }: { poId: string; jobs: { value: string; label: string }[]; onClose: () => void }) {
  const [state, action, pending] = useActionState(addPoLineAction.bind(null, poId), undefined);
  const [save, setSave] = useState(false);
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
      className="space-y-3 rounded-lg border border-safety/60 bg-white p-4 shadow-sm" data-testid="quick-part">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="font-semibold">Quick part</h3>
        <p className="text-xs text-steel">Something not in the part master (tooling, a special fastener, a service).</p>
      </div>
      <FormError message={state?.fields ? undefined : state?.error} />
      <div className="grid gap-3 sm:grid-cols-[2fr_7rem_6rem_8rem_10rem]">
        <Field label="What" name="description" placeholder="e.g. 1/2 in end mill" error={err("description")} />
        <Field label="Quantity" name="quantity" inputMode="decimal" error={err("quantity")} />
        {save ? (
          <SelectField label="Unit" name="unit" defaultValue="ea" options={UNITS.map((u) => ({ value: u.code, label: u.code }))} error={err("unit")} />
        ) : (
          <Field label="Unit" name="unit" placeholder="ea" error={err("unit")} />
        )}
        <Field label="Price ($)" name="unitPrice" inputMode="decimal" error={err("unitPrice")} />
        <Field label="Line due date" name="dueDate" type="date" error={err("dueDate")} />
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="addToPartMaster" checked={save} onChange={(e) => setSave(e.target.checked)} />
        Add to part master (a purchased part, kept in stock); leave unticked for a one-time buy
      </label>
      {save && <div className="max-w-xs"><Field label="Part number" name="partNumber" error={err("partNumber")} /></div>}
      <div className="grid gap-3 sm:grid-cols-[2fr_1fr]">
        <SelectField label="For job" name="jobId" defaultValue="" options={[{ value: "", label: "Stock / none" }, ...jobs]} error={err("jobId")} />
        <Field label="How much is for the job" name="jobQuantity" inputMode="decimal" placeholder="blank = all" error={err("jobQuantity")} />
      </div>
      <div className="flex items-center gap-3">
        <div className="w-40"><SubmitButton pending={pending}>Add to PO</SubmitButton></div>
        <button type="button" onClick={onClose} className="rounded-md px-3 py-2 text-sm hover:bg-slate-100">Close</button>
      </div>
    </form>
  );
}
