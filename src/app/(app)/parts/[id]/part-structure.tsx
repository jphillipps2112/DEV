import Link from "next/link";
import type { AuthContext } from "@/server/auth/sessions";
import { explodePart, getPartStructure } from "@/server/services/bom";
import { newerRevisions, partLabel, PART_TYPE_LABELS } from "@/server/services/parts";
import { listProductClasses } from "@/server/services/product-classes";
import { PartSearchButton } from "@/components/part-search";
import { listWorkCenters } from "@/server/services/work-centers";
import { Badge } from "@/components/ui";
import { formatMoney } from "@/lib/money";
import { formatQty } from "@/lib/quantity";
import {
  PartAddStepRow, RemoveComponentButton, StepButtons, SwitchRevisionButton,
} from "./structure-forms";
import { CellHidden, CellInput, CellSelect, EditableRow, LineGrid, type GridColumn } from "@/components/line-grid";
import { addBomPartAction, updateBomLineAction, updatePartOperationAction } from "../structure-actions";

const ROUTING_COLUMNS: GridColumn[] = [
  { label: "Step" }, { label: "Where" }, { label: "Description" }, { label: "Setup hrs", right: true }, { label: "Run min/pc", right: true },
  { label: "Outside $/pc", right: true }, { label: "Lot charge $", right: true }, { label: "" },
];
const BOM_COLUMNS: GridColumn[] = [
  { label: "Material" }, { label: "Description" }, { label: "Type" }, { label: "Qty per", right: true }, { label: "Used at step" },
  { label: "Note" }, { label: "" },
];

const link = "text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal";
const th = "px-4 py-2 font-medium";
const td = "px-4 py-2";

type Part = {
  id: string;
  type: "MANUFACTURED" | "PURCHASED";
  partNumber: string;
  revision: string;
  stockUnit: string;
  revisionStatus: "DRAFT" | "ACTIVE" | "INACTIVE";
};

/** Costs can carry 4 decimal places ($0.1234); show them all when they matter. */
const cost = (d: { decimalPlaces(): number; toFixed(n: number): string }) =>
  d.decimalPlaces() > 2 ? `$${formatQty(d.toFixed(4))}` : formatMoney(d.toFixed(2));

