"use client";

import { useState } from "react";
import { AddInput, AddSelect } from "./line-grid";

/** Cells of a grid's "add a step" row: an in-house step (default) or an outside service.
 * Put it inside AddRow's cells: it remounts after each add, so the choice goes back to in-house. */
export function StepAddCells({
  formId, workCenters, costNames,
}: {
  formId: string;
  workCenters: { value: string; label: string }[];
  /** Field names for an outside step's cost per piece and lot charge; null = no cost columns. */
  costNames: { perPiece: string; lot: string } | null;
}) {
  const showCosts = costNames !== null;
  const [kind, setKind] = useState<"WORK_CENTER" | "OUTSIDE">("WORK_CENTER");
  const radio = (value: "WORK_CENTER" | "OUTSIDE", text: string) => (
    <label className="flex items-center gap-1 whitespace-nowrap text-xs">
      <input type="radio" form={formId} name="kind" value={value} checked={kind === value} onChange={() => setKind(value)} />
      {text}
    </label>
  );
  const inHouse = kind === "WORK_CENTER";
  return (
    <>
      <td className="px-2 py-1.5">
        <div className="space-y-0.5">{radio("WORK_CENTER", "In-house work center")}{radio("OUTSIDE", "Outside service")}</div>
      </td>
      <td className="px-2 py-1.5">
        {inHouse ? (
          <AddSelect label="Work center" name="workCenterId" defaultValue="" options={[{ value: "", label: "Choose…" }, ...workCenters]} />
        ) : (
          <AddInput label="Vendor" name="vendor" placeholder="Vendor" />
        )}
      </td>
      <td className="px-2 py-1.5">
        {inHouse ? <AddInput label="Step description" name="description" placeholder="Description" />
          : <AddInput label="Service" name="description" placeholder="e.g. Heat treat" />}
      </td>
      {inHouse ? (
        <>
          <td className="px-2 py-1.5"><AddInput label="Setup hours" name="setupHours" inputMode="decimal" placeholder="0" className="w-20 text-right" /></td>
          <td className="px-2 py-1.5"><AddInput label="Run min/pc" name="runMinutesPerPiece" inputMode="decimal" placeholder="0" className="w-20 text-right" /></td>
          {showCosts && <><td /><td /></>}
        </>
      ) : (
        <>
          <td className="px-2 py-1.5 text-right text-slate-400">—<input type="hidden" form={formId} name="setupHours" value="" /></td>
          <td className="px-2 py-1.5 text-right text-slate-400">—<input type="hidden" form={formId} name="runMinutesPerPiece" value="" /></td>
          {showCosts && (
            <>
              <td className="px-2 py-1.5"><AddInput label="Cost/pc ($)" name={costNames!.perPiece} inputMode="decimal" placeholder="0" className="w-24 text-right" /></td>
              <td className="px-2 py-1.5"><AddInput label="Lot charge ($)" name={costNames!.lot} inputMode="decimal" placeholder="0" className="w-24 text-right" /></td>
            </>
          )}
        </>
      )}
    </>
  );
}
