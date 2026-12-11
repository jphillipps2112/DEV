"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { ActionButton } from "@/components/action-button";
import type { QuoteStatus } from "@/generated/prisma/client";
import { formatMoney, priceText } from "@/lib/money";
import type { QuoteLineView } from "@/server/services/quotes";
import { FreeformLineTools } from "./add-line";
import { PricingWorksheetButton } from "./pricing-worksheet";
import { LineCharges } from "@/components/line-charges";
import { StepAddCells } from "@/components/step-add-cells";
import { AddInput, AddRow, AddSelect, CellInput, CellSelect, EditableRow, GridSection, LineGrid } from "@/components/line-grid";
import {
  addQuantityAction, addQuoteStepAction, addQuoteLineAction, removeLineAction,
  removeOperationAction, removeOutsideAction, removeQuantityAction, setOverrideAction,
  addQuoteChargeAction, removeQuoteChargeAction, updateQuoteChargeAction,
  setStatusAction, updateLineRowAction, updateOperationAction, updateOutsideAction,
  addQuoteMaterialAction, copyPartMaterialsAction, dropQuoteMaterialAction, updateQuoteMaterialAction,
} from "../actions";

type Option = { value: string; label: string };
/** A part that can go on a line's materials list (bought-in first). */
export type MaterialPartOption = { id: string; label: string; unit: string };
const link = "text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal";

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

// ---------- the lines grid ----------

export const QUOTE_LINE_COLUMNS = [
  { label: "#" }, { label: "Item" }, { label: "Billing rate" }, { label: "Material $/pc", right: true }, { label: "Pricing" },
  { label: "Steps" }, { label: "Prices" }, { label: "Charges", right: true }, { label: "" },
];