/** Routing, bill of materials, full multi-level structure and "used in" for a part page. */
export async function PartStructure({ auth, part, makeOpen = false }: { auth: AuthContext; part: Part; makeOpen?: boolean }) {
  const structure = await getPartStructure(auth, part.id);
  const { operations, bomLines, usedIn } = structure;
  // The type is how the part is usually got. A purchased part can also be made: it shows its routing and BOM once it
  // has some, or when "Make it in house too" is clicked.
  const manufactured = part.type === "MANUFACTURED" || operations.length > 0 || bomLines.length > 0 || makeOpen;
  const [exploded, workCenters, productClasses] = await Promise.all([
    manufactured ? explodePart(auth, part.id) : null,
    manufactured ? listWorkCenters(auth) : [],
    manufactured ? listProductClasses(auth) : [],
  ]);
  /** Inactive revisions can't be changed: no edit controls. */
  const readOnly = part.revisionStatus === "INACTIVE";
  const newer = await newerRevisions(auth, bomLines.map((l) => l.componentPartId));
  const stepChoices = operations.map((o) => ({
    value: o.id,
    label: `Step ${o.sequence}${o.workCenter ? ` · ${o.workCenter.name}` : o.description ? ` · ${o.description}` : ""}`,
  }));
  const hasSubLevels = exploded?.rows.some((r) => r.level > 1) ?? false;

  return (
    <div className="space-y-6">
      {!manufactured && part.revisionStatus !== "INACTIVE" && (
        <p className="text-sm text-steel" data-testid="make-in-house">
          Usually bought in. Sometimes made in the shop?{" "}
          <Link href={`/parts/${part.id}?make=1`} className={link}>Make it in house too: add a routing</Link> (a stock job then makes it).
        </p>
      )}
      {manufactured && (
        <section className="scroll-mt-14 space-y-2" data-testid="part-routing" id="sec-routing" data-jump="Routing">
          <h2 className="text-lg font-semibold">Routing</h2>
          <p className="text-sm text-steel">The usual steps to make one lot of this part, in order. Change a box and press Enter or Tab to save it.</p>
          <LineGrid columns={ROUTING_COLUMNS} testId="routing-grid">
            {operations.map((o, i) => {
              const outside = o.kind === "OUTSIDE";
              const num = (label: string, name: string, value: string, w = "w-20") =>
                readOnly ? value : <CellInput label={label} name={name} defaultValue={value} inputMode="decimal" className={`${w} text-right tabular-nums`} />;
              return (
                <EditableRow
                  key={o.id}
                  testId="routing-row"
                  values={{
                    Step: i + 1, Where: outside ? `Outside${o.vendor ? `: ${o.vendor}` : ""}` : o.workCenter?.name, Description: o.description,
                    "Setup hrs": outside ? null : formatQty(o.setupHours), "Run min/pc": outside ? null : formatQty(o.runMinutesPerPiece),
                    "Outside $/pc": outside ? o.costPerPiece.toFixed(4) : null, "Lot charge $": outside ? o.lotCharge.toFixed(2) : null,
                  }}
                  colSpan={ROUTING_COLUMNS.length}
                  action={readOnly ? undefined : updatePartOperationAction.bind(null, part.id, o.id)}
                  cells={
                    <>
                      <td className="px-2 py-1.5 tabular-nums">{i + 1}</td>
                      <td className="px-2 py-1.5">
                        {outside ? (
                          <>Outside{readOnly ? (o.vendor ? `: ${o.vendor}` : "") : <CellInput label="Vendor" name="vendor" defaultValue={o.vendor ?? ""} placeholder="Vendor" className="mt-0.5" />}</>
                        ) : o.workCenter?.name}
                        {o.workCenter && !o.workCenter.active && <span className="ml-2"><Badge tone="amber">Inactive</Badge></span>}
                      </td>
                      <td className="px-2 py-1.5">
                        {readOnly ? (o.description ?? "—") : (
                          <CellInput label={outside ? "Service" : "Step description"} name="description" defaultValue={o.description ?? ""} />
                        )}
                      </td>
                      <td className="px-2 py-1.5 text-right tabular-nums">{outside ? "—" : num("Setup hours", "setupHours", formatQty(o.setupHours))}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums">{outside ? "—" : num("Run min/pc", "runMinutesPerPiece", formatQty(o.runMinutesPerPiece))}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums">{outside ? (readOnly ? cost(o.costPerPiece) : num("Cost/pc ($)", "costPerPiece", formatQty(o.costPerPiece.toFixed(4)), "w-24")) : "—"}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums">{outside ? (readOnly ? formatMoney(o.lotCharge.toFixed(2)) : num("Lot charge ($)", "lotCharge", o.lotCharge.toFixed(2), "w-24")) : "—"}</td>
                    </>
                  }
                  actions={!readOnly && <StepButtons partId={part.id} opId={o.id} first={i === 0} last={i === operations.length - 1} />}
                />
              );
            })}
            {operations.length === 0 && readOnly && (
              <tbody><tr><td colSpan={ROUTING_COLUMNS.length} className="px-3 py-3 text-slate-600">No steps.</td></tr></tbody>
            )}
            {!readOnly && <PartAddStepRow partId={part.id} workCenters={workCenters.filter((w) => w.active).map((w) => ({ value: w.id, label: w.name }))} />}
          </LineGrid>
        </section>
      )}

      {manufactured && (
        <section className="scroll-mt-14 space-y-2" data-testid="part-bom" id="sec-bill-of-materials" data-jump="Bill of materials">
          <h2 className="text-lg font-semibold">Bill of materials</h2>
          <p className="text-sm text-steel">
            What one of this part is made from. Quantities are in each material’s stock unit. Manufactured materials can have
            their own bill of materials (sub-assemblies).
          </p>
          <LineGrid columns={BOM_COLUMNS} testId="bom-grid">
            {bomLines.map((l) => {
              const nw = newer.get(l.componentPartId);
              return (
                <EditableRow
                  key={l.id}
                  testId="bom-row"
                  values={{
                    Material: partLabel(l.component), Description: l.component.description, Type: PART_TYPE_LABELS[l.component.type],
                    "Qty per": formatQty(l.quantityPer), "Used at step": stepChoices.find((c) => c.value === l.operationId)?.label ?? "First step",
                    Note: l.notes,
                  }}
                  colSpan={BOM_COLUMNS.length}
                  action={readOnly ? undefined : updateBomLineAction.bind(null, part.id, l.id)}
                  cells={
                    <>
                      <td className="px-2 py-1.5">
                        <Link href={`/parts/${l.component.id}`} className={link}>{partLabel(l.component)}</Link>
                        {!l.component.active && <span className="ml-2"><Badge tone="amber">Archived</Badge></span>}
                        {l.component.revisionStatus !== "ACTIVE" && (
                          <div className="mt-1 space-y-1 text-xs text-amber-900" data-testid="bom-revision-warning">
                            <p>⚠ Uses {l.component.revisionStatus === "DRAFT" ? "a draft" : "an inactive"} revision.
                              {nw ? ` ${nw.label} is active.` : ""}</p>
                            {!readOnly && nw && (
                              <SwitchRevisionButton partId={part.id} lineId={l.id} label={`Switch to ${nw.revision ? `Rev ${nw.revision}` : nw.label}`} />
                            )}
                          </div>
                        )}
                      </td>
                      <td className="px-2 py-1.5">{l.component.description}</td>
                      <td className="px-2 py-1.5">
                        {PART_TYPE_LABELS[l.component.type]}
                        {l.component.issueMethod === "BACKFLUSH" && <span className="block text-xs text-steel">Backflushed</span>}
                      </td>
                      <td className="px-2 py-1.5 text-right tabular-nums">
                        {readOnly ? <>{formatQty(l.quantityPer)} {l.component.stockUnit}</> : (
                          <span className="inline-flex items-center gap-1">
                            <CellInput label={`Quantity per (${l.component.stockUnit})`} name="quantityPer" defaultValue={formatQty(l.quantityPer)} inputMode="decimal" className="w-24 text-right" />
                            <span className="text-slate-600">{l.component.stockUnit}</span>
                          </span>
                        )}
                      </td>
                      <td className="px-2 py-1.5">
                        {readOnly || stepChoices.length === 0 ? (
                          <>
                            {stepChoices.find((c) => c.value === l.operationId)?.label ?? "First step"}
                            {!readOnly && <CellHidden name="operationId" value={l.operationId ?? ""} />}
                          </>
                        ) : (
                          <CellSelect label="Used at step" name="operationId" defaultValue={l.operationId ?? ""}
                            options={[{ value: "", label: "First step" }, ...stepChoices]} />
                        )}
                      </td>
                      <td className="px-2 py-1.5">
                        {readOnly ? (l.notes ?? "") : <CellInput label="Note" name="notes" defaultValue={l.notes ?? ""} placeholder="Note" />}
                      </td>
                    </>
                  }
                  actions={!readOnly && <RemoveComponentButton partId={part.id} lineId={l.id} />}
                />
              );
            })}
            {bomLines.length === 0 && (
              <tbody><tr><td colSpan={BOM_COLUMNS.length} className="px-3 py-3 text-slate-600">No materials.</td></tr></tbody>
            )}
          </LineGrid>
          {!readOnly && (
            <div className="flex flex-wrap items-center gap-3" data-testid="bom-add">
              <PartSearchButton
                label="Add material"
                purpose="ANY"
                productClasses={productClasses.map((c) => ({ id: c.id, name: c.name }))}
                intro="Any part, active revisions only. Type the quantity per one of this part first; each Add puts the part on the bill of materials (set its step and note in the grid)."
                quantityLabel="Qty per"
                addedTo="the bill of materials"
                emptyHint="Try fewer words or another filter, or set up the part first."
                onAdd={addBomPartAction.bind(null, part.id)}
              />
              <Link href="/parts/new?type=PURCHASED" className={`text-sm ${link}`}>New purchased part</Link>
              <span className="text-sm text-steel">(bar stock, sheet, hardware)</span>
            </div>
          )}
        </section>
      )}

      {exploded && exploded.rows.length > 0 && (
        <section className="scroll-mt-14 space-y-3" data-testid="part-exploded" id="sec-all-levels" data-jump="All levels">
          <h2 className="text-lg font-semibold">{hasSubLevels ? "All levels" : "Material cost"}</h2>
          <p className="text-sm text-steel">
            Everything that goes into one {partLabel(part)}, at every level, with quantities multiplied through the
            sub-assemblies. Material cost uses each purchased part’s current cost.
          </p>
          <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className={th}>Level</th>
                  <th className={th}>Part</th>
                  <th className={th}>Type</th>
                  <th className={`${th} text-right`}>Qty per assembly</th>
                  <th className={`${th} text-right`}>Material cost</th>
                </tr>
              </thead>
              <tbody>
                {exploded.rows.map((r, i) => (
                  <tr key={i} className="border-t border-slate-100" data-testid="exploded-row">
                    <td className={`${td} tabular-nums`}>{r.level}</td>
                    <td className={td} style={{ paddingLeft: `${1 + (r.level - 1) * 1.5}rem` }}>
                      <Link href={`/parts/${r.part.id}`} className={link}>{partLabel(r.part)}</Link>{" "}
                      <span className="text-steel">{r.part.description}</span>
                    </td>
                    <td className={td}>{PART_TYPE_LABELS[r.part.type]}</td>
                    <td className={`${td} text-right tabular-nums`}>{formatQty(r.quantityPerTop)} {r.part.stockUnit}</td>
                    <td className={`${td} text-right tabular-nums`}>
                      {r.part.type === "PURCHASED" ? (r.extendedCost ? formatMoney(r.extendedCost.toFixed(2)) : "no cost set") : ""}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t border-slate-200 font-semibold">
                  <td className={td} colSpan={4}>Material cost per piece</td>
                  <td className={`${td} text-right tabular-nums`} data-testid="material-cost">{formatMoney(exploded.materialCost.toFixed(2))}</td>
                </tr>
              </tfoot>
            </table>
          </div>
          {exploded.missingCost > 0 && (
            <p className="text-sm text-amber-800">
              {exploded.missingCost} purchased {exploded.missingCost === 1 ? "part has" : "parts have"} no cost yet, so the total is
              low. Set the cost on {exploded.missingCost === 1 ? "that part" : "those parts"}.
            </p>
          )}
        </section>
      )}

      <section className="scroll-mt-14 space-y-2" data-testid="part-used-in" id="sec-used-in" data-jump="Used in">
        <h2 className="text-lg font-semibold">Used in</h2>
        {usedIn.length === 0 ? (
          <p className="text-sm text-steel">Not used in any other part’s bill of materials.</p>
        ) : (
          <ul className="list-disc pl-6 text-sm">
            {usedIn.map((u) => (
              <li key={u.id}>
                <Link href={`/parts/${u.parent.id}`} className={link}>{partLabel(u.parent)}</Link> — {u.parent.description} ·{" "}
                {formatQty(u.quantityPer)} {part.stockUnit} each
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
