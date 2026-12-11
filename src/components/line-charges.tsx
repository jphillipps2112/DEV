"use client";

import { formatMoney, priceText } from "@/lib/money";
import { ActionButton } from "@/components/action-button";
import type { FormState } from "@/components/form";
import { AddInput, AddRow, AddSelect, CellInput, EditableRow, GridSection, LineGrid } from "@/components/line-grid";

type Action = (prev: FormState, fd: FormData) => Promise<FormState>;

export type ChargeRow = { id: string; description: string; amount: string; update: Action; remove: Action };

const COLUMNS = [{ label: "Charge" }, { label: "Amount ($)", right: true }, { label: "" }];

/**
 * Flat charges on a quote or sales order line (tooling, handling…), as a collapsible section with a grid:
 * change a charge in its row, add more from the company's list or typed in on the last row.
 */
export function LineCharges({
  charges, total, options, add, editable,
}: {
  charges: ChargeRow[];
  total: string;
  options: { id: string; name: string; defaultAmount: string }[];
  add: Action;
  editable: boolean;
}) {
  if (!editable && charges.length === 0) return null;
  const summary = charges.length === 0 ? "none · a flat amount each, whatever the quantity" : `${charges.length} · ${formatMoney(total)}`;
  return (
    <GridSection title="Miscellaneous charges" summary={summary} testId="line-charges">
      <LineGrid columns={COLUMNS}>
        {charges.map((c) => (
          <EditableRow
            key={c.id}
            testId="charge-row"
            colSpan={COLUMNS.length}
            action={editable ? c.update : undefined}
            actions={editable ? <ActionButton action={c.remove} tone="danger">Remove</ActionButton> : undefined}
            cells={
              <>
                <td className="px-2 py-1.5">
                  {editable ? <CellInput label="Charge" name="description" defaultValue={c.description} /> : c.description}
                </td>
                <td className="px-2 py-1.5 text-right tabular-nums">
                  {editable
                    ? <CellInput label={`Amount for ${c.description}`} name="amount" defaultValue={priceText(c.amount)} inputMode="decimal" className="w-28 text-right" />
                    : formatMoney(c.amount)}
                </td>
              </>
            }
          />
        ))}
        {charges.length > 1 && (
          <tbody>
            <tr className="bg-slate-50 font-semibold" data-testid="charges-total">
              <td className="px-2 py-1.5">Charges total</td>
              <td className="px-2 py-1.5 text-right tabular-nums">{formatMoney(total)}</td>
              <td />
            </tr>
          </tbody>
        )}
        {editable && (
          <AddRow
            action={add}
            button="Add charge"
            testId="add-charge"
            cells={() => (
              <>
                <td className="px-2 py-1.5">
                  <div className="grid gap-1 sm:grid-cols-2">
                    <AddSelect label="Add a charge" name="miscChargeId" defaultValue=""
                      options={[{ value: "", label: "Type one in…" }, ...options.map((o) => ({ value: o.id, label: `${o.name} (${formatMoney(o.defaultAmount)})` }))]} />
                    <AddInput label="Description" name="description" placeholder="Blank = the charge's name" />
                  </div>
                </td>
                <td className="px-2 py-1.5"><AddInput label="Amount ($)" name="amount" inputMode="decimal" placeholder="Usual amount" className="w-28 text-right" /></td>
              </>
            )}
          />
        )}
      </LineGrid>
    </GridSection>
  );
}