/** One quote line: a grid row (rate, material, pricing worksheet button) with its steps, services, quantities and charges underneath. */
export function QuoteLineRow({
  quoteId, line, number, workCenters, editable, rates, quoteRateName, chargeOptions, note, materialParts,
}: {
  quoteId: string; line: QuoteLineView; number: number; workCenters: Option[]; editable: boolean; rates: Option[]; quoteRateName: string;
  materialParts: MaterialPartOption[];
  chargeOptions: { id: string; name: string; defaultAmount: string }[];
  /** e.g. "Rev B is now the active revision". */
  note?: ReactNode;
}) {
  const partNo = line.part.partNumber || "No part no.";
  const label = line.part.revision ? `${partNo} Rev ${line.part.revision}` : partNo;
  const rateOptions = [{ value: "", label: `Same as the quote (${quoteRateName})` }, ...rates];
  const detail = (
    <div className="space-y-3 border-l-4 border-safety/70 pl-3">
      {editable && line.freeform && (
        <FreeformLineTools quoteId={quoteId} lineId={line.id} number={line.freeformNumber} description={line.freeformDescription} />
      )}
      <Pricing quoteId={quoteId} line={line} editable={editable} />
      <Routing quoteId={quoteId} line={line} workCenters={workCenters} editable={editable} />
      <Materials quoteId={quoteId} line={line} parts={materialParts} editable={editable} />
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
    </div>
  );
  return (
    <EditableRow
      testId="quote-line"
      colSpan={QUOTE_LINE_COLUMNS.length}
      action={editable ? updateLineRowAction.bind(null, quoteId, line.id) : undefined}
      detail={detail}
      detailOpen={editable}
      detailLabel="Line details"
      className="border-b-[6px] border-b-charcoal/70"
      rowClassName="bg-slate-100"
      actions={editable ? (
        <ActionButton action={removeLineAction.bind(null, quoteId, line.id)} tone="danger" confirmText={`Remove ${label} from this quote?`}>Remove</ActionButton>
      ) : undefined}
      cells={
        <>
          <td className="px-2 py-1.5">
            <span className="whitespace-nowrap rounded bg-charcoal px-2 py-0.5 text-xs font-semibold text-offwhite" data-testid="line-number">Line {number}</span>
          </td>
          <td className="min-w-44 px-2 py-1.5">
            <div className="flex items-center gap-2 font-medium">
              {line.part.id ? <Link href={`/parts/${line.part.id}`} className={link}>{label}</Link> : label}
              {line.freeform && <span className="rounded bg-slate-100 px-1.5 py-0.5 text-xs font-medium text-slate-700">Quick line</span>}
            </div>
            <div className="text-xs text-slate-600">{line.part.description}{line.part.productClass ? ` · ${line.part.productClass}` : ""}</div>
            {note}
          </td>
          <td className="px-2 py-1.5" data-testid="line-rate">
            {editable
              ? <CellSelect label="Billing rate for this line" name="billingRateId" defaultValue={line.billingRate?.id ?? ""} options={rateOptions} className="min-w-40 max-w-56" />
              : (line.billingRate?.name ?? quoteRateName)}
          </td>
          <td className="px-2 py-1.5 text-right" data-testid="line-material">
            {line.materialFromList ? (
              <>{formatMoney(line.materialCostPerPiece)}<span className="block text-xs text-steel">from materials</span></>
            ) : editable
              ? <CellInput label="Material cost per piece ($)" name="materialCostPerPiece" inputMode="decimal" defaultValue={line.materialCostPerPiece} className="w-24 text-right" />
              : formatMoney(line.materialCostPerPiece)}
          </td>
          <td className="px-2 py-1.5" data-testid="line-pricing">
            <PricingWorksheetButton
              quoteId={quoteId}
              lineId={line.id}
              number={number}
              lineLabel={`Line ${number} · ${label}${line.part.description ? ` · ${line.part.description}` : ""}`}
              editable={editable}
              rateName={line.billingRate?.name ?? quoteRateName}
              pricingMethod={line.pricingMethod}
              markups={line.markups}
            />
          </td>
          <td className="px-2 py-1.5 text-xs text-slate-700">
            {line.operations.length} in-house{line.outside.length > 0 ? ` · ${line.outside.length} outside` : ""}
          </td>
          <td className="px-2 py-1.5 text-xs" data-testid="line-prices">
            {line.quantities.length === 0
              ? <span className="text-steel">No quantities yet</span>
              : line.quantities.map((q) => <div key={q.id}>{q.quantity.toLocaleString("en-US")} @ <strong>{formatMoney(q.price.unitPrice)}</strong></div>)}
          </td>
          <td className="px-2 py-1.5 text-right">{line.charges.length ? formatMoney(line.chargesTotal) : "—"}</td>
        </>
      }
    />
  );
}

