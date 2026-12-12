"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import type { FormState } from "@/components/form";
import { bigButton } from "@/components/part-search";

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
  /** Open RFQs it is already on. */
  rfqs?: string[];
};

const fmt = (d: Date | null) => (d ? new Date(d).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : "—");
export const listIcon = <span aria-hidden="true">☰</span>;

/** SEARCH JOB REQUIREMENTS: a window listing what jobs still need bought; tick rows and add them (to a PO or an RFQ). */

export function RequirementsDialog(props: {
  open: boolean;
  onClose: () => void;
  requirements: RequirementOption[];
  /** Adds the ticked requirements; an error keeps the window open. */
  onAdd: (ids: string[]) => Promise<FormState>;
  intro: string;
  /** e.g. "to this PO" */
  addTo: string;
}) {
  const { open, onClose } = props;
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
      {open && <RequirementsBody {...props} />}
    </dialog>
  );
}

function RequirementsBody({ onClose, requirements, onAdd, intro, addTo }: Parameters<typeof RequirementsDialog>[0]) {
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
      const r = await onAdd([...ticked]);
      if (r?.error) return setError(r.fields ? Object.values(r.fields)[0] : r.error);
      onClose();
    });
  return (
    <div className="space-y-3 p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Search job requirements</h2>
          <p className="text-sm text-steel">{intro}</p>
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
                    {r.rfqs && r.rfqs.length > 0 && <span className="block text-xs text-steel">On {r.rfqs.join(", ")}</span>}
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
          Add {ticked.size || ""} {addTo}
        </button>
        <button type="button" onClick={onClose} className="rounded-md px-3 py-2 text-sm hover:bg-slate-100">Cancel</button>
      </div>
    </div>
  );
}

