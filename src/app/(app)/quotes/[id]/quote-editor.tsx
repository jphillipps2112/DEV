"use client";

import { useActionState } from "react";
import { ActionButton } from "@/components/action-button";
import type { QuoteStatus } from "@/generated/prisma/client";
import { Field, FormError, FormSuccess, SelectField, SubmitButton, TextAreaField } from "@/components/form";
import { formatMoney } from "@/lib/money";
import type { QuoteLineView } from "@/server/services/quotes";
import Link from "next/link";
import { FreeformLineTools } from "./add-line";
import { LineCharges } from "@/components/line-charges";
import {
  addOperationAction, addOutsideAction, addQuantityAction, removeLineAction,
  removeOperationAction, removeOutsideAction, removeQuantityAction, setOverrideAction,
  addQuoteChargeAction, removeQuoteChargeAction, updateQuoteChargeAction,
  setLineRateAction, setQuoteRateAction, setStatusAction, updateHeaderAction, updateLineCostsAction,
} from "../actions";

type Option = { value: string; label: string };

// ---------- header ----------

export function StatusButtons({ quoteId, changes }: { quoteId: string; changes: { to: QuoteStatus; label: string }[] }) {
  return (
    <div className="flex flex-wrap items-start gap-2">
      {changes.map((c) => (
        <ActionButton key={c.to} action={setStatusAction.bind(null, quoteId, c.to)} tone={c.to === "SENT" ? "primary" : "plain"}>
          {c.label}
        </ActionButton>
      ))}
    </div>
  );
}

export function HeaderForm({
  quoteId, values,
}: { quoteId: string; values: { validUntil: string; notes: string; internalNotes: string } }) {
  const [state, action, pending] = useActionState(updateHeaderAction.bind(null, quoteId), undefined);
  return (
    <form action={action} className="space-y-3">
      <FormError message={state?.error} />
      <FormSuccess message={state?.ok} />
      <div className="max-w-xs">
        <Field label="Valid until" name="validUntil" type="date" defaultValue={values.validUntil} error={state?.fields?.validUntil} />
      </div>
      <TextAreaField label="Notes for the customer (printed)" name="notes" defaultValue={values.notes} error={state?.fields?.notes} />
      <TextAreaField label="Internal notes (not printed)" name="internalNotes" defaultValue={values.internalNotes} error={state?.fields?.internalNotes} />
      <div className="w-40"><SubmitButton pending={pending}>Save notes</SubmitButton></div>
    </form>
  );
}

// ---------- billing rate ----------

/** The quote's billing rate (blank = Standard). Changing it re-prices every line that doesn't have its own. */
export function QuoteRateForm({ quoteId, current, rates }: { quoteId: string; current: string; rates: Option[] }) {
  const [state, action, pending] = useActionState(setQuoteRateAction.bind(null, quoteId), undefined);
  return (
    <form action={action} key={current} className="flex flex-wrap items-end gap-3" data-testid="quote-rate">
      <div className="w-64">
        <SelectField label="Billing rate for this quote" name="billingRateId" defaultValue={current} options={rates} />
      </div>
      <div className="w-36"><SubmitButton pending={pending}>Use this rate</SubmitButton></div>
      <FormError message={state?.error} />
      {state?.ok && <span role="status" className="pb-2 text-sm text-green-800">{state.ok}</span>}
    </form>
  );
}

function LineRateForm({ quoteId, line, rates, quoteRateName }: { quoteId: string; line: QuoteLineView; rates: Option[]; quoteRateName: string }) {
  const [state, action, pending] = useActionState(setLineRateAction.bind(null, quoteId, line.id), undefined);
  const options = [{ value: "", label: `Same as the quote (${quoteRateName})` }, ...rates];
  return (
    <form action={action} key={line.billingRate?.id ?? ""} className="flex flex-wrap items-end gap-3" data-testid="line-rate">
      <div className="w-64">
        <SelectField label="Billing rate for this line" name="billingRateId" defaultValue={line.billingRate?.id ?? ""} options={options} />
      </div>
      <div className="w-36"><SubmitButton pending={pending}>Use this rate</SubmitButton></div>
      <FormError message={state?.error} />
      {state?.ok && <span role="status" className="pb-2 text-sm text-green-800">{state.ok}</span>}
    </form>
  );
}

