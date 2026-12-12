"use client";

import Link from "next/link";
import { ActionButton } from "@/components/action-button";
import { AddInput, AddRow, CellInput, EditableRow, LineGrid } from "@/components/line-grid";
import type { ProductClassView } from "@/server/services/product-classes";
import { addProductClassAction, setProductClassActiveAction, updateProductClassAction } from "./actions";

const COLUMNS = [{ label: "Product class" }, { label: "Description" }, { label: "Parts", right: true }, { label: "Status" }, { label: "" }];

/** The company's product classes, typed in place; the last row adds one. */
export function ProductClassesGrid({ classes, canEdit }: { classes: ProductClassView[]; canEdit: boolean }) {
  return (
    <LineGrid columns={COLUMNS} testId="product-classes">
      {classes.map((c) => (
        <EditableRow
          key={c.id}
          testId="product-class-row"
          values={{ "Product class": c.name, Description: c.description, Parts: c.partCount, Status: c.active ? "In use" : "Not used" }}
          colSpan={COLUMNS.length}
          action={canEdit ? updateProductClassAction.bind(null, c.id) : undefined}
          actions={
            canEdit && (
              <ActionButton action={setProductClassActiveAction.bind(null, c.id, !c.active)}>
                {c.active ? "Stop using" : "Use again"}
              </ActionButton>
            )
          }
          cells={
            <>
              <td className="px-2 py-1.5">
                {canEdit ? <CellInput label={`Name of ${c.name}`} name="name" defaultValue={c.name} /> : c.name}
              </td>
              <td className="px-2 py-1.5">
                {canEdit ? (
                  <CellInput label={`Description of ${c.name}`} name="description" defaultValue={c.description ?? ""} className="w-full" />
                ) : (c.description ?? "")}
              </td>
              <td className="px-2 py-1.5 text-right tabular-nums">
                {c.partCount > 0 ? <Link href={`/parts?class=${c.id}`} className="underline">{c.partCount}</Link> : 0}
              </td>
              <td className="px-2 py-1.5 text-sm">{c.active ? "In use" : <span className="text-amber-800">Not offered</span>}</td>
            </>
          }
        />
      ))}
      {classes.length === 0 && (
        <tbody><tr><td colSpan={COLUMNS.length} className="px-3 py-2 text-sm text-slate-600">No product classes yet.</td></tr></tbody>
      )}
      {canEdit && (
        <AddRow
          action={addProductClassAction}
          button="Add class"
          testId="add-product-class"
          note="Stopping a class keeps it on the parts that have it; it just isn't offered for new ones."
          cells={() => (
            <>
              <td className="px-2 py-1.5"><AddInput label="New product class" name="name" placeholder="e.g. Hydraulic fittings" /></td>
              <td className="px-2 py-1.5" colSpan={3}><AddInput label="New class description" name="description" placeholder="Optional" className="w-full" /></td>
            </>
          )}
        />
      )}
    </LineGrid>
  );
}
