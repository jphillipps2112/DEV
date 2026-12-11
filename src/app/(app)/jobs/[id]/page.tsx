import Link from "next/link";
import { chargesForJob } from "@/server/services/misc-charges";
import { producedForJob } from "@/server/services/job-finish";
import { requireAuth } from "@/server/auth/current";
import { hasRole } from "@/server/auth/permissions";
import { getJob } from "@/server/services/jobs";
import { listParts, newerRevisions, partLabel } from "@/server/services/parts";
import { NewerRevisionNote } from "@/components/revision-note";
import { quoteNumberLabel } from "@/server/services/quotes";
import { listWorkCenters } from "@/server/services/work-centers";
import { UserFacingError } from "@/server/services/errors";
import { formatMoney } from "@/lib/money";
import { fmtDue, JobStatusBadge, LateBadge } from "../job-badges";
import { AddStepForm, JobDetailsForm, JobStatusButtons, MoveStepForm, RemoveStepButton } from "./job-editor";
import { FreeformJobTools } from "./freeform-job-tools";
import { AddMaterialForm, BuyForJobForm, IssueMaterialForm, RemoveMaterialButton } from "./job-materials";
import { materialSupply } from "@/server/services/requirements";
import { imageFor } from "@/server/services/images";
import { RecordPicture } from "@/components/record-picture";
import { openLotsFor } from "@/server/services/inventory";
import { STEP_STATUS_LABELS } from "@/server/services/shop-floor";
import { jobActualLabor, jobTimeEntries } from "@/server/services/time-tracking";
import { listRateClasses } from "@/server/services/employees";
import { ActionButton } from "@/components/action-button";
import { reopenStepAction } from "../../shop-floor/actions";
import { CorrectEntry, type EntryRow } from "./job-time";
import { dateToZonedInput, fmtDateTime } from "@/lib/dates";
import { sumDecimalStrings } from "@/lib/decimal-string";
import { shipmentNumberLabel, shipmentsForJob } from "@/server/services/shipping";

export const metadata = { title: "Job — WorkingMan ERP" };


