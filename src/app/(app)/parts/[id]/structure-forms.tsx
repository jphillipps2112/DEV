"use client";

import { useState } from "react";
import { ActionButton } from "@/components/action-button";
import { AddInput, AddRow, AddSelect } from "@/components/line-grid";
import { StepAddCells } from "@/components/step-add-cells";
import {
  addBomLineAction, addPartOperationAction, movePartOperationAction, removeBomLineAction,
  removePartOperationAction, switchBomLineAction,
} from "../structure-actions";

export function StepButtons({ partId, opId, first, last }: { partId: string; opId: string; first: boolean; last: boolean }) {
  return (
    <span className="inline-flex gap-1">
      {!first && <ActionButton action={movePartOperationAction.bind(null, partId, opId, "up")}>↑<span className="sr-only"> Move up</span></ActionButton>}
      {!last && <ActionButton action={movePartOperationAction.bind(null, partId, opId, "down")}>↓<span className="sr-only"> Move down</span></ActionButton>}
      <ActionButton action={removePartOperationAction.bind(null, partId, opId)} tone="danger">Remove</ActionButton>
    </span>
  );
}

/** Last row of the routing grid. */
export function PartAddStepRow({ partId, workCenters }: { partId: string; workCenters: { value: string; label: string }[] }) {
  return (
    <AddRow
      action={addPartOperationAction.bind(null, partId)}
      button="Add step"
      testId="add-step"
      cells={(formId) => <StepAddCells formId={formId} workCenters={workCenters} costNames={{ perPiece: "costPerPiece", lot: "lotCharge" }} />}
    />
  );
}

export type ComponentOption = { id: string; label: string; unit: string };

export type StepOption = { value: string; label: string };

const stepOptions = (steps: StepOption[]) => [{ value: "", label: "First step" }, ...steps];

/** Last row of the bill of materials grid. */
export function PartAddComponentRow({ partId, components, steps }: { partId: string; components: ComponentOption[]; steps: StepOption[] }) {
  return (
    <AddRow
      action={addBomLineAction.bind(null, partId)}
      button="Add component"
      testId="add-component"
      cells={() => <AddComponentCells components={components} steps={steps} />}
    />
  );
}

function AddComponentCells({ components, steps }: { components: ComponentOption[]; steps: StepOption[] }) {
  const [componentId, setComponentId] = useState("");
  const unit = components.find((c) => c.id === componentId)?.unit;
  return (
    <>
      <td className="px-2 py-1.5" colSpan={3}>
        <AddSelect label="Component" name="componentPartId" value={componentId} onChange={(e) => setComponentId(e.target.value)}
          options={[{ value: "", label: "Choose a part…" }, ...components.map((c) => ({ value: c.id, label: c.label }))]} />
      </td>
      <td className="px-2 py-1.5">
        <div className="flex items-center justify-end gap-1">
          <AddInput label={unit ? `Qty per (${unit})` : "Qty per"} name="quantityPer" inputMode="decimal" placeholder="0" className="w-24 text-right" />
          {unit && <span className="text-slate-600">{unit}</span>}
        </div>
      </td>
      <td className="px-2 py-1.5">
        {steps.length > 0 ? <AddSelect label="Used at step" name="operationId" defaultValue="" options={stepOptions(steps)} /> : <span className="text-slate-500">First step</span>}
      </td>
      <td className="px-2 py-1.5"><AddInput label="Note" name="notes" placeholder="e.g. cut length 6.0 in" /></td>
    </>
  );
}

export function RemoveComponentButton({ partId, lineId }: { partId: string; lineId: string }) {
  return <ActionButton action={removeBomLineAction.bind(null, partId, lineId)} tone="danger">Remove</ActionButton>;
}

export function SwitchRevisionButton({ partId, lineId, label }: { partId: string; lineId: string; label: string }) {
  return <ActionButton action={switchBomLineAction.bind(null, partId, lineId)}>{label}</ActionButton>;
}