/** In-house steps and outside services in one grid, in step order (like the part master's routing). */
function Routing({ quoteId, line, workCenters, editable }: { quoteId: string; line: QuoteLineView; workCenters: Option[]; editable: boolean }) {
  const columns = [
    { label: "Seq" }, { label: "Where" }, { label: "Description" }, { label: "Setup hrs", right: true }, { label: "Run min/pc", right: true },
    { label: "Outside $/pc", right: true }, { label: "Lot charge $", right: true }, { label: "" },
  ];
  const steps = [
    ...line.operations.map((o) => ({ kind: "in" as const, seq: o.sequence, o })),
    ...line.outside.map((o) => ({ kind: "out" as const, seq: o.sequence, o })),
  ].sort((a, b) => a.seq - b.seq);
  if (!editable && steps.length === 0) return null;
  const n = steps.length;
  const summary = n === 0 ? "no steps yet"
    : `${line.operations.length} in-house${line.outside.length ? ` · ${line.outside.length} outside` : ""}`;
  const r = "px-2 py-1.5 text-right tabular-nums";
  return (
    <GridSection title="Routing" testId="routing-section" summary={summary}>
      <LineGrid columns={columns}>
        {steps.map((s) => s.kind === "in" ? (
          <EditableRow
            key={s.o.id}
            testId="operation-row"
            colSpan={columns.length}
            action={editable ? updateOperationAction.bind(null, quoteId, s.o.id) : undefined}
            actions={editable ? <ActionButton action={removeOperationAction.bind(null, quoteId, s.o.id)} tone="danger">Remove</ActionButton> : undefined}
            cells={
              <>
                <td className="px-2 py-1.5 text-steel">{s.o.sequence}</td>
                <td className="px-2 py-1.5">{s.o.workCenter.name}<span className="block text-xs text-steel">{formatMoney(s.o.hourlyRate)}/h</span></td>
                <td className="px-2 py-1.5">{editable ? <CellInput label="Step description" name="description" defaultValue={s.o.description ?? ""} /> : (s.o.description ?? "—")}</td>
                <td className={r}>{editable ? <CellInput label="Setup hours" name="setupHours" inputMode="decimal" defaultValue={s.o.setupHours} className="w-20 text-right" /> : s.o.setupHours}</td>
                <td className={r}>{editable ? <CellInput label="Run min/pc" name="runMinutesPerPiece" inputMode="decimal" defaultValue={s.o.runMinutesPerPiece} className="w-20 text-right" /> : s.o.runMinutesPerPiece}</td>
                <td className={`${r} text-slate-400`}>—</td>
                <td className={`${r} text-slate-400`}>—</td>
              </>
            }
          />
        ) : (
          <EditableRow
            key={s.o.id}
            testId="outside-row"
            colSpan={columns.length}
            action={editable ? updateOutsideAction.bind(null, quoteId, s.o.id) : undefined}
            actions={editable ? <ActionButton action={removeOutsideAction.bind(null, quoteId, s.o.id)} tone="danger">Remove</ActionButton> : undefined}
            cells={
              <>
                <td className="px-2 py-1.5 text-steel">{s.o.sequence}</td>
                <td className="px-2 py-1.5">
                  Outside{editable ? <CellInput label="Vendor" name="vendor" defaultValue={s.o.vendor ?? ""} placeholder="Vendor" className="mt-0.5" /> : s.o.vendor ? `: ${s.o.vendor}` : ""}
                </td>
                <td className="px-2 py-1.5">{editable ? <CellInput label="Service" name="description" defaultValue={s.o.description} /> : s.o.description}</td>
                <td className={`${r} text-slate-400`}>—</td>
                <td className={`${r} text-slate-400`}>—</td>
                <td className={r}>{editable ? <CellInput label="Cost per piece ($)" name="costPerPiece" inputMode="decimal" defaultValue={priceText(s.o.costPerPiece)} className="w-24 text-right" /> : `$${priceText(s.o.costPerPiece)}`}</td>
                <td className={r}>{editable ? <CellInput label="Lot charge ($)" name="lotCharge" inputMode="decimal" defaultValue={s.o.lotCharge} className="w-24 text-right" /> : formatMoney(s.o.lotCharge)}</td>
              </>
            }
          />
        ))}
        {!editable ? (
          steps.length === 0 && (
            <tbody><tr><td colSpan={columns.length} className="px-3 py-2 text-sm text-slate-600">No steps.</td></tr></tbody>
          )
        ) : (
          <AddRow
            action={addQuoteStepAction.bind(null, quoteId, line.id)}
            button="Add step"
            testId="add-step"
            note={workCenters.length === 0 ? "An Admin needs to add work centers before in-house steps can be added; outside services can be added now." : undefined}
            cells={(formId) => <StepAddCells formId={formId} workCenters={workCenters} costNames={{ perPiece: "costPerPiece", lot: "lotCharge" }} />}
          />
        )}
      </LineGrid>
    </GridSection>
  );
}

const TYPED = "__typed";