// ---------- one line ----------

export function LineCard({
  quoteId, line, workCenters, editable, rates, quoteRateName, chargeOptions,
}: {
  quoteId: string; line: QuoteLineView; workCenters: Option[]; editable: boolean; rates: Option[]; quoteRateName: string;
  chargeOptions: { id: string; name: string; defaultAmount: string }[];
}) {
  const number = line.part.partNumber || "No part no.";
  const label = line.part.revision ? `${number} Rev ${line.part.revision}` : number;
  return (
    <article className="space-y-5 rounded-lg border border-slate-200 bg-white p-5" data-testid="quote-line">
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="flex items-center gap-2 text-lg font-semibold">
            {line.part.id ? (
              <Link href={`/parts/${line.part.id}`} className="underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal">{label}</Link>
            ) : (
              label
            )}
            {line.freeform && <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">Quick line</span>}
          </h3>
          <p className="text-sm text-slate-600">{line.part.description}{line.part.material ? ` · ${line.part.material}` : ""}</p>
        </div>
        {editable && (
          <ActionButton action={removeLineAction.bind(null, quoteId, line.id)} tone="danger" confirmText={`Remove ${label} from this quote?`}>
            {line.freeform ? "Remove line" : "Remove part"}
          </ActionButton>
        )}
      </header>

      {editable && line.freeform && (
        <FreeformLineTools quoteId={quoteId} lineId={line.id} number={line.freeformNumber} description={line.freeformDescription} />
      )}
      {editable ? (
        <LineRateForm quoteId={quoteId} line={line} rates={rates} quoteRateName={quoteRateName} />
      ) : (
        <p className="text-sm" data-testid="line-rate">Billing rate: <strong>{line.billingRate?.name ?? quoteRateName}</strong></p>
      )}
      <LineCosts quoteId={quoteId} line={line} editable={editable} />
      <Operations quoteId={quoteId} line={line} workCenters={workCenters} editable={editable} />
      <OutsideServices quoteId={quoteId} line={line} editable={editable} />
      <Pricing quoteId={quoteId} line={line} editable={editable} />
      <LineCharges
        editable={editable}
        total={line.chargesTotal}
        options={chargeOptions}
        add={addQuoteChargeAction.bind(null, quoteId, line.id)}
        charges={line.charges.map((c) => ({
          ...c,
          update: updateQuoteChargeAction.bind(null, quoteId, c.id),
          remove: removeQuoteChargeAction.bind(null, quoteId, c.id),
        }))}
      />
    </article>
  );
}

function LineCosts({ quoteId, line, editable }: { quoteId: string; line: QuoteLineView; editable: boolean }) {
  const [state, action, pending] = useActionState(updateLineCostsAction.bind(null, quoteId, line.id), undefined);
  if (!editable) {
    return (
      <p className="text-sm">
        Material: <strong>{formatMoney(line.materialCostPerPiece)}</strong> per piece · Markup: <strong>{line.markupPercent}%</strong>
      </p>
    );
  }
  return (
    <form action={action} className="flex flex-wrap items-end gap-3">
      <div className="w-48">
        <Field label="Material cost per piece ($)" name="materialCostPerPiece" inputMode="decimal" defaultValue={line.materialCostPerPiece} error={state?.fields?.materialCostPerPiece} />
      </div>
      <div className="w-32">
        <Field label="Markup %" name="markupPercent" inputMode="decimal" defaultValue={line.markupPercent} error={state?.fields?.markupPercent} />
      </div>
      <div className="w-32"><SubmitButton pending={pending}>Update</SubmitButton></div>
      {state?.error && !state.fields && <FormError message={state.error} />}
      {state?.ok && <span role="status" className="pb-2 text-sm text-green-800">{state.ok}</span>}
    </form>
  );
}

const th = "px-3 py-2 font-medium";
const td = "px-3 py-2";

function Operations({
  quoteId, line, workCenters, editable,
}: { quoteId: string; line: QuoteLineView; workCenters: Option[]; editable: boolean }) {
  const [state, action, pending] = useActionState(addOperationAction.bind(null, quoteId, line.id), undefined);
  return (
    <section className="space-y-2">
      <h4 className="font-semibold">Routing</h4>
      {line.operations.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className={th}>Seq</th><th className={th}>Work center</th><th className={th}>Description</th>
                <th className={`${th} text-right`}>Setup hrs</th><th className={`${th} text-right`}>Run min/pc</th>
                <th className={`${th} text-right`}>Rate</th>{editable && <th className={th} />}
              </tr>
            </thead>
            <tbody>
              {line.operations.map((o) => (
                <tr key={o.id} className="border-t border-slate-100" data-testid="operation-row">
                  <td className={td}>{o.sequence}</td>
                  <td className={td}>{o.workCenter.name}</td>
                  <td className={td}>{o.description ?? "—"}</td>
                  <td className={`${td} text-right tabular-nums`}>{o.setupHours}</td>
                  <td className={`${td} text-right tabular-nums`}>{o.runMinutesPerPiece}</td>
                  <td className={`${td} text-right tabular-nums`}>{formatMoney(o.hourlyRate)}/h</td>
                  {editable && (
                    <td className={`${td} text-right`}>
                      <ActionButton action={removeOperationAction.bind(null, quoteId, o.id)} tone="danger">Remove</ActionButton>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {line.operations.length === 0 && <p className="text-sm text-slate-600">No steps yet.</p>}
      {editable && (
        workCenters.length === 0 ? (
          <p className="text-sm text-slate-600">An Admin needs to add work centers before steps can be added.</p>
        ) : (
          <form action={action} key={line.operations.length} className="grid items-end gap-3 sm:grid-cols-[2fr_2fr_1fr_1fr_auto]">
            <SelectField label="Work center" name="workCenterId" defaultValue="" error={state?.fields?.workCenterId}
              options={[{ value: "", label: "Choose…" }, ...workCenters]} />
            <Field label="Step description" name="description" placeholder="e.g. Mill op 1" error={state?.fields?.description} />
            <Field label="Setup hours" name="setupHours" inputMode="decimal" placeholder="0" error={state?.fields?.setupHours} />
            <Field label="Run min/pc" name="runMinutesPerPiece" inputMode="decimal" placeholder="0" error={state?.fields?.runMinutesPerPiece} />
            <div className="w-32"><SubmitButton pending={pending}>Add step</SubmitButton></div>
            {state?.error && !state.fields && <div className="sm:col-span-5"><FormError message={state.error} /></div>}
          </form>
        )
      )}
    </section>
  );
}

function OutsideServices({ quoteId, line, editable }: { quoteId: string; line: QuoteLineView; editable: boolean }) {
  const [state, action, pending] = useActionState(addOutsideAction.bind(null, quoteId, line.id), undefined);
  if (!editable && line.outside.length === 0) return null;
  return (
    <section className="space-y-2">
      <h4 className="font-semibold">Outside services</h4>
      {line.outside.length > 0 && (
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50 text-slate-600">
            <tr>
              <th className={th}>Service</th><th className={th}>Vendor</th>
              <th className={`${th} text-right`}>Per piece</th><th className={`${th} text-right`}>Lot charge</th>
              {editable && <th className={th} />}
            </tr>
          </thead>
          <tbody>
            {line.outside.map((o) => (
              <tr key={o.id} className="border-t border-slate-100" data-testid="outside-row">
                <td className={td}>{o.description}</td>
                <td className={td}>{o.vendor ?? "—"}</td>
                <td className={`${td} text-right tabular-nums`}>${o.costPerPiece}</td>
                <td className={`${td} text-right tabular-nums`}>{formatMoney(o.lotCharge)}</td>
                {editable && (
                  <td className={`${td} text-right`}>
                    <ActionButton action={removeOutsideAction.bind(null, quoteId, o.id)} tone="danger">Remove</ActionButton>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {editable && (
        <form action={action} key={line.outside.length} className="grid items-end gap-3 sm:grid-cols-[2fr_2fr_1fr_1fr_auto]">
          <Field label="Service" name="description" placeholder="e.g. Anodize black" error={state?.fields?.description} />
          <Field label="Vendor" name="vendor" error={state?.fields?.vendor} />
          <Field label="Cost per piece ($)" name="costPerPiece" inputMode="decimal" placeholder="0" error={state?.fields?.costPerPiece} />
          <Field label="Lot charge ($)" name="lotCharge" inputMode="decimal" placeholder="0" error={state?.fields?.lotCharge} />
          <div className="w-36"><SubmitButton pending={pending}>Add service</SubmitButton></div>
          {state?.error && !state.fields && <div className="sm:col-span-5"><FormError message={state.error} /></div>}
        </form>
      )}
    </section>
  );
}

function OverrideForm({ quoteId, q }: { quoteId: string; q: QuoteLineView["quantities"][number] }) {
  const [state, action, pending] = useActionState(setOverrideAction.bind(null, quoteId, q.id), undefined);
  return (
    <form action={action} className="flex items-center justify-end gap-1">
      <input
        name="unitPriceOverride"
        defaultValue={q.unitPriceOverride ?? ""}
        placeholder="auto"
        inputMode="decimal"
        aria-label={`Price override for quantity ${q.quantity}`}
        className="w-24 rounded-md border border-slate-300 px-2 py-1 text-right"
      />
      <button disabled={pending} className="rounded-md border border-slate-300 px-2 py-1 text-xs hover:bg-slate-100">Set</button>
      {(state?.error || state?.fields) && (
        <span role="alert" className="text-xs text-red-700">{state.error ?? Object.values(state.fields ?? {})[0]}</span>
      )}
    </form>
  );
}

function Pricing({ quoteId, line, editable }: { quoteId: string; line: QuoteLineView; editable: boolean }) {
  const [state, action, pending] = useActionState(addQuantityAction.bind(null, quoteId, line.id), undefined);
  return (
    <section className="space-y-2">
      <h4 className="font-semibold">Quantities &amp; pricing</h4>
      {line.quantities.length === 0 ? (
        <p className="text-sm text-slate-600">Add the quantities the customer asked for to see prices.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-right text-slate-600">
              <tr>
                <th className={th}>Qty</th><th className={th}>Material</th><th className={th}>Setup</th><th className={th}>Run</th>
                <th className={th}>Outside</th><th className={th}>Cost</th><th className={th}>Unit price</th>
                <th className={th}>Total</th><th className={th}>Margin</th>
                {editable && <th className={th}>Price override</th>}{editable && <th className={th} />}
              </tr>
            </thead>
            <tbody className="text-right tabular-nums">
              {line.quantities.map((q) => (
                <tr key={q.id} className="border-t border-slate-100" data-testid="price-row">
                  <td className={`${td} font-medium`}>{q.quantity.toLocaleString("en-US")}</td>
                  <td className={td}>{formatMoney(q.price.material)}</td>
                  <td className={td}>{formatMoney(q.price.setup)}</td>
                  <td className={td}>{formatMoney(q.price.run)}</td>
                  <td className={td}>{formatMoney(q.price.outside)}</td>
                  <td className={td}>{formatMoney(q.price.cost)}</td>
                  <td className={`${td} font-semibold`}>
                    {formatMoney(q.price.unitPrice)}
                    {q.price.overridden && <span className="block text-xs font-normal text-slate-500">calc. {formatMoney(q.price.calculatedUnitPrice)}</span>}
                  </td>
                  <td className={`${td} font-semibold`}>{formatMoney(q.price.total)}</td>
                  <td className={`${td} ${q.price.marginPercent && Number(q.price.marginPercent) < 0 ? "text-red-700" : ""}`}>
                    {q.price.marginPercent === null ? "—" : `${q.price.marginPercent}%`}
                  </td>
                  {editable && <td className={td}><OverrideForm quoteId={quoteId} q={q} /></td>}
                  {editable && (
                    <td className={td}>
                      <ActionButton action={removeQuantityAction.bind(null, quoteId, q.id)} tone="danger">Remove</ActionButton>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editable && (
        <form action={action} key={line.quantities.length} className="flex flex-wrap items-end gap-3">
          <div className="w-36">
            <Field label="Add quantity" name="quantity" inputMode="numeric" placeholder="e.g. 25" error={state?.fields?.quantity} />
          </div>
          <div className="w-44">
            <Field
              label="Unit price ($)"
              name="unitPriceOverride"
              inputMode="decimal"
              placeholder={line.freeform ? "type the price" : "auto (from costs)"}
              error={state?.fields?.unitPriceOverride}
            />
          </div>
          <div className="w-40"><SubmitButton pending={pending}>Add quantity</SubmitButton></div>
          {state?.error && !state.fields && <FormError message={state.error} />}
        </form>
      )}
    </section>
  );
}
