"use client";

import { useActionState } from "react";
import { CheckboxField, Field, FormError, FormSuccess, SubmitButton } from "@/components/form";
import { saveJobAsPartAction, updateFreeformJobAction } from "../actions";

/** For a quick (freeform) job: edit what it's for, or turn it into a part record. */
export function FreeformJobTools({
  jobId, number, description, canEdit,
}: { jobId: string; number: string; description: string; canEdit: boolean }) {
  const [editState, editAction, editPending] = useActionState(updateFreeformJobAction.bind(null, jobId), undefined);
  const [saveState, saveAction, savePending] = useActionState(saveJobAsPartAction.bind(null, jobId), undefined);
  return (
    <div className="grid gap-3 md:grid-cols-2" data-testid="freeform-job-tools">
      {canEdit && (
        <details className="rounded-md border border-slate-200 bg-white p-3">
          <summary className="cursor-pointer text-sm font-medium">Edit part number / description</summary>
          <form action={editAction} className="mt-3 space-y-3">
            <FormError message={editState?.fields ? undefined : editState?.error} />
            <FormSuccess message={editState?.ok} />
            <Field label="Customer part number" name="freeformNumber" defaultValue={number} error={editState?.fields?.freeformNumber} />
            <Field label="What is being made" name="freeformDescription" defaultValue={description} error={editState?.fields?.freeformDescription} />
            <div className="w-32"><SubmitButton pending={editPending}>Save</SubmitButton></div>
          </form>
        </details>
      )}
      <details className="rounded-md border border-slate-200 bg-white p-3">
        <summary className="cursor-pointer text-sm font-medium">Save as a part</summary>
        <form action={saveAction} className="mt-3 space-y-3">
          <p className="text-sm text-steel">
            Makes a part record for repeat orders. This job’s steps become the part’s routing; add its bill of materials on
            the part page.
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