/** The line's own materials list (copied from the part's BOM at every level, or typed in); its total is the material $/pc. */
function Materials({ quoteId, line, parts, editable }: { quoteId: string; line: QuoteLineView; parts: MaterialPartOption[]; editable: boolean }) {
  const columns = [
    { label: "Material" }, { label: "Goes into" }, { label: "Qty per piece", right: true }, { label: "Unit" },
    { label: "Unit cost $", right: true }, { label: "Cost/pc $", right: true }, { label: "" },
  ];
  const rows = line.materials;
  if (!editable && rows.length === 0) return null;
  const noCost = rows.filter((m) => m.unitCost === null).length;
  const summary = rows.length === 0
    ? (line.materialsListed ? "none" : `none listed · material typed as ${formatMoney(line.materialCostPerPiece)}/pc`)
    : `${rows.length} · ${formatMoney(line.materialCostPerPiece)}/pc${noCost ? ` · ${noCost} without a cost` : ""}`;
  const r = "px-2 py-1.5 text-right tabular-nums";
  return (
    <GridSection title="Materials" testId="materials-section" summary={summary}>
      <LineGrid columns={columns}>
        {rows.map((m) => (
          <EditableRow
            key={m.id}
            testId="quote-material-row"
            colSpan={columns.length}
            action={editable ? updateQuoteMaterialAction.bind(null, quoteId, m.id) : undefined}
            actions={editable ? <ActionButton action={dropQuoteMaterialAction.bind(null, quoteId, m.id)} tone="danger">Remove</ActionButton> : undefined}
            cells={
              <>
                <td className="px-2 py-1.5">
                  {editable && m.partId === null
                    ? <CellInput label="Material" name="description" defaultValue={m.description} />
                    : m.description}
                </td>
                <td className="px-2 py-1.5 text-xs text-slate-600">{m.forPart ?? "This part"}</td>
                <td className={r}>
                  {editable
                    ? <CellInput label={`Quantity per piece for ${m.description}`} name="quantityPer" inputMode="decimal" defaultValue={m.quantityPer} className="w-24 text-right" />
                    : m.quantityPer}
                </td>
                <td className="px-2 py-1.5">
                  {editable && m.partId === null ? <CellInput label="Unit" name="unit" defaultValue={m.unit} className="w-16" /> : m.unit}
                </td>
                <td className={r}>
                  {editable
                    ? <CellInput label={`Unit cost for ${m.description}`} name="unitCost" inputMode="decimal" defaultValue={m.unitCost ?? ""} placeholder="no cost" className="w-24 text-right" />
                    : m.unitCost === null ? "—" : `$${m.unitCost}`}
                </td>
                <td className={r}>
                  {m.costPerPiece === null ? <span className="text-xs font-medium text-amber-800">No cost yet</span> : `$${priceText(m.costPerPiece)}`}
                </td>
              </>
            }
          />
        ))}
        {rows.length > 1 && (
          <tbody>
            <tr className="bg-slate-50 font-semibold" data-testid="materials-total">
              <td className="px-2 py-1.5" colSpan={5}>Material per piece</td>
              <td className={r}>{formatMoney(line.materialCostPerPiece)}</td>
              <td />
            </tr>
          </tbody>
        )}
        {!editable ? null : (
          <AddRow
            action={addQuoteMaterialAction.bind(null, quoteId, line.id)}
            button="Add material"
            testId="add-quote-material"
            note={
              <span className="flex flex-wrap items-center gap-2">
                Changes here stay on this quote; the part master doesn&apos;t change.
                {line.part.id && (
                  <ActionButton action={copyPartMaterialsAction.bind(null, quoteId, line.id)}
                    confirmText={rows.length ? "Replace this line's materials with the part's current bill of materials?" : undefined}>
                    {rows.length ? "Copy again from the part master" : "Copy from the part master"}
                  </ActionButton>
                )}
              </span>
            }
            cells={(formId) => <MaterialAddCells formId={formId} parts={parts} />}
          />
        )}
      </LineGrid>
    </GridSection>
  );
}

