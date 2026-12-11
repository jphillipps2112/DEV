"use client";

import { useActionState, useState } from "react";
import { Field, FormError, FormSuccess, SelectField, SubmitButton, TextAreaField, type FormState } from "@/components/form";
import { UNITS } from "@/lib/units";

export type PartValues = {
  type?: "MANUFACTURED" | "PURCHASED";
  customerId?: string | null;
  partNumber?: string;
  revision?: string;
  description?: string;
  productClassId?: string | null;
  notes?: string | null;
  stockUnit?: string;
  buyUnit?: string | null;
  buyToStockFactor?: string | null;
  minOrderQty?: string | null;
  makeLotQty?: string | null;
  reorderPoint?: string | null;
  unitCost?: string | null;
  issueMethod?: "MANUAL" | "BACKFLUSH";
};

const unitOptions = UNITS.map((u) => ({ value: u.code, label: u.label }));

export function PartForm({
  action,
  customers,
  productClasses,
  values = {},
  submitLabel,
  hidden = {},
}: {
  action: (prev: FormState, fd: FormData) => Promise<FormState>;
  customers: { id: string; name: string }[];
  /** The company's product classes in use (plus the part's own, even if it was switched off). */
  productClasses: { id: string; name: string }[];
  values?: PartValues;
  submitLabel: string;
  /** Extra fields passed through, e.g. the quote to return to. */
  hidden?: Record<string, string>;
}) {
  const [state, formAction, pending] = useActionState(action, undefined);
  const [type, setType] = useState(values.type ?? "MANUFACTURED");
  const [stockUnit, setStockUnit] = useState(values.stockUnit ?? "ea");
  const [buyUnit, setBuyUnit] = useState(values.buyUnit ?? "");
  const err = (k: string) => state?.fields?.[k];
  const purchased = type === "PURCHASED";
  const buyDiffers = purchased && buyUnit !== "" && buyUnit !== stockUnit;
  return (
    <form action={formAction} className="space-y-4">
      <FormError message={state?.error} />
      <FormSuccess message={state?.ok} />
      {Object.entries(hidden).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      <fieldset>
        <legend className="mb-1 text-sm font-medium">Part type</legend>
        <div className="flex flex-wrap gap-4 text-sm">
          {(
            [
              ["MANUFACTURED", "Manufactured", "usually made in your shop; can also be bought"],
              ["PURCHASED", "Purchased", "usually bought in: bar stock, sheet, hardware; can also be made"],
            ] as const
          ).map(([v, label, hint]) => (
            <label key={v} className="flex items-center gap-2">
              <input type="radio" name="type" value={v} checked={type === v} onChange={() => setType(v)} />
              <span>
                {label} <span className="text-steel">({hint})</span>
              </span>
            </label>
          ))}
        </div>
        {err("type") && <p className="mt-1 text-sm text-red-700">{err("type")}</p>}
      </fieldset>
      {!purchased && (
        <SelectField
          label="Customer"
          name="customerId"
          defaultValue={values.customerId ?? ""}
          error={err("customerId")}
          options={[
            { value: "", label: "No customer (shop's own part)" },
            ...customers.map((c) => ({ value: c.id, label: c.name })),
          ]}
        />
      )}
      <div className="grid gap-4 sm:grid-cols-[2fr_1fr]">
        <Field label="Part number" name="partNumber" required defaultValue={values.partNumber ?? ""} error={err("partNumber")} />
        <Field label="Revision" name="revision" placeholder="e.g. A" defaultValue={values.revision ?? ""} error={err("revision")} />
      </div>
      <Field label="Description" name="description" required defaultValue={values.description ?? ""} error={err("description")} />
      <div>
        <SelectField
          label="Product class"
          name="productClassId"
          defaultValue={values.productClassId ?? ""}
          error={err("productClassId")}
          options={[{ value: "", label: "No class" }, ...productClasses.map((c) => ({ value: c.id, label: c.name }))]}
        />
        <p className="mt-1 text-xs text-steel">
          Groups parts for filters and reports. The list is kept under{" "}
          <a href="/settings/product-classes" className="underline">Setup → Product classes</a>.
        </p>
      </div>

      <fieldset className="space-y-4 rounded-md border border-slate-200 p-4">
        <legend className="px-1 text-sm font-medium">Units and quantities</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField
            label="Stock unit"
            name="stockUnit"
            value={stockUnit}
            onChange={(e) => setStockUnit(e.target.value)}
            error={err("stockUnit")}
            options={unitOptions}
          />
          <Field
            label="Reorder point"
            name="reorderPoint"
            inputMode="decimal"
            placeholder={`in ${stockUnit}`}
            defaultValue={values.reorderPoint ?? ""}
            error={err("reorderPoint")}
          />
          <div className="sm:col-span-2">
            <SelectField
              label="Taking it out of stock for jobs"
              name="issueMethod"
              defaultValue={values.issueMethod ?? "MANUAL"}
              error={err("issueMethod")}
              options={[
                { value: "MANUAL", label: "Issue by hand (someone records what was pulled)" },
                { value: "BACKFLUSH", label: "Backflush (used up automatically when its step is done)" },
              ]}
            />
          </div>
        </div>
        {purchased ? (
          <>
            <div className="grid gap-4 sm:grid-cols-2">
              <SelectField
                label="Buy unit"
                name="buyUnit"
                value={buyUnit}
                onChange={(e) => setBuyUnit(e.target.value)}
                error={err("buyUnit")}
                options={[{ value: "", label: "Same as stock unit" }, ...unitOptions]}
              />
              {buyDiffers && (
                <Field
                  label={`${stockUnit} per ${buyUnit}`}
                  name="buyToStockFactor"
                  inputMode="decimal"
                  placeholder={`e.g. 1 ${buyUnit} = 144 ${stockUnit}`}
                  defaultValue={values.buyToStockFactor && values.buyToStockFactor !== "1" ? values.buyToStockFactor : ""}
                  error={err("buyToStockFactor")}
                />
              )}
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field
                label="Minimum order quantity"
                name="minOrderQty"
                inputMode="decimal"
                placeholder={`in ${buyDiffers ? buyUnit : stockUnit}`}
                defaultValue={values.minOrderQty ?? ""}
                error={err("minOrderQty")}
              />
              <Field
                label={`Cost per ${buyDiffers ? buyUnit : stockUnit} ($)`}
                name="unitCost"
                inputMode="decimal"
                defaultValue={values.unitCost ?? ""}
                error={err("unitCost")}
              />
            </div>
          </>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label="Standard make quantity"
              name="makeLotQty"
              inputMode="decimal"
              placeholder="usual lot size"
              defaultValue={values.makeLotQty ?? ""}
              error={err("makeLotQty")}
            />
          </div>
        )}
      </fieldset>

      <TextAreaField label="Notes" name="notes" defaultValue={values.notes ?? ""} error={err("notes")} />
      <div className="max-w-xs">
        <SubmitButton pending={pending}>{submitLabel}</SubmitButton>
      </div>
    </form>
  );
}

export function RevisionForm({ action }: { action: (prev: FormState, fd: FormData) => Promise<FormState> }) {
  const [state, formAction, pending] = useActionState(action, undefined);
  return (
    <form action={formAction} className="space-y-3 rounded-lg border border-slate-200 bg-white p-4">
      <p className="text-sm text-slate-600">
        New drawing or spec? Start a new revision. It copies these details, the routing, bill of materials and picture, and
        starts as a <strong>draft</strong>: change what’s needed, then click “Make active”. Until then the current revision
        stays in use.
      </p>
      <FormError message={state?.error} />
      <div className="w-32">
        <Field label="New revision" name="revision" required error={state?.fields?.revision} />
      </div>
      <TextAreaField label="What changed" name="revisionNote" rows={2} error={state?.fields?.revisionNote} />
      <div className="w-48"><SubmitButton pending={pending}>Create revision</SubmitButton></div>
    </form>
  );
}
