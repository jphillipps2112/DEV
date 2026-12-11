import Link from "next/link";
import type { AuthContext } from "@/server/auth/sessions";
import { explodePart, getPartStructure } from "@/server/services/bom";
import { listParts, newerRevisions, partLabel, PART_TYPE_LABELS } from "@/server/services/parts";
import { listWorkCenters } from "@/server/services/work-centers";
import { Badge } from "@/components/ui";
import { formatMoney } from "@/lib/money";
import { formatQty } from "@/lib/quantity";
import {
  AddComponentForm, AddRoutingStepForm, ComponentQuantityForm, RemoveComponentButton, StepButtons, SwitchRevisionButton,
} from "./structure-forms";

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
export async function PartStructure({ auth, part }: { auth: AuthContext; part: Part }) {
  const manufactured = part.type === "MANUFACTURED";
  const [structure, exploded, workCenters, allParts] = await Promise.all([
    getPartStructure(auth, part.id),
    manufactured ? explodePart(auth, part.id) : null,
    manufactured ? listWorkCenters(auth) : [],
    manufactured ? listParts(auth, { usableOnly: true }) : [],
  ]);
  const { operations, bomLines, usedIn } = structure;
  /** Inactive revisions can't be changed: no edit controls. */
  const readOnly = part.revisionStatus === "INACTIVE";
  const newer = await newerRevisions(auth, bomLines.map((l) => l.componentPartId));
  const onList = new Set(bomLines.map((l) => l.componentPartId));
  const stepChoices = operations.map((o) => ({
    value: o.id,
    label: `Step ${o.sequence}${o.workCenter ? ` · ${o.workCenter.name}` : o.description ? ` · ${o.description}` : ""}`,
  }));
  const componentChoices = allParts
    .filter((p) => p.id !== part.id && !onList.has(p.id))
    .map((p) => ({
      id: p.id,
      unit: p.stockUnit,
      label: `${partLabel(p)} — ${p.description} (${PART_TYPE_LABELS[p.type]}, ${p.stockUnit})`,
    }));
  const hasSubLevels = exploded?.rows.some((r) => r.level > 1) ?? false;

  return (
    <div className="space-y-6">
      {manufactured && (
        <section className="space-y-3" data-testid="part-routing">
          <h2 className="text-lg font-semibold">Routing</h2>
          <p className="text-sm text-steel">The usual steps to make one lot of this part, in order.</p>
          {operations.length > 0 && (
            <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 text-slate-600">
                  <tr>
                    <th className={th}>Step</th>
                    <th className={th}>Where</th>
                    <th className={th}>Description</th>
                    <th className={`${th} text-right`}>Setup hrs</th>
                    <th className={`${th} text-right`}>Run min/pc</th>
                    <th className={`${th} text-right`}>Outside cost</th>
                    <th className={th} />
                  </tr>
                </thead>
                <tbody>
                  {operations.map((o, i) => (
                    <tr key={o.id} className="border-t border-slate-100" data-testid="routing-row">
                      <td className={td}>{i + 1}</td>
                      <td className={td}>
                        {o.kind === "OUTSIDE" ? <>Outside{o.vendor ? `: ${o.vendor}` : ""}</> : o.workCenter?.name}
                        {o.workCenter && !o.workCenter.active && <span className="ml-2"><Badge tone="amber">Inactive</Badge></span>}
                      </td>
                      <td className={td}>{o.description ?? "—"}</td>
                      <td className={`${td} text-right tabular-nums`}>{o.kind === "OUTSIDE" ? "—" : formatQty(o.setupHours)}</td>
                      <td className={`${td} text-right tabular-nums`}>{o.kind === "OUTSIDE" ? "—" : formatQty(o.runMinutesPerPiece)}</td>
                      <td className={`${td} text-right tabular-nums`}>
                        {o.kind === "OUTSIDE"
                          ? `${cost(o.costPerPiece)}/pc${o.lotCharge.gt(0) ? ` + ${formatMoney(o.lotCharge.toFixed(2))} lot` : ""}`
                          : "—"}
                      </td>
                      <td className={`${td} text-right`}>
                        {!readOnly && <StepButtons partId={part.id} opId={o.id} first={i === 0} last={i === operations.length - 1} />}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {!readOnly && <AddRoutingStepForm partId={part.id} workCenters={workCenters.filter((w) => w.active).map((w) => ({ value: w.id, label: w.name }))} />}
        </section>
      )}

      {manufactured && (
        <section className="space-y-3" data-testid="part-bom">
          <h2 className="text-lg font-semibold">Bill of materials</h2>
          <p className="text-sm text-steel">
            What one of this part is made from. Quantities are in each component’s stock unit. Manufactured components can have
            their own bill of materials (sub-assemblies).
          </p>
          {bomLines.length > 0 && (
            <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 text-slate-600">
                  <tr>
                    <th className={th}>Component</th>
                    <th className={th}>Description</th>
                    <th className={th}>Type</th>
                    <th className={th}>Qty per · note</th>
                    <th className={th} />
                  </tr>
                </thead>
                <tbody>
                  {bomLines.map((l) => (
                    <tr key={l.id} className="border-t border-slate-100 align-top" data-testid="bom-row">
                      <td className={td}>
                        <Link href={`/parts/${l.component.id}`} className={link}>{partLabel(l.component)}</Link>
                        {!l.component.active && <span className="ml-2"><Badge tone="amber">Archived</Badge></span>}
                        {l.component.revisionStatus !== "ACTIVE" && (
                          <div className="mt-1 space-y-1 text-xs text-amber-900" data-testid="bom-revision-warning">
                            <p>⚠ Uses {l.component.revisionStatus === "DRAFT" ? "a draft" : "an inactive"} revision.
                              {newer.get(l.componentPartId) ? ` ${newer.get(l.componentPartId)!.label} is active.` : ""}</p>
                            {!readOnly && newer.get(l.componentPartId) && (
                              <SwitchRevisionButton partId={part.id} lineId={l.id} label={`Switch to ${newer.get(l.componentPartId)!.revision ? `Rev ${newer.get(l.componentPartId)!.revision}` : newer.get(l.componentPartId)!.label}`} />
                            )}
                          </div>
                        )}
                      </td>
                      <td className={td}>{l.component.description}</td>
                      <td className={td}>{PART_TYPE_LABELS[l.component.type]}</td>
                      <td className={td}>
                        {readOnly ? (
                          <span>{formatQty(l.quantityPer)} {l.component.stockUnit}{l.notes ? ` · ${l.notes}` : ""}</span>
                        ) : (
                        <ComponentQuantityForm
                          partId={part.id}
                          lineId={l.id}
                          quantityPer={formatQty(l.quantityPer)}
                          notes={l.notes ?? ""}
                          unit={l.component.stockUnit}
                          operationId={l.operationId}
                          steps={stepChoices}
                        />
                        )}
                        {l.component.issueMethod === "BACKFLUSH" && <p className="mt-1 text-xs text-steel">Backflushed</p>}
                      </td>
                      <td className={`${td} text-right`}>{!readOnly && <RemoveComponentButton partId={part.id} lineId={l.id} />}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {readOnly ? null : componentChoices.length > 0 ? (
            <AddComponentForm partId={part.id} components={componentChoices} steps={stepChoices} />
          ) : (
            <p className="text-sm text-steel">
              <Link href="/parts/new?type=PURCHASED" className={link}>Add a purchased part</Link> (bar stock, sheet, hardware)
              to use as a component.
            </p>
          )}
        </section>
      )}

      {exploded && exploded.rows.length > 0 && (
        <section className="space-y-3" data-testid="part-exploded">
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

      <section className="space-y-2" data-testid="part-used-in">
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