function MaterialAddCells({ formId, parts }: { formId: string; parts: MaterialPartOption[] }) {
  const [pick, setPick] = useState(parts.length ? "" : TYPED);
  const typed = pick === TYPED;
  const unit = parts.find((p) => p.id === pick)?.unit;
  return (
    <>
      <td className="px-2 py-1.5" colSpan={2}>
        <div className="space-y-1">
          <AddSelect label="Material part" value={pick} onChange={(e) => setPick(e.target.value)}
            options={[{ value: "", label: "Choose a part…" }, ...parts.map((p) => ({ value: p.id, label: p.label })), { value: TYPED, label: "Something else (type it in)" }]} />
          <input type="hidden" form={formId} name="partId" value={typed ? "" : pick} />
          {typed && <AddInput label="Material description" name="description" placeholder="e.g. 1 in 1018 CRS bar" />}
        </div>
      </td>
      <td className="px-2 py-1.5"><AddInput label="Qty per piece" name="quantityPer" inputMode="decimal" placeholder="0" className="w-24 text-right" /></td>
      <td className="px-2 py-1.5">
        {typed ? <AddInput label="Material unit" name="unit" placeholder="ea" className="w-16" /> : <span className="text-slate-600">{unit ?? ""}</span>}
      </td>
      <td className="px-2 py-1.5">
        <AddInput label="Material unit cost ($)" name="unitCost" inputMode="decimal" placeholder={typed ? "0" : "part's cost"} className="w-24 text-right" />
      </td>
      <td />
    </>
  );
}

function Pricing({ quoteId, line, editable }: { quoteId: string; line: QuoteLineView; editable: boolean }) {
  const columns = [
    { label: "Qty" }, { label: "Your price ($)" }, { label: "Material", right: true }, { label: "Setup", right: true }, { label: "Run", right: true },
    { label: "Outside", right: true }, { label: "Cost", right: true }, { label: "Unit price", right: true }, { label: "Total", right: true },
    { label: "Margin", right: true }, { label: "" },
  ];
  const r = "px-2 py-1.5 text-right tabular-nums";
  return (
    // Closed like the other sections, except on a line that still needs its quantities and prices.
    <GridSection title="Quantities & pricing" testId="pricing-section" defaultOpen={editable && line.quantities.length === 0 ? true : undefined}
      summary={line.quantities.length === 0 ? "no quantities yet" : line.quantities.map((q) => `${q.quantity.toLocaleString("en-US")} @ ${formatMoney(q.price.unitPrice)}`).join(" · ")}>
      <LineGrid columns={columns}>
        {line.quantities.length === 0 && !editable && (
          <tbody><tr><td colSpan={columns.length} className="px-3 py-2 text-sm text-slate-600">No quantities.</td></tr></tbody>
        )}
        {line.quantities.map((q) => (
          <EditableRow
            key={q.id}
            testId="price-row"
            colSpan={columns.length}
            action={editable ? setOverrideAction.bind(null, quoteId, q.id) : undefined}
            actions={editable ? <ActionButton action={removeQuantityAction.bind(null, quoteId, q.id)} tone="danger">Remove</ActionButton> : undefined}
            cells={
              <>
                <td className="px-2 py-1.5 font-medium tabular-nums">{q.quantity.toLocaleString("en-US")}</td>
                <td className="px-2 py-1.5 tabular-nums">
                  {editable
                    ? <CellInput label={`Price override for quantity ${q.quantity}`} name="unitPriceOverride" inputMode="decimal" placeholder={line.freeform ? "type the price" : "auto"} defaultValue={q.unitPriceOverride ?? ""} className="w-28 text-right" />
                    : (q.unitPriceOverride ? formatMoney(q.unitPriceOverride) : "—")}
                </td>
                <td className={r}>{formatMoney(q.price.material)}</td>
                <td className={r}>{formatMoney(q.price.setup)}</td>
                <td className={r}>{formatMoney(q.price.run)}</td>
                <td className={r}>{formatMoney(q.price.outside)}</td>
                <td className={r}>{formatMoney(q.price.cost)}</td>
                <td className={`${r} font-semibold`}>
                  {formatMoney(q.price.unitPrice)}
                  {q.price.overridden && <span className="block text-xs font-normal text-slate-500">calc. {formatMoney(q.price.calculatedUnitPrice)}</span>}
                </td>
                <td className={`${r} font-semibold`}>{formatMoney(q.price.total)}</td>
                <td className={`${r} ${q.price.marginPercent && Number(q.price.marginPercent) < 0 ? "text-red-700" : ""}`}>
                  {q.price.marginPercent === null ? "—" : `${q.price.marginPercent}%`}
                </td>
              </>
            }
          />
        ))}
        {editable && (
          <AddRow
            action={addQuantityAction.bind(null, quoteId, line.id)}
            button="Add quantity"
            testId="add-quantity"
            note={line.quantities.length === 0
              ? (line.freeform
                ? "Type each quantity the customer asked for and your price for it."
                : "Add the quantities the customer asked for to see prices. Type a price only to override the worked-out one.")
              : undefined}
            cells={() => (
              <>
                <td className="px-2 py-1.5"><AddInput label="Add quantity" name="quantity" inputMode="numeric" placeholder="e.g. 25" className="w-24" /></td>
                <td className="px-2 py-1.5">
                  <AddInput label="Unit price ($)" name="unitPriceOverride" inputMode="decimal" placeholder={line.freeform ? "type the price" : "blank = worked out"} className="w-28 text-right" />
                </td>
                <td colSpan={8} />
              </>
            )}
          />
        )}
      </LineGrid>
    </GridSection>
  );
}

