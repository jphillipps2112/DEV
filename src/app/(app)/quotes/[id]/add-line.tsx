"use client";

import { useActionState } from "react";
import { CheckboxField, Field, FormError, FormSuccess, SubmitButton } from "@/components/form";
import { saveLineAsPartAction, updateFreeformLineAction } from "../actions";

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
