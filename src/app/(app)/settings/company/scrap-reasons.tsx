"use client";

import { ActionButton } from "@/components/action-button";
import { AddInput, AddRow, CellInput, CellSelect, EditableRow, LineGrid } from "@/components/line-grid";
import type { ScrapReasonView } from "@/server/services/scrap-reasons";
import { addScrapReasonAction, setScrapReasonActiveAction, updateScrapReasonAction } from "./scrap-actions";

const COLUMNS = [{ label: "Scrap reason" }, { label: "Operator says what happened" }, { label: "Status" }, { label: "" }];

/** The reasons operators pick when they report scrap, typed in place; the last row adds one. */
export function ScrapReasonsGrid({ reasons }: { reasons: ScrapReasonView[] }) {
  return (
    <LineGrid columns={COLUMNS} testId="scrap-reasons">
      {reasons.map((r) => (
        <EditableRow
          key={r.id}
          testId="scrap-reason-row"
          values={{ "Scrap reason": r.name, "Operator says what happened": r.needsNote ? "Yes" : "No", Status: r.active ? "In use" : "Not used" }}
          colSpan={COLUMNS.length}
          action={updateScrapReasonAction.bind(null, r.id)}
          actions={<ActionButton action={setScrapReasonActiveAction.bind(null, r.id, !r.active)}>{r.active ? "Stop using" : "Use again"}</ActionButton>}
          cells={
            <>
              <td className="px-2 py-1.5"><CellInput label={`Name of ${r.name}`} name="name" defaultValue={r.name} /></td>
              <td className="px-2 py-1.5">
                <CellSelect
                  label={`${r.name}: operator says what happened`}
                  name="needsNote"
                  defaultValue={r.needsNote ? "on" : ""}
                  options={[{ value: "", label: "No" }, { value: "on", label: "Yes, ask for a note" }]}
                />
              </td>
              <td className="px-2 py-1.5 text-sm">{r.active ? "In use" : <span className="text-amber-800">Not offered</span>}</td>
            </>
          }
        />
      ))}
      <AddRow
        action={addScrapReasonAction}
        button="Add reason"
        testId="add-scrap-reason"
        note="Stopping a reason keeps it on the time entries that have it; it just isn't offered any more."
        cells={(formId) => (
          <>
            <td className="px-2 py-1.5"><AddInput label="New scrap reason" name="name" placeholder="e.g. Wrong material" /></td>
            <td className="px-2 py-1.5" colSpan={2}>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="needsNote" form={formId} className="h-4 w-4" /> Ask for a note
              </label>
            </td>
          </>
        )}
      />
    </LineGrid>
  );
}
