"use client";

import { ActionButton } from "@/components/action-button";
import { AddRow } from "@/components/line-grid";
import { StepAddCells } from "@/components/step-add-cells";
import {
  addPartOperationAction, movePartOperationAction, removeBomLineAction,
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

export type StepOption = { value: string; label: string };


export function RemoveComponentButton({ partId, lineId }: { partId: string; lineId: string }) {
  return <ActionButton action={removeBomLineAction.bind(null, partId, lineId)} tone="danger">Remove</ActionButton>;
}

export function SwitchRevisionButton({ partId, lineId, label }: { partId: string; lineId: string; label: string }) {
  return <ActionButton action={switchBomLineAction.bind(null, partId, lineId)}>{label}</ActionButton>;
}