export default async function JobPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ pulled?: string }> }) {
  const auth = await requireAuth();
  const { id } = await params;
  const { pulled } = await searchParams;
  let job;
  try {
    job = await getJob(auth, id);
  } catch (e) {
    if (e instanceof UserFacingError) {
      return <p>Job not found. <Link href="/jobs" className="text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal">Back to jobs</Link></p>;
    }
    throw e;
  }
  const canManage = hasRole(auth, "ADMIN", "OFFICE");
  const newer = job.part.id ? (await newerRevisions(auth, [job.part.id])).get(job.part.id) : undefined;
  const changeable = canManage && job.status !== "SHIPPED" && job.status !== "CANCELLED";
  const [workCenters, shipping, parts] = await Promise.all([
    changeable ? listWorkCenters(auth) : [],
    shipmentsForJob(auth, job.id),
    changeable ? listParts(auth, { usableOnly: true }) : [],
  ]);
  // Alternates for each work center: the active machines listed as able to take its work.
  const alternatesOf = new Map(
    workCenters.map((w) => [w.id, w.alternates.filter((a) => a.active).map((a) => ({ value: a.id, label: a.name }))]),
  );
  const partPicture = job.part.id ? await imageFor(auth, "PART", job.part.id) : null;
  const supply = canManage ? await materialSupply(auth, job.id) : new Map<string, { toBuy: string; onOrder: string; pos: { id: string; label: string }[] }>();
  const lotsByPart = await openLotsFor(auth, job.materials.flatMap((m) => (m.partId && !m.madeInHouse ? [m.partId] : [])));
  const isSubJob = job.parentJob !== null;
  const produced = await producedForJob(auth.companyId, job.id);
  const charges = canManage ? await chargesForJob(auth, job.id) : { charges: [], chargesTotal: "0.00" };
  const canShip = canManage && !isSubJob && ["OPEN", "IN_PROGRESS", "COMPLETE"].includes(job.status);
  // Steps are worked on the Shop floor screen; here Admin and Office can undo a finished step (rule 5).
  const workable = job.status !== "SHIPPED" && job.status !== "CANCELLED";
  const [entries, actualLabor, rateClasses] = await Promise.all([
    jobTimeEntries(auth, job.id),
    canManage ? jobActualLabor(auth, job.id) : null,
    canManage ? listRateClasses(auth) : [],
  ]);
  const stepNo = new Map(job.operations.map((o) => [o.id, o.sequence]));
  const entryRows: EntryRow[] = entries.map((e) => ({
    ...e,
    step: stepNo.get(e.operationId) ?? 0,
    started: fmtDateTime(e.startedAt, auth.timeZone),
    stopped: e.endedAt ? fmtDateTime(e.endedAt, auth.timeZone) : null,
    startedInput: dateToZonedInput(e.startedAt, auth.timeZone),
    stoppedInput: e.endedAt ? dateToZonedInput(e.endedAt, auth.timeZone) : "",
  }));

  return (
    <div className="space-y-6">
      <Link href="/jobs" className="text-sm text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal">← Jobs</Link>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-4">
        {partPicture && <RecordPicture image={partPicture} alt={`${partLabel(job.part)} picture`} />}
        <div className="space-y-1">
          <h1 className="flex flex-wrap items-center gap-3 text-2xl font-semibold">
            {job.label} <JobStatusBadge status={job.status} /> {job.late && <LateBadge />}
            {job.short > 0 && (
              <span className="rounded bg-red-700 px-2 py-0.5 text-sm font-semibold text-white" data-testid="short-badge">
                Short {job.short.toLocaleString("en-US")} pcs
              </span>
            )}
          </h1>
          <p className="flex flex-wrap items-center gap-2 text-lg">
            {job.part.id && canManage ? (
              <Link href={`/parts/${job.part.id}`} className="text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal">{partLabel(job.part)}</Link>
            ) : (
              partLabel(job.part)
            )}{" "}
            — {job.part.description}
            {job.freeform && <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">Quick job</span>}
          </p>
          <NewerRevisionNote newer={newer} link={canManage} />
          <p className="text-slate-600">
            {!job.customer ? "For stock" : canManage ? <Link href={`/customers/${job.customer.id}`} className="text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal">{job.customer.name}</Link> : job.customer.name}
            {job.parentJob && (
              <> · sub-job of <Link href={`/jobs/${job.parentJob.id}`} className="text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal" data-testid="parent-job">{job.parentJob.label}</Link></>
            )}
            {job.quote && canManage && (
              <> · from <Link href={`/quotes/${job.quote.id}`} className="text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal">{quoteNumberLabel(job.quote.number)}</Link></>
            )}
          </p>
        </div>
        </div>
        <div className="flex flex-wrap items-start gap-2">
          <Link href={`/jobs/${job.id}/print`} target="_blank" className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm hover:bg-slate-100">
            Print traveler
          </Link>
          {job.materials.some((m) => !m.madeInHouse) && (
            <Link href={`/jobs/${job.id}/pull-ticket`} target="_blank" className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm hover:bg-slate-100">
              Pull ticket
            </Link>
          )}
          {canManage && (
            <JobStatusButtons jobId={job.id} canCancel={changeable} canReopen={job.status === "CANCELLED"} />
          )}
        </div>
      </div>

      {canManage && job.freeform && (
        <FreeformJobTools jobId={job.id} number={job.part.partNumber} description={job.part.description} canEdit={changeable} />
      )}

      {job.salesOrder && (
        <dl className="grid gap-4 rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm sm:grid-cols-5" data-testid="job-sales-order">
          <div>
            <dt className="text-slate-500">Sales order</dt>
            <dd className="font-semibold">
              {canManage ? (
                <Link href={`/sales-orders/${job.salesOrder.id}`} className="text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal">{job.salesOrder.label}</Link>
              ) : job.salesOrder.label}
              <span className="font-normal text-slate-600"> · line {job.salesOrder.lineNumber}</span>
            </dd>
          </div>
          <div><dt className="text-slate-500">Customer PO</dt><dd className="font-semibold">{job.salesOrder.customerPo ?? "—"}</dd></div>
          <div><dt className="text-slate-500">Entered</dt><dd>{fmtDue(job.salesOrder.enteredAt)}</dd></div>
          <div><dt className="text-slate-500">Need by</dt><dd>{job.salesOrder.needBy ? fmtDue(job.salesOrder.needBy) : "—"}</dd></div>
          <div><dt className="text-slate-500">Promised</dt><dd>{job.salesOrder.promiseDate ? fmtDue(job.salesOrder.promiseDate) : "—"}</dd></div>
        </dl>
      )}

      <dl className="grid gap-4 rounded-lg border border-slate-200 bg-white p-5 sm:grid-cols-4">
        <div data-testid="job-quantity">
          <dt className="text-sm text-slate-500">{job.stockQuantity > 0 ? "Make" : "Quantity"}</dt>
          <dd className="text-lg font-semibold">{job.quantity.toLocaleString("en-US")}</dd>
          {job.stockQuantity > 0 && (
            <dd className="text-sm text-slate-600">
              {job.customer ? `${job.orderQuantity.toLocaleString("en-US")} for the order · ${job.stockQuantity.toLocaleString("en-US")} for stock` : "All for stock"}
            </dd>
          )}
          {produced.quantity.gt(0) && <dd className="text-sm font-medium text-green-800" data-testid="put-into-stock">{produced.quantity.toString()} put into stock</dd>}
        </div>
        <div><dt className="text-sm text-slate-500">Due</dt><dd className={`text-lg font-semibold ${job.late ? "text-red-700" : ""}`}>{fmtDue(job.dueDate)}</dd></div>
        <div><dt className="text-sm text-slate-500">Material</dt><dd className="text-lg">{job.part.material ?? "—"}</dd></div>
        {canManage ? (
          <div>
            <dt className="text-sm text-slate-500">Price</dt>
            <dd className="text-lg font-semibold">{job.customer ? <>{formatMoney(job.unitPrice!)} each · {formatMoney(job.total!)}</> : "For stock"}</dd>
          </div>
        ) : (
          <div><dt className="text-sm text-slate-500">Customer PO</dt><dd className="text-lg">{job.customerPo ?? "—"}</dd></div>
        )}
      </dl>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Routing</h2>
        {job.operations.length === 0 ? (
          <p className="text-slate-600">No steps yet.</p>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="px-4 py-2 font-medium">Seq</th>
                  <th className="px-4 py-2 font-medium">Where</th>
                  <th className="px-4 py-2 font-medium">Description</th>
                  <th className="px-4 py-2 text-right font-medium">Setup hrs</th>
                  <th className="px-4 py-2 text-right font-medium">Run min/pc</th>
                  <th className="px-4 py-2 font-medium">Progress</th>
                  {changeable && <th className="px-4 py-2" />}
                </tr>
              </thead>
              <tbody>
                {job.operations.map((o) => (
                  <tr key={o.id} className="border-t border-slate-100" data-testid="job-step-row">
                    <td className="px-4 py-2">{o.sequence}</td>
                    <td className="px-4 py-2">
                      {o.kind === "OUTSIDE" ? <>Outside{o.vendor ? `: ${o.vendor}` : ""}</> : o.workCenter?.name}
                    </td>
                    <td className="px-4 py-2">
                      {o.description ?? "—"}
                      {o.forPart && <span className="block text-xs text-slate-500">for {o.forPart}</span>}
                    </td>
                    <td className="px-4 py-2 text-right tabular-nums">{o.kind === "OUTSIDE" ? "—" : o.setupHours}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{o.kind === "OUTSIDE" ? "—" : o.runMinutesPerPiece}</td>
                    <td className="px-4 py-2">
                      <span data-testid="step-progress">
                        <span className={o.status === "DONE" ? "font-semibold text-green-800" : o.status === "IN_PROGRESS" ? "font-medium text-blue-800" : ""}>
                          {STEP_STATUS_LABELS[o.status]}
                        </span>
                        {o.status !== "PENDING" && ` · ${o.quantityDone.toLocaleString("en-US")} good`}
                        {o.scrapQuantity > 0 && ` · ${o.scrapQuantity} scrap`}
                        {o.kind === "WORK_CENTER" && Number(o.setupHours) > 0 && o.status !== "PENDING" && (o.setupDone ? " · setup ✓" : " · setup not complete")}
                        {o.completedByName && ` · ${o.completedByName}`}
                      </span>
                      {workable && canManage && o.status === "DONE" && (
                        <span className="ml-2"><ActionButton action={reopenStepAction.bind(null, job.id, o.id)}>Undo</ActionButton></span>
                      )}
                    </td>
                    {changeable && (
                      <td className="px-4 py-2 text-right">
                        <div className="flex flex-col items-end gap-1">
                          {o.kind === "WORK_CENTER" && o.status !== "DONE" && o.workCenter && (alternatesOf.get(o.workCenter.id)?.length ?? 0) > 0 && (
                            <MoveStepForm jobId={job.id} opId={o.id} alternates={alternatesOf.get(o.workCenter.id)!} />
                          )}
                          {o.status === "PENDING" && <RemoveStepButton jobId={job.id} opId={o.id} />}
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="text-xs text-slate-500">Time and pieces are recorded on the <Link href="/shop-floor" className="underline">Shop floor</Link> screen.</p>
        {changeable && (
          <AddStepForm jobId={job.id} workCenters={workCenters.map((w) => ({ value: w.id, label: w.name }))} />
        )}
      </section>

      {pulled && (
        <p role="status" className="rounded-md border border-green-300 bg-green-50 px-4 py-2 text-sm" data-testid="pulled-note">
          Material pulled.{" "}
          <Link href={`/jobs/${job.id}/pull-ticket`} target="_blank" className="font-medium underline">Print the pull ticket</Link>
        </p>
      )}
      <section className="space-y-3" data-testid="job-materials">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">Materials</h2>
          {canManage && workable && job.materials.some((m) => !m.madeInHouse) && (
            <Link href={`/jobs/${job.id}/pull`} className="rounded-md bg-safety px-3 py-1.5 text-sm font-medium text-charcoal hover:bg-safety-dark">
              Check stock &amp; pull material
            </Link>
          )}
        </div>
        {job.materials.length === 0 ? (
          <p className="text-slate-600">No materials listed.</p>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="px-4 py-2 font-medium">Material</th>
                  <th className="px-4 py-2 font-medium">Step · issue</th>
                  <th className="px-4 py-2 text-right font-medium">Per piece</th>
                  <th className="px-4 py-2 text-right font-medium">For {job.quantity.toLocaleString("en-US")} pcs</th>
                  <th className="px-4 py-2 font-medium">Issued</th>
                  {canManage && <th className="px-4 py-2 text-right font-medium">Unit cost</th>}
                  {changeable && <th className="px-4 py-2" />}
                </tr>
              </thead>
              <tbody>
                {job.materials.map((m) => (
                  <tr key={m.id} className="border-t border-slate-100" data-testid="job-material-row">
                    <td className="px-4 py-2">
                      {m.description}
                      {m.forPart && <span className="block text-xs text-slate-500">for {m.forPart}</span>}
                      {m.notes && <span className="block text-xs text-slate-500">{m.notes}</span>}
                      {(() => {
                        const sup = supply.get(m.id);
                        if (!sup || (sup.toBuy === "0" && sup.onOrder === "0")) return null;
                        return (
                          <span className="block text-xs text-slate-600" data-testid="material-supply">
                            {sup.toBuy !== "0" && <>To buy {sup.toBuy} {m.unit} (<Link href="/purchasing/requirements" className="underline">requirements</Link>) </>}
                            {sup.onOrder !== "0" && (
                              <>On order {sup.onOrder} {m.unit}:{" "}
                                {sup.pos.map((p, i) => <span key={p.id}>{i > 0 && ", "}<Link href={`/purchasing/${p.id}`} className="underline">{p.label}</Link></span>)}
                              </>
                            )}
                          </span>
                        );
                      })()}
                      {changeable && workable && !m.madeInHouse && <BuyForJobForm jobId={job.id} materialId={m.id} unit={m.unit} />}
                    </td>
                    <td className="px-4 py-2">
                      {m.madeInHouse ? "—" : <>{m.step === null ? "First step" : `Step ${m.step}`} · {m.issueMethod === "BACKFLUSH" ? "backflush" : "by hand"}</>}
                    </td>
                    <td className="px-4 py-2 text-right tabular-nums">{m.quantityPer} {m.unit}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{m.required} {m.unit}</td>
                    <td className="px-4 py-2" data-testid="material-issued">
                      {m.stocked && !m.madeInHouse ? (
                        <div className="space-y-1">
                          <span className="tabular-nums">{m.issued} {m.unit}</span>
                          {workable && (
                            <IssueMaterialForm
                              key={`${m.id}-${m.issued}`}
                              jobId={job.id}
                              materialId={m.id}
                              unit={m.unit}
                              suggested={m.toIssue}
                              lots={lotsByPart.get(m.partId!) ?? []}
                              canReturn={m.issued !== "0"}
                            />
                          )}
                        </div>
                      ) : (
                        <span className="text-slate-500">{m.madeInHouse ? "—" : "not stocked"}</span>
                      )}
                    </td>
                    {canManage && (
                      <td className="px-4 py-2 text-right tabular-nums">
                        {m.madeInHouse ? "made in house" : m.unitCost !== null ? `$${m.unitCost}/${m.unit}` : "—"}
                      </td>
                    )}
                    {changeable && <td className="px-4 py-2 text-right"><RemoveMaterialButton jobId={job.id} materialId={m.id} /></td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {changeable && (
          <AddMaterialForm
            jobId={job.id}
            parts={parts.map((p) => ({ id: p.id, label: `${partLabel(p)} — ${p.description}`, unit: p.stockUnit }))}
            steps={job.operations.map((o) => ({
              value: o.id,
              label: `Step ${o.sequence} · ${o.kind === "OUTSIDE" ? (o.description ?? "Outside") : (o.workCenter?.name ?? "")}`,
            }))}
          />
        )}
      </section>

      {job.subJobs.length > 0 && (
        <section className="space-y-3" data-testid="sub-jobs">
          <h2 className="text-lg font-semibold">Sub-jobs</h2>
          <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="px-4 py-2 font-medium">Job</th>
                  <th className="px-4 py-2 font-medium">Part</th>
                  <th className="px-4 py-2 text-right font-medium">Qty</th>
                  <th className="px-4 py-2 font-medium">Status</th>
                  <th className="px-4 py-2 font-medium">Steps done</th>
                  {canManage && <th className="px-4 py-2 text-right font-medium">Planned cost</th>}
                </tr>
              </thead>
              <tbody>
                {job.subJobs.map((s) => (
                  <tr key={s.id} className="border-t border-slate-100" data-testid="sub-job-row">
                    <td className="px-4 py-2"><Link href={`/jobs/${s.id}`} className="font-medium text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal">{s.label}</Link></td>
                    <td className="px-4 py-2">{partLabel(s.part)} — {s.part.description}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{s.quantity.toLocaleString("en-US")}</td>
                    <td className="px-4 py-2"><JobStatusBadge status={s.status} /></td>
                    <td className="px-4 py-2">{s.stepsDone} of {s.steps}</td>
                    {canManage && <td className="px-4 py-2 text-right tabular-nums">{formatMoney(s.plannedTotal!)}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {job.plannedCost && (
        <section className="space-y-2 rounded-lg border border-slate-200 bg-white p-5" data-testid="planned-cost">
          <h2 className="text-lg font-semibold">Planned cost</h2>
          <dl className="grid gap-3 sm:grid-cols-5">
            <div><dt className="text-sm text-slate-500">Labor</dt><dd className="tabular-nums">{formatMoney(job.plannedCost.labor)}</dd></div>
            <div><dt className="text-sm text-slate-500">Outside</dt><dd className="tabular-nums">{formatMoney(job.plannedCost.outside)}</dd></div>
            <div><dt className="text-sm text-slate-500">Material</dt><dd className="tabular-nums">{formatMoney(job.plannedCost.material)}</dd></div>
            <div><dt className="text-sm text-slate-500">This job</dt><dd className="font-semibold tabular-nums">{formatMoney(job.plannedCost.total)}</dd></div>
            <div><dt className="text-sm text-slate-500">Per piece</dt><dd className="tabular-nums">{formatMoney(job.plannedCost.perPiece)}</dd></div>
          </dl>
          {job.actualMaterial && (
            <p data-testid="actual-material">
              Material used so far: <span className="font-semibold">{formatMoney(job.actualMaterial)}</span>
              <span className="text-slate-600"> (planned {formatMoney(job.plannedCost.material)})</span>
            </p>
          )}
          {actualLabor && (
            <p data-testid="actual-labor">
              Labor and machine so far: <span className="font-semibold">{formatMoney(actualLabor.labor.add(actualLabor.machine).toFixed(2))}</span>
              <span className="text-slate-600"> (labor {formatMoney(actualLabor.labor.toFixed(2))} + machine {formatMoney(actualLabor.machine.toFixed(2))}; planned {formatMoney(job.plannedCost.labor)})</span>
              {actualLabor.missing > 0 && <span className="text-amber-700"> · {actualLabor.missing} time {actualLabor.missing === 1 ? "entry has" : "entries have"} no pay or machine rate</span>}
            </p>
          )}
          {charges.charges.length > 0 && (
            <p data-testid="job-charges">
              Order line charges (billed on the order):{" "}
              {charges.charges.map((c, i) => <span key={c.id}>{i > 0 && ", "}{c.description} <span className="font-semibold">{formatMoney(c.amount)}</span></span>)}
            </p>
          )}
          <p>
            <Link href={`/jobs/${job.id}/cost`} target="_blank" className="font-medium text-charcoal underline decoration-steel/50 underline-offset-2">
              Job cost summary (estimate vs actual, profit)
            </Link>
          </p>
          {job.plannedRollUp && (
            <p data-testid="planned-rollup">
              With sub-jobs: <span className="font-semibold">{formatMoney(job.plannedRollUp)}</span>
              {job.total && <span className="text-slate-600"> · price {formatMoney(job.total)}</span>}
            </p>
          )}
          {job.plannedCost.missing > 0 && (
            <p className="text-sm text-amber-700">
              {job.plannedCost.missing} {job.plannedCost.missing === 1 ? "item has" : "items have"} no rate or cost, so this is low.
            </p>
          )}
          <p className="text-xs text-slate-500">Planned from the steps and materials at the rates when they were added. “Used so far” is material issued from stock (less returns) plus non-stock purchases for this job; labor and machine come from time clocked on the shop floor.</p>
        </section>
      )}

      {entryRows.length > 0 && (
        <section className="space-y-3" data-testid="job-time">
          <h2 className="text-lg font-semibold">Time on this job</h2>
          <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="px-3 py-2 font-medium">Step</th>
                  <th className="px-3 py-2 font-medium">Who</th>
                  <th className="px-3 py-2 font-medium">Doing</th>
                  <th className="px-3 py-2 font-medium">Started</th>
                  <th className="px-3 py-2 font-medium">Stopped</th>
                  <th className="px-3 py-2 text-right font-medium">Hours</th>
                  <th className="px-3 py-2 text-right font-medium">Good</th>
                  <th className="px-3 py-2 font-medium">Scrap</th>
                  {auth.role === "ADMIN" && <th className="px-3 py-2 text-right font-medium">Cost</th>}
                  {canManage && <th className="px-3 py-2" />}
                </tr>
              </thead>
              <tbody>
                {entryRows.map((e) => (
                  <tr key={e.id} className="border-t border-slate-100 align-top" data-testid="time-entry-row">
                    <td className="px-3 py-2">{e.step}</td>
                    <td className="px-3 py-2">{e.employeeName}</td>
                    <td className="px-3 py-2">
                      {e.kind === "SETUP" ? "Setup" : "Production"}
                      {e.setupComplete && <span className="block text-xs text-green-800">setup complete</span>}
                      {e.rateClassName && e.rateClassName !== "Regular" && <span className="block text-xs text-slate-500">{e.rateClassName}</span>}
                    </td>
                    <td className="px-3 py-2">{e.started}</td>
                    <td className="px-3 py-2">{e.stopped ?? <span className="font-medium text-blue-800">clocked on</span>}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{e.hours ?? "—"}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{e.good}</td>
                    <td className="px-3 py-2">
                      {e.scrap > 0 ? `${e.scrap} · ${e.scrapReason}${e.scrapNote ? ` (${e.scrapNote})` : ""}` : "—"}
                    </td>
                    {auth.role === "ADMIN" && (
                      <td className="px-3 py-2 text-right tabular-nums">
                        {e.stopped ? (e.missingRate ? <span className="text-amber-700">rate missing</span> : formatMoney(sumDecimalStrings([e.laborCost ?? "0", e.machineCost ?? "0"]))) : "—"}
                      </td>
                    )}
                    {canManage && (
                      <td className="px-3 py-2">
                        {e.stopped && workable && <CorrectEntry jobId={job.id} entry={e} rateClasses={rateClasses} />}
                        {e.correctedByName && <span className="block text-xs text-slate-500">corrected by {e.correctedByName}</span>}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {isSubJob ? (
        <p className="text-sm text-slate-600">This sub-job ships as part of {job.parentJob!.label}.</p>
      ) : !job.customer ? (
        <p className="text-sm text-slate-600">Made for stock: when the last step is finished, the good pieces go into stock.</p>
      ) : (
      <section className="space-y-3" data-testid="job-shipping">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">
            Shipping{" "}
            <span className="text-base font-normal text-slate-600">
              · {shipping.shipped.toLocaleString("en-US")} of {job.orderQuantity.toLocaleString("en-US")} shipped
            </span>
          </h2>
          {canShip && (
            <Link href={`/shipments/new?job=${job.id}`} className="rounded-md bg-safety px-4 py-2 text-sm font-medium text-charcoal hover:bg-safety-dark">
              Ship
            </Link>
          )}
        </div>
        {shipping.shipments.length > 0 && (
          <ul className="space-y-1 text-sm">
            {shipping.shipments.map((sh) => (
              <li key={sh.id}>
                <Link href={`/shipments/${sh.id}`} className="text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal">{shipmentNumberLabel(sh.number)}</Link>
                {" "}· {fmtDue(sh.shipDate)} · {sh.quantity.toLocaleString("en-US")} pcs
                {sh.finalShipment && " · final"}
                {sh.status === "VOIDED" && <span className="ml-1 text-slate-500">(void)</span>}
              </li>
            ))}
          </ul>
        )}
      </section>
      )}

      {changeable ? (
        <section className="space-y-3 rounded-lg border border-slate-200 bg-white p-5">
          <h2 className="text-lg font-semibold">Details</h2>
          <JobDetailsForm
            jobId={job.id}
            values={{ dueDate: job.dueDate.toISOString().slice(0, 10), customerPo: job.customerPo ?? "", notes: job.notes ?? "" }}
            stock={job.part.id && !isSubJob && job.status !== "COMPLETE" && job.subJobs.length === 0 ? { quantity: job.stockQuantity, stockOnly: !job.customer } : null}
          />
        </section>
      ) : (
        job.notes && <p className="whitespace-pre-line"><span className="font-medium">Notes:</span> {job.notes}</p>
      )}
    </div>
  );
}

