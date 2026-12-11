"use client";

import { useActionState, useState } from "react";
import { ActionButton } from "@/components/action-button";
import { Field, FormError, SelectField, SubmitButton } from "@/components/form";
import { addJobMaterialAction, removeJobMaterialAction } from "../actions";

export type MaterialPartOption = { id: string; label: string; unit: string };

export function RemoveMaterialButton({ jobId, materialId }: { jobId: string; materialId: string }) {
  return (
    <ActionButton action={removeJobMaterialAction.bind(null, jobId, materialId)} tone="danger">Remove</ActionButton>
  );
}

/** Add a material to the job: one of the shop's parts, or anything typed in. */
export function AddMaterialForm({
  jobId, parts, steps,
}: { jobId: string; parts: MaterialPartOption[]; steps: { value: string; label: string }[] }) {
  const [state, action, pending] = useActionState(addJobMaterialAction.bind(null, jobId), undefined);
  const [source, setSource] = useState<"PART" | "TYPED">(parts.length ? "PART" : "TYPED");
  const [partId, setPartId] = useState("");
  const unit = parts.find((p) => p.id === partId)?.unit;
  const err = (k: string) => state?.fields?.[k];
  return (
    <form action={action} key={state?.ok ?? JSON.stringify(state)} className="space-y-3 rounded-lg border border-dashed border-slate-300 p-4">
      <fieldset className="flex gap-4 text-sm">
        <legend className="mb-1 font-medium">Add material</legend>
        <label className="flex items-center gap-2">
          <input type="radio" name="source" value="PART" checked={source === "PART"} onChange={() => setSource("PART")} />
          A part
        </label>
        <label className="flex items-center gap-2">
          <input type="radio" name="source" value="TYPED" checked={source === "TYPED"} onChange={() => setSource("TYPED")} />
          Type it in
        </label>
      </fieldset>
      {state?.error && !state.fields && <FormError message={state.error} />}
      {source === "PART" ? (
        <div className="grid items-end gap-3 sm:grid-cols-[3fr_1fr_1fr]">
          <SelectField
            label="Part"
            name="partId"
            value={partId}
            onChange={(e) => setPartId(e.target.value)}
            error={err("partId")}
            options={[{ value: "", label: "Choose…" }, ...parts.map((p) => ({ value: p.id, label: p.label }))]}
          />
          <Field label={`Qty per piece${unit ? ` (${unit})` : ""}`} name="quantityPer" inputMode="decimal" error={err("quantityPer")} />
          <Field label="Unit cost ($, optional)" name="unitCost" inputMode="decimal" placeholder="part's cost" error={err("unitCost")} />
        </div>
      ) : (
        <div className="grid items-end gap-3 sm:grid-cols-[3fr_1fr_1fr_1fr]">
          <Field label="Material" name="description" placeholder="e.g. 1/4 in 6061 plate" error={err("description") ?? err("partId")} />
          <Field label="Qty per piece" name="quantityPer" inputMode="decimal" error={err("quantityPer")} />
          <Field label="Unit" name="unit" placeholder="ea" error={err("unit")} />
          <Field label="Unit cost ($)" name="unitCost" inputMode="decimal" error={err("unitCost")} />
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        {steps.length > 0 && (
          <SelectField label="Used at step" name="operationId" defaultValue="" error={err("operationId")}
            options={[{ value: "", label: "First step" }, ...steps]} />
        )}
        <SelectField
          label="Issue"
          name="issueMethod"
          defaultValue=""
          error={err("issueMethod")}
          options={[
            { value: "", label: source === "PART" ? "As set on the part" : "By hand" },
            { value: "MANUAL", label: "By hand" },
            { value: "BACKFLUSH", label: "Backflush when its step is done" },
          ]}
        />
      </div>
      <div className="w-40"><SubmitButton pending={pending}>Add material</SubmitButton></div>
    </form>
  );
}
