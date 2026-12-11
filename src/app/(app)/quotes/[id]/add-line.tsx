"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { CheckboxField, Field, FormError, FormSuccess, SelectField, SubmitButton } from "@/components/form";
import { addFreeformLineAction, addLineAction, saveLineAsPartAction, updateFreeformLineAction } from "../actions";

type Option = { value: string; label: string };
type Mode = "part" | "freeform" | "new";

const link = "text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal";

/** Add to a quote: an existing part, a quick freeform line, or a brand-new part. */
export function AddLineForm({ quoteId, customerId, parts }: { quoteId: string; customerId: string; parts: Option[] }) {
  const [mode, setMode] = useState<Mode>(parts.length ? "part" : "freeform");
  return (
    <div className="space-y-3 rounded-lg border border-dashed border-slate-300 bg-white p-4" data-testid="add-line">
      <fieldset className="flex flex-wrap gap-4 text-sm">
        <legend className="mb-1 font-medium">Add to this quote</legend>
        {(
          [
            ["part", "Existing part"],
            ["freeform", "Quick line (no part record)"],
            ["new", "New part"],
          ] as const
        ).map(([v, label]) => (
          <label key={v} className="flex items-center gap-2">
            <input type="radio" name="addMode" checked={mode === v} onChange={() => setMode(v)} />
            {label}
          </label>
        ))}
      </fieldset>
      {mode === "part" && <ExistingPartForm quoteId={quoteId} parts={parts} />}
      {mode === "freeform" && <FreeformForm quoteId={quoteId} />}
      {mode === "new" && (
        <p className="text-sm">
          Set up the part with its routing and bill of materials, then add it to this quote from the part page.{" "}
          <Link href={`/parts/new?customer=${customerId}&quote=${quoteId}`} className={link}>
            Create a new part
          </Link>
        </p>
      )}
    </div>
  );
}

function ExistingPartForm({ quoteId, parts }: { quoteId: string; parts: Option[] }) {
  const [state, action, pending] = useActionState(addLineAction.bind(null, quoteId), undefined);
  if (parts.length === 0) return <p className="text-sm text-steel">This customer has no parts yet. Use a quick line or create a new part.</p>;
  return (
    <form action={action} className="space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-72 flex-1">
          <SelectField
            label="Part"
            name="partId"
            defaultValue=""
            error={state?.fields?.partId ?? (state?.fields ? undefined : state?.error)}
            options={[{ value: "", label: "Choose a part…" }, ...parts]}
          />
        </div>
        <div className="w-40"><SubmitButton pending={pending}>Add part</SubmitButton></div>
      </div>
      <CheckboxField
        name="copyStructure"
        defaultChecked
        label="Copy the part’s routing and material cost (from its bill of materials)"
      />
    </form>
  );
}

function FreeformForm({ quoteId }: { quoteId: string }) {
  const [state, action, pending] = useActionState(addFreeformLineAction.bind(null, quoteId), undefined);
  return (
    <form action={action} key={state?.ok ?? JSON.stringify(state)} className="space-y-3">
      <p className="text-sm text-steel">
        For a quick price: no work centers or bill of materials needed. Add quantities and type the price. If it’s won,
        add the steps on the job, or save it as a part.
      </p>
      {state?.error && !state.fields && <FormError message={state.error} />}
      <div className="grid items-end gap-3 sm:grid-cols-[1fr_2fr_auto]">
        <Field label="Customer part number" name="freeformNumber" placeholder="optional" error={state?.fields?.freeformNumber} />
        <Field label="What is being made" name="freeformDescription" placeholder="e.g. Bracket per sketch, 1/4 in steel" error={state?.fields?.freeformDescription} />
        <div className="w-40"><SubmitButton pending={pending}>Add line</SubmitButton></div>
      </div>
    </form>
  );
}

/** Edit a freeform line's number/description, or turn it into a part record. Draft quotes only. */
export function FreeformLineTools({
  quoteId, lineId, number, description,
}: { quoteId: string; lineId: string; number: string; description: string }) {
  const [editState, editAction, editPending] = useActionState(updateFreeformLineAction.bind(null, quoteId, lineId), undefined);
  const [saveState, saveAction, savePending] = useActionState(saveLineAsPartAction.bind(null, quoteId, lineId), undefined);
  return (
    <div className="grid gap-3 md:grid-cols-2">
      <details className="rounded-md border border-slate-200 p-3">
        <summary className="cursor-pointer text-sm font-medium">Edit line</summary>
        <form action={editAction} className="mt-3 space-y-3">
          <FormError message={editState?.fields ? undefined : editState?.error} />
          <FormSuccess message={editState?.ok} />
          <Field label="Customer part number" name="freeformNumber" defaultValue={number} error={editState?.fields?.freeformNumber} />
          <Field label="What is being made" name="freeformDescription" defaultValue={description} error={editState?.fields?.freeformDescription} />
          <div className="w-32"><SubmitButton pending={editPending}>Save line</SubmitButton></div>
        </form>
      </details>
      <details className="rounded-md border border-slate-200 p-3">
        <summary className="cursor-pointer text-sm font-medium">Save as a part</summary>
        <form action={saveAction} className="mt-3 space-y-3">
          <p className="text-sm text-steel">
            Makes a part record from this line. Its steps and outside services become the part’s routing; add the bill of
            materials on the part page.
          </p>
          <FormError message={saveState?.fields ? undefined : saveState?.error} />
          <div className="grid gap-3 sm:grid-cols-[2fr_1fr]">
            <Field label="Part number" name="partNumber" defaultValue={number} required error={saveState?.fields?.partNumber} />
            <Field label="Revision" name="revision" error={saveState?.fields?.revision} />
          </div>
          <Field label="Description" name="description" defaultValue={description} required error={saveState?.fields?.description} />
          <CheckboxField name="shopPart" label="Shop part (no customer; usable for any customer)" />
          <div className="w-40"><SubmitButton pending={savePending}>Save as part</SubmitButton></div>
        </form>
      </details>
    </div>
  );
}
