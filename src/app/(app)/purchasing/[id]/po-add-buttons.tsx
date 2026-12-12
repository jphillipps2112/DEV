"use client";

import { startTransition, useActionState, useCallback, useEffect, useState } from "react";
import { listIcon, RequirementsDialog, type RequirementOption } from "@/components/requirement-search";
import { UNITS } from "@/lib/units";
import { Field, FormError, SelectField, SubmitButton } from "@/components/form";
import { bigButton, PartSearchDialog, SearchIcon } from "@/components/part-search";
import { addPoLineAction, addPoPartAction, addRequirementsToPoAction } from "../actions";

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
      <RequirementsDialog
        open={reqs}
        onClose={() => setReqs(false)}
        requirements={requirements}
        onAdd={(ids) => addRequirementsToPoAction(poId, supplierId, ids)}
        addTo="to this PO"
        intro="Material and outside services jobs are waiting to have bought. Tick them and add them: one line per part (rounded up to whole buy units and the minimum order, the extra for stock), with each job’s share shown on the line. A part already on this PO gets the jobs added to its line."
      />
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