// ---------- add a line ----------

const QUICK = "__quick";
const NEW = "__new";

/** The last row of the quote's grid: an existing part, a quick line, or a link to set up a new part. */
export function QuoteAddRow({ quoteId, customerId, parts }: { quoteId: string; customerId: string; parts: Option[] }) {
  return (
    <AddRow
      action={addQuoteLineAction.bind(null, quoteId)}
      testId="add-line"
      note="A part copies its routing and materials (untick to start empty). A quick line needs no part record: add quantities and type the price."
      cells={() => <QuoteAddCells quoteId={quoteId} customerId={customerId} parts={parts} />}
    />
  );
}

function QuoteAddCells({ quoteId, customerId, parts }: { quoteId: string; customerId: string; parts: Option[] }) {
  const [pick, setPick] = useState(parts.length ? "" : QUICK);
  return (
    <>
      <td className="px-2 py-1.5 text-steel">+</td>
      <td className="space-y-1 px-2 py-1.5" colSpan={7}>
        <select aria-label="Item" value={pick} onChange={(e) => setPick(e.target.value)}
          className="w-full max-w-md rounded border border-slate-300 bg-white px-1.5 py-1">
          <option value="">Choose a part…</option>
          {parts.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
          <option value={QUICK}>Quick line (no part record)</option>
          <option value={NEW}>New part… (set it up first)</option>
        </select>
        <AddInput label="partId" name="partId" type="hidden" value={pick === QUICK || pick === NEW ? "" : pick} readOnly />
        {pick === QUICK && (
          <div className="flex max-w-2xl gap-1">
            <AddInput label="quick" name="quick" type="hidden" value="1" readOnly />
            <AddInput label="Customer part number" name="freeformNumber" placeholder="Part no. (optional)" className="w-40" />
            <AddInput label="What is being made" name="freeformDescription" placeholder="e.g. Bracket per sketch, 1/4 in steel" />
          </div>
        )}
        {pick !== QUICK && pick !== NEW && pick !== "" && (
          <label className="flex items-center gap-2 text-xs">
            <AddCheckbox name="copyStructure" />
            Copy the part’s routing and materials (its bill of materials, all levels)
          </label>
        )}
        {pick === NEW && (
          <p className="text-sm">
            Set up the part with its routing and bill of materials, then add it to this quote from the part page.{" "}
            <Link href={`/parts/new?customer=${customerId}&quote=${quoteId}`} className={link}>Create a new part</Link>
          </p>
        )}
      </td>
    </>
  );
}

function AddCheckbox({ name }: { name: string }) {
  return <AddInput label="Copy the part’s routing and materials" name={name} type="checkbox" defaultChecked className="w-auto" />;
}
