"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { ActionButton } from "@/components/action-button";
import type { QuoteStatus } from "@/generated/prisma/client";
import { formatMoney, priceText } from "@/lib/money";
import type { QuoteLineView } from "@/server/services/quotes";
import { FreeformLineTools } from "./add-line";
import { LineCharges } from "@/components/line-charges";
import { AddInput, AddRow, AddSelect, CellInput, CellSelect, EditableRow, GridSection, LineGrid } from "@/components/line-grid";
import {
  addOperationAction, addOutsideAction, addQuantityAction, addQuoteLineAction, removeLineAction,
  removeOperationAction, removeOutsideAction, removeQuantityAction, setOverrideAction,
  addQuoteChargeAction, removeQuoteChargeAction, updateQuoteChargeAction,
  setStatusAction, updateLineRowAction, updateOperationAction, updateOutsideAction,
} from "../actions";

type Option = { value: string; label: string };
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
  { label: "#" }, { label: "Item" }, { label: "Billing rate" }, { label: "Material $/pc", right: true }, { label: "Markup %", right: true },
  { label: "Steps" }, { label: "Prices" }, { label: "Charges", right: true }, { label: "" },
];

/** One quote line: a grid row (rate, material, markup) with its steps, services, quantities and charges underneath. */
export function QuoteLineRow({
  quoteId, line, number, workCenters, editable, rates, quoteRateName, chargeOptions, note,
}: {
  quoteId: string; line: QuoteLineView; number: number; workCenters: Option[]; editable: boolean; rates: Option[]; quoteRateName: string;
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
      <Routing quoteId={quoteId} line={line} workCenters={workCenters} editable={editable} />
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
            <div className="text-xs text-slate-600">{line.part.description}{line.part.material ? ` · ${line.part.material}` : ""}</div>
            {note}
          </td>
          <td className="px-2 py-1.5" data-testid="line-rate">
            {editable
              ? <CellSelect label="Billing rate for this line" name="billingRateId" defaultValue={line.billingRate?.id ?? ""} options={rateOptions} className="min-w-40 max-w-56" />
              : (line.billingRate?.name ?? quoteRateName)}
          </td>
          <td className="px-2 py-1.5 text-right">
            {editable
              ? <CellInput label="Material cost per piece ($)" name="materialCostPerPiece" inputMode="decimal" defaultValue={line.materialCostPerPiece} className="w-24 text-right" />
              : formatMoney(line.materialCostPerPiece)}
          </td>
          <td className="px-2 py-1.5 text-right">
            {editable
              ? <CellInput label="Markup %" name="markupPercent" inputMode="decimal" defaultValue={line.markupPercent} className="w-20 text-right" />
              : `${line.markupPercent}%`}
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

function Routing({ quoteId, line, workCenters, editable }: { quoteId: string; line: QuoteLineView; workCenters: Option[]; editable: boolean }) {
  const columns = [{ label: "Seq" }, { label: "Work center" }, { label: "Description" }, { label: "Setup hrs", right: true }, { label: "Run min/pc", right: true }, { label: "Rate", right: true }, { label: "" }];
  if (!editable && line.operations.length === 0) return null;
  return (
    <GridSection title="Routing" testId="routing-section"
      summary={line.operations.length === 0 ? "no steps yet" : `${line.operations.length} step${line.operations.length === 1 ? "" : "s"}`}>
      <LineGrid columns={columns}>
        {line.operations.map((o) => (
          <EditableRow
            key={o.id}
            testId="operation-row"
            colSpan={columns.length}
            action={editable ? updateOperationAction.bind(null, quoteId, o.id) : undefined}
            actions={editable ? <ActionButton action={removeOperationAction.bind(null, quoteId, o.id)} tone="danger">Remove</ActionButton> : undefined}
            cells={
              <>
                <td className="px-2 py-1.5 text-steel">{o.sequence}</td>
                <td className="px-2 py-1.5">{o.workCenter.name}</td>
                <td className="px-2 py-1.5">{editable ? <CellInput label="Step description" name="description" defaultValue={o.description ?? ""} /> : (o.description ?? "—")}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">{editable ? <CellInput label="Setup hours" name="setupHours" inputMode="decimal" defaultValue={o.setupHours} className="w-20 text-right" /> : o.setupHours}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">{editable ? <CellInput label="Run min/pc" name="runMinutesPerPiece" inputMode="decimal" defaultValue={o.runMinutesPerPiece} className="w-20 text-right" /> : o.runMinutesPerPiece}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">{formatMoney(o.hourlyRate)}/h</td>
              </>
            }
          />
        ))}
        {!editable || workCenters.length === 0 ? (
          line.operations.length === 0 && (
            <tbody><tr><td colSpan={columns.length} className="px-3 py-2 text-sm text-slate-600">
              {editable ? "An Admin needs to add work centers before steps can be added." : "No steps."}
            </td></tr></tbody>
          )
        ) : (
          <AddRow
            action={addOperationAction.bind(null, quoteId, line.id)}
            button="Add step"
            testId="add-step"
            cells={() => (
              <>
                <td className="px-2 py-1.5 text-steel">+</td>
                <td className="px-2 py-1.5"><AddSelect label="Work center" name="workCenterId" defaultValue="" options={[{ value: "", label: "Choose…" }, ...workCenters]} className="min-w-44" /></td>
                <td className="px-2 py-1.5"><AddInput label="Step description" name="description" placeholder="e.g. Mill op 1" /></td>
                <td className="px-2 py-1.5"><AddInput label="Setup hours" name="setupHours" inputMode="decimal" placeholder="0" className="w-20 text-right" /></td>
                <td className="px-2 py-1.5"><AddInput label="Run min/pc" name="runMinutesPerPiece" inputMode="decimal" placeholder="0" className="w-20 text-right" /></td>
                <td />
              </>
            )}
          />
        )}
      </LineGrid>
    </GridSection>
  );
}

function OutsideServices({ quoteId, line, editable }: { quoteId: string; line: QuoteLineView; editable: boolean }) {
  const columns = [{ label: "Seq" }, { label: "Service" }, { label: "Vendor" }, { label: "Per piece ($)", right: true }, { label: "Lot charge ($)", right: true }, { label: "" }];
  if (!editable && line.outside.length === 0) return null;
  return (
    <GridSection title="Outside services" testId="outside-section"
      summary={line.outside.length === 0 ? "none" : `${line.outside.length} service${line.outside.length === 1 ? "" : "s"}`}>
      <LineGrid columns={columns}>
        {line.outside.map((o) => (
          <EditableRow
            key={o.id}
            testId="outside-row"
            colSpan={columns.length}
            action={editable ? updateOutsideAction.bind(null, quoteId, o.id) : undefined}
            actions={editable ? <ActionButton action={removeOutsideAction.bind(null, quoteId, o.id)} tone="danger">Remove</ActionButton> : undefined}
            cells={
              <>
                <td className="px-2 py-1.5 text-steel">{o.sequence}</td>
                <td className="px-2 py-1.5">{editable ? <CellInput label="Service" name="description" defaultValue={o.description} /> : o.description}</td>
                <td className="px-2 py-1.5">{editable ? <CellInput label="Vendor" name="vendor" defaultValue={o.vendor ?? ""} /> : (o.vendor ?? "—")}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">{editable ? <CellInput label="Cost per piece ($)" name="costPerPiece" inputMode="decimal" defaultValue={priceText(o.costPerPiece)} className="w-24 text-right" /> : `$${priceText(o.costPerPiece)}`}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">{editable ? <CellInput label="Lot charge ($)" name="lotCharge" inputMode="decimal" defaultValue={o.lotCharge} className="w-24 text-right" /> : formatMoney(o.lotCharge)}</td>
              </>
            }
          />
        ))}
        {editable && (
          <AddRow
            action={addOutsideAction.bind(null, quoteId, line.id)}
            button="Add service"
            testId="add-service"
            cells={() => (
              <>
                <td className="px-2 py-1.5 text-steel">+</td>
                <td className="px-2 py-1.5"><AddInput label="Service" name="description" placeholder="e.g. Anodize black" /></td>
                <td className="px-2 py-1.5"><AddInput label="Vendor" name="vendor" /></td>
                <td className="px-2 py-1.5"><AddInput label="Cost per piece ($)" name="costPerPiece" inputMode="decimal" placeholder="0" className="w-24 text-right" /></td>
                <td className="px-2 py-1.5"><AddInput label="Lot charge ($)" name="lotCharge" inputMode="decimal" placeholder="0" className="w-24 text-right" /></td>
              </>
            )}
          />
        )}
      </LineGrid>
    </GridSection>
  );
}

function Pricing({ quoteId, line, editable }: { quoteId: string; line: QuoteLineView; editable: boolean }) {
  const columns = [
    { label: "Qty" }, { label: "Material", right: true }, { label: "Setup", right: true }, { label: "Run", right: true }, { label: "Outside", right: true },
    { label: "Cost", right: true }, { label: "Unit price", right: true }, { label: "Total", right: true }, { label: "Margin", right: true },
    { label: "Price override ($)", right: true }, { label: "" },
  ];
  const r = "px-2 py-1.5 text-right tabular-nums";
  return (
    <GridSection title="Quantities & pricing" testId="pricing-section"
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
                <td className={r}>
                  {editable
                    ? <CellInput label={`Price override for quantity ${q.quantity}`} name="unitPriceOverride" inputMode="decimal" placeholder="auto" defaultValue={q.unitPriceOverride ?? ""} className="w-24 text-right" />
                    : (q.unitPriceOverride ? formatMoney(q.unitPriceOverride) : "—")}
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
            note={line.quantities.length === 0 ? "Add the quantities the customer asked for to see prices." : undefined}
            cells={() => (
              <>
                <td className="px-2 py-1.5"><AddInput label="Add quantity" name="quantity" inputMode="numeric" placeholder="e.g. 25" className="w-24" /></td>
                <td colSpan={8} />
                <td className="px-2 py-1.5">
                  <AddInput label="Unit price ($)" name="unitPriceOverride" inputMode="decimal" placeholder={line.freeform ? "type the price" : "auto"} className="w-24 text-right" />
                </td>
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
      note="A part copies its routing and material cost (untick to start empty). A quick line needs no part record: add quantities and type the price."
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
            Copy the part’s routing and material cost (from its bill of materials)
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
  return <AddInput label="Copy the part’s routing and material cost" name={name} type="checkbox" defaultChecked className="w-auto" />;
}
