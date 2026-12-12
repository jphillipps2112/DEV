"use client";

import Link from "next/link";
import { ActionButton } from "@/components/action-button";
import { AddRow, AddSelect, CellInput, EditableRow, LineGrid } from "@/components/line-grid";
import { formatMoney } from "@/lib/money";
import { addWorkCenterAlternateAction, removeWorkCenterAlternateAction, setWorkCenterRateAction } from "../actions";

const link = "text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal";

/** This machine's price for each billing rate; the Standard price is its hourly rate (in the header). */
export function BillingRatesGrid({
  workCenterId, standardName, standardRate, rates,
}: {
  workCenterId: string; standardName: string; standardRate: string;
  rates: { id: string; name: string; active: boolean; rate: string | null }[];
}) {
  const columns = [{ label: "Billing rate" }, { label: "Price ($/h)" }, { label: "" }];
  return (
    <LineGrid columns={columns} testId="wc-billing-rates">
      <EditableRow
        testId="wc-rate-row"
        colSpan={columns.length}
        values={{ "Billing rate": standardName, "Price ($/h)": standardRate }}
        cells={
          <>
            <td className="px-2 py-1.5 font-medium">{standardName}</td>
            <td className="px-2 py-1.5">{formatMoney(standardRate)} <span className="text-xs text-steel">the {standardName} rate in the header above</span></td>
          </>
        }
      />
      {rates.map((r) => (
        <EditableRow
          key={r.id}
          testId="wc-rate-row"
          values={{ "Billing rate": r.name, "Price ($/h)": r.rate }}
          colSpan={columns.length}
          action={setWorkCenterRateAction.bind(null, workCenterId, r.id)}
          cells={
            <>
              <td className="px-2 py-1.5 font-medium">{r.active ? r.name : `${r.name} (no longer used)`}</td>
              <td className="px-2 py-1.5">
                <CellInput label={`${r.name} price ($/h)`} name="rate" inputMode="decimal" defaultValue={r.rate ?? ""} placeholder={`Same as ${standardName} (${formatMoney(standardRate)})`} className="w-56" />
              </td>
            </>
          }
        />
      ))}
      {rates.length === 0 && (
        <tbody>
          <tr>
            <td colSpan={columns.length} className="px-3 py-2 text-sm text-slate-600">
              No other billing rates yet. Add rate names (e.g. Rush) under <Link href="/settings/billing-rates" className={link}>Setup → Billing rates</Link>.
            </td>
          </tr>
        </tbody>
      )}
    </LineGrid>
  );
}

/** Machines that can take this one's work (one direction). */
export function AlternatesGrid({
  workCenterId, alternates, choices,
}: {
  workCenterId: string;
  alternates: { id: string; name: string; active: boolean }[];
  /** Active machines not yet listed. */
  choices: { id: string; name: string }[];
}) {
  const columns = [{ label: "Machine that can take this one's work" }, { label: "Status" }, { label: "" }];
  return (
    <LineGrid columns={columns} testId="wc-alternates">
      {alternates.map((a) => (
        <EditableRow
          key={a.id}
          testId="wc-alternate-row"
          values={{ "Machine that can take this one's work": a.name, Status: a.active ? "Active" : "Inactive" }}
          colSpan={columns.length}
          actions={
            <ActionButton action={removeWorkCenterAlternateAction.bind(null, workCenterId, a.id)} tone="danger" confirmText={`Stop moving this machine's work to ${a.name}?`}>
              Remove
            </ActionButton>
          }
          cells={
            <>
              <td className="px-2 py-1.5"><Link href={`/work-centers/${a.id}`} className={link}>{a.name}</Link></td>
              <td className="px-2 py-1.5">{a.active ? "Active" : "Inactive (not offered as a move)"}</td>
            </>
          }
        />
      ))}
      {alternates.length === 0 && (
        <tbody><tr><td colSpan={columns.length} className="px-3 py-2 text-sm text-slate-600">None: this machine&apos;s work stays on it.</td></tr></tbody>
      )}
      <AddRow
        action={addWorkCenterAlternateAction.bind(null, workCenterId)}
        button="Add alternate"
        testId="add-wc-alternate"
        note="One direction only: adding Lathe 2 here lets this machine's work move to Lathe 2, not the other way round."
        cells={() => (
          <>
            <td className="px-2 py-1.5">
              <AddSelect
                label="Alternate machine"
                name="alternateId"
                defaultValue=""
                options={[{ value: "", label: choices.length ? "Choose a machine…" : "No other active machines" }, ...choices.map((c) => ({ value: c.id, label: c.name }))]}
                className="min-w-56"
              />
            </td>
            <td />
          </>
        )}
      />
    </LineGrid>
  );
}
