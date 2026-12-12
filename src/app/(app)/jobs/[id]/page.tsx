import Link from "next/link";
import { RecordHeaderCard } from "@/components/record-card";
import { chargesForJob } from "@/server/services/misc-charges";
import { producedForJob } from "@/server/services/job-finish";
import { requireAuth } from "@/server/auth/current";
import { hasRole } from "@/server/auth/permissions";
import { getJob } from "@/server/services/jobs";
import { newerRevisions, partLabel } from "@/server/services/parts";
import { listProductClasses } from "@/server/services/product-classes";
import { NewerRevisionNote } from "@/components/revision-note";
import { quoteNumberLabel } from "@/server/services/quotes";
import { listWorkCenters } from "@/server/services/work-centers";
import { UserFacingError } from "@/server/services/errors";
import { formatMoney } from "@/lib/money";
import { fmtDue, JobStatusBadge, LateBadge } from "../job-badges";
import { JobAddStepRow, JobStatusButtons, MoveStepForm, RemoveStepButton } from "./job-editor";
import { AutoSaveForm, CellInput, CellTextArea, EditableRow, HeaderField, LineGrid, type GridColumn } from "@/components/line-grid";
import { updateJobDetailsAction, updateJobMaterialAction, updateJobOperationAction } from "../actions";
import { FreeformJobTools } from "./freeform-job-tools";
import { JobAddButtons, BuyForJobForm, IssueMaterialForm, RemoveMaterialButton, ReserveStockButton } from "./job-materials";
import { MaterialStatusCell, MaterialSummary } from "./material-status";
import { jobMaterialStatus, MATERIAL_STATE_LABELS } from "@/server/services/job-material-status";
import { imageFor } from "@/server/services/images";
import { RecordPicture } from "@/components/record-picture";
import { openLotsFor } from "@/server/services/inventory";
import { STEP_STATUS_LABELS } from "@/server/services/shop-floor";
import { jobActualLabor, jobTimeEntries } from "@/server/services/time-tracking";
import { listRateClasses } from "@/server/services/employees";
import { ActionButton } from "@/components/action-button";
import { reopenStepAction } from "../../shop-floor/actions";
import { CorrectEntry, type EntryRow } from "./job-time";
import { listScrapReasons } from "@/server/services/scrap-reasons";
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
  const [workCenters, shipping, productClasses] = await Promise.all([
    changeable ? listWorkCenters(auth) : [],
    shipmentsForJob(auth, job.id),
    changeable ? listProductClasses(auth) : [],
  ]);
  // Alternates for each work center: the active machines listed as able to take its work.
  const alternatesOf = new Map(
    workCenters.map((w) => [w.id, w.alternates.filter((a) => a.active).map((a) => ({ value: a.id, label: a.name }))]),
  );
  const partPicture = job.part.id ? await imageFor(auth, "PART", job.part.id) : null;
  const status = await jobMaterialStatus(auth, job.id);
  const uncovered = [...status.values()].filter((s) => s.state === "NEEDS_ACTION").length;
  const lotsByPart = await openLotsFor(auth, job.materials.flatMap((m) => (m.partId && !m.madeInHouse ? [m.partId] : [])));
  const isSubJob = job.parentJob !== null;
  const produced = await producedForJob(auth.companyId, job.id);
  const charges = canManage ? await chargesForJob(auth, job.id) : { charges: [], chargesTotal: "0.00" };
  const canShip = canManage && !isSubJob && ["OPEN", "IN_PROGRESS", "COMPLETE"].includes(job.status);
  // Steps are worked on the Shop floor screen; here Admin and Office can undo a finished step (rule 5).
  const workable = job.status !== "SHIPPED" && job.status !== "CANCELLED";
  const [entries, actualLabor, rateClasses, scrapReasons] = await Promise.all([
    jobTimeEntries(auth, job.id),
    canManage ? jobActualLabor(auth, job.id) : null,
    canManage ? listRateClasses(auth) : [],
    canManage ? listScrapReasons(auth) : [],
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

  const link = "text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal";
  const stockEditable = job.part.id && !isSubJob && job.status !== "COMPLETE" && job.subJobs.length === 0;
  const showCosts = canManage;
  const stepColumns: GridColumn[] = [
    { label: "Seq" }, { label: "Where" }, { label: "Description" },
    { label: "Setup hrs", right: true }, { label: "Run min/pc", right: true },
    ...(showCosts ? [{ label: "Outside $/pc", right: true }, { label: "Lot charge $", right: true }] : []),
    { label: "Progress" }, { label: "" },
  ];
  const materialColumns: GridColumn[] = [
    { label: "Material" }, { label: "Step · issue" }, { label: "Per piece", right: true },
    { label: `For ${job.quantity.toLocaleString("en-US")} pcs`, right: true }, { label: "Status" }, { label: "Issued" },
    ...(showCosts ? [{ label: "Unit cost", right: true }] : []),
    { label: "" },
  ];

  return (
    <div className="space-y-6">
      <Link href="/jobs" className={`text-sm ${link}`}>← Jobs</Link>

      {/* Header: the job as a whole */}
      <RecordHeaderCard>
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
                {job.part.id && canManage ? <Link href={`/parts/${job.part.id}`} className={link}>{partLabel(job.part)}</Link> : partLabel(job.part)}{" "}
                — {job.part.description}
                {job.freeform && <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">Quick job</span>}
              </p>
              <NewerRevisionNote newer={newer} link={canManage} />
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
            {canManage && <JobStatusButtons jobId={job.id} canCancel={changeable} canReopen={job.status === "CANCELLED"} />}
          </div>
        </div>

        <div className="grid gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-4">
          <HeaderField label="For">
            {!job.customer ? "Stock" : canManage ? <Link href={`/customers/${job.customer.id}`} className={link}>{job.customer.name}</Link> : job.customer.name}
            {job.parentJob && <span className="block text-sm">sub-job of <Link href={`/jobs/${job.parentJob.id}`} className={link} data-testid="parent-job">{job.parentJob.label}</Link></span>}
            {job.quote && canManage && <span className="block text-sm">from <Link href={`/quotes/${job.quote.id}`} className={link}>{quoteNumberLabel(job.quote.number)}</Link></span>}
          </HeaderField>
          <div data-testid="job-quantity">
          <HeaderField label={job.stockQuantity > 0 ? "Make" : "Quantity"}>
            <div>
              <span className="text-lg font-semibold">{job.quantity.toLocaleString("en-US")}</span>
              {job.stockQuantity > 0 && (
                <span className="block text-sm text-slate-600">
                  {job.customer ? `${job.orderQuantity.toLocaleString("en-US")} for the order · ${job.stockQuantity.toLocaleString("en-US")} for stock` : "All for stock"}
                </span>
              )}
              {produced.quantity.gt(0) && <span className="block text-sm font-medium text-green-800" data-testid="put-into-stock">{produced.quantity.toString()} put into stock</span>}
            </div>
          </HeaderField>
          </div>
          <HeaderField label="Product class">{job.part.productClass ?? "—"}</HeaderField>
          {canManage && (
            <HeaderField label="Price">
              <span className="font-semibold">{job.customer ? <>{formatMoney(job.unitPrice!)} each · {formatMoney(job.total!)}</> : "For stock"}</span>
            </HeaderField>
          )}
        </div>

        {job.salesOrder && (
          <dl className={`grid gap-4 rounded-md border border-slate-200 bg-slate-50 p-3 text-sm ${changeable ? "sm:grid-cols-4" : "sm:grid-cols-5"}`} data-testid="job-sales-order">
            <div>
              <dt className="text-slate-500">Sales order</dt>
              <dd className="font-semibold">
                {canManage ? <Link href={`/sales-orders/${job.salesOrder.id}`} className={link}>{job.salesOrder.label}</Link> : job.salesOrder.label}
                <span className="font-normal text-slate-600"> · line {job.salesOrder.lineNumber}</span>
              </dd>
            </div>
            {/* When the job can change, the customer PO is edited in the boxes below instead. */}
            {!changeable && <div><dt className="text-slate-500">Customer PO</dt><dd className="font-semibold">{job.salesOrder.customerPo ?? "—"}</dd></div>}
            <div><dt className="text-slate-500">Entered</dt><dd>{fmtDue(job.salesOrder.enteredAt)}</dd></div>
            <div><dt className="text-slate-500">Need by</dt><dd>{job.salesOrder.needBy ? fmtDue(job.salesOrder.needBy) : "—"}</dd></div>
            <div><dt className="text-slate-500">Promised</dt><dd>{job.salesOrder.promiseDate ? fmtDue(job.salesOrder.promiseDate) : "—"}</dd></div>
          </dl>
        )}

        {changeable ? (
          <AutoSaveForm action={updateJobDetailsAction.bind(null, job.id)} testId="job-header" className="space-y-1">
            <div className="grid gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-4">
              <HeaderField label="Due date">
                <CellInput label="Due date" name="dueDate" type="date" required defaultValue={job.dueDate.toISOString().slice(0, 10)}
                  className={`-mx-1.5 w-44 ${job.late ? "text-red-700" : ""}`} />
              </HeaderField>
              {job.customer && (
                <HeaderField label="Customer PO">
                  <CellInput label="Customer PO" name="customerPo" defaultValue={job.customerPo ?? ""} className="-mx-1.5" />
                </HeaderField>
              )}
              {stockEditable && (
                <HeaderField label={job.customer ? "Extra for stock" : "Quantity to make for stock"}>
                  <CellInput label={job.customer ? "Extra for stock" : "Quantity to make for stock"} name="stockQuantity" inputMode="numeric"
                    defaultValue={job.stockQuantity || ""} placeholder="none" className="-mx-1.5 w-28 text-right" />
                </HeaderField>
              )}
              <HeaderField label="Notes (printed on the traveler)" wide>
                <CellTextArea label="Notes (printed on the traveler)" name="notes" defaultValue={job.notes ?? ""} className="-mx-1.5" />
              </HeaderField>
            </div>
          </AutoSaveForm>
        ) : (
          <div className="grid gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-4">
            <HeaderField label="Due date"><span className={job.late ? "font-semibold text-red-700" : ""}>{fmtDue(job.dueDate)}</span></HeaderField>
            {job.customer && <HeaderField label="Customer PO">{job.customerPo ?? "—"}</HeaderField>}
            {job.notes && <HeaderField label="Notes" wide><span className="whitespace-pre-line">{job.notes}</span></HeaderField>}
          </div>
        )}
      </RecordHeaderCard>

      {canManage && job.freeform && (
        <FreeformJobTools jobId={job.id} number={job.part.partNumber} description={job.part.description} canEdit={changeable} />
      )}

      <section className="scroll-mt-14 space-y-2" id="sec-routing" data-jump="Routing">
        <h2 className="text-lg font-semibold">Routing</h2>
        <LineGrid columns={stepColumns} testId="job-steps">
          {job.operations.map((o) => {
            const editable = changeable && o.status !== "DONE";
            const outside = o.kind === "OUTSIDE";
            const alternates = o.workCenter ? (alternatesOf.get(o.workCenter.id) ?? []) : [];
            const num = (label: string, name: string, value: string, w = "w-20") =>
              editable ? <CellInput label={label} name={name} defaultValue={value} inputMode="decimal" className={`${w} text-right tabular-nums`} /> : value;
            return (
              <EditableRow
                key={o.id}
                testId="job-step-row"
                values={{
                  Seq: o.sequence, Where: outside ? `Outside${o.vendor ? `: ${o.vendor}` : ""}` : o.workCenter?.name, Description: o.description,
                  "Setup hrs": outside ? null : o.setupHours, "Run min/pc": outside ? null : o.runMinutesPerPiece,
                  "Outside $/pc": outside ? o.outsideCostPerPiece : null, "Lot charge $": outside ? o.outsideLotCharge : null,
                  Progress: STEP_STATUS_LABELS[o.status],
                }}
                colSpan={stepColumns.length}
                action={editable ? updateJobOperationAction.bind(null, job.id, o.id) : undefined}
                cells={
                  <>
                    <td className="px-2 py-1.5 tabular-nums">{o.sequence}</td>
                    <td className="px-2 py-1.5">
                      {outside ? (
                        <>Outside{editable ? <CellInput label="Vendor" name="vendor" defaultValue={o.vendor ?? ""} placeholder="Vendor" className="mt-0.5" /> : o.vendor ? `: ${o.vendor}` : ""}</>
                      ) : o.workCenter?.name}
                    </td>
                    <td className="px-2 py-1.5">
                      {editable ? (
                        <CellInput label={outside ? "Service" : "Step description"} name="description" defaultValue={o.description ?? ""} />
                      ) : (o.description ?? "—")}
                      {o.forPart && <span className="block text-xs text-slate-500">for {o.forPart}</span>}
                    </td>
                    <td className="px-2 py-1.5 text-right tabular-nums">{outside ? "—" : num("Setup hours", "setupHours", o.setupHours)}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums">{outside ? "—" : num("Run min/pc", "runMinutesPerPiece", o.runMinutesPerPiece)}</td>
                    {showCosts && (
                      <>
                        <td className="px-2 py-1.5 text-right tabular-nums">{outside ? num("Cost/pc ($)", "outsideCostPerPiece", o.outsideCostPerPiece ?? "0", "w-24") : "—"}</td>
                        <td className="px-2 py-1.5 text-right tabular-nums">{outside ? num("Lot charge ($)", "outsideLotCharge", o.outsideLotCharge ?? "0", "w-24") : "—"}</td>
                      </>
                    )}
                    <td className="px-2 py-1.5">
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
                  </>
                }
                actions={
                  changeable && (
                    <div className="flex flex-col items-end gap-1">
                      {o.kind === "WORK_CENTER" && o.status !== "DONE" && alternates.length > 0 && (
                        <MoveStepForm jobId={job.id} opId={o.id} alternates={alternates} />
                      )}
                      {o.status === "PENDING" && <RemoveStepButton jobId={job.id} opId={o.id} />}
                    </div>
                  )
                }
              />
            );
          })}
          {job.operations.length === 0 && !changeable && (
            <tbody><tr><td colSpan={stepColumns.length} className="px-3 py-3 text-slate-600">No steps yet.</td></tr></tbody>
          )}
          {changeable && <JobAddStepRow jobId={job.id} workCenters={workCenters.map((w) => ({ value: w.id, label: w.name }))} showCosts={showCosts} />}
        </LineGrid>
        <p className="text-xs text-slate-500">Time and pieces are recorded on the <Link href="/shop-floor" className="underline">Shop floor</Link> screen. Finished steps can&rsquo;t be changed.</p>
      </section>

      {pulled && (
        <p role="status" className="rounded-md border border-green-300 bg-green-50 px-4 py-2 text-sm" data-testid="pulled-note">
          Material pulled.{" "}
          <Link href={`/jobs/${job.id}/pull-ticket`} target="_blank" className="font-medium underline">Print the pull ticket</Link>
        </p>
      )}
      <section className="scroll-mt-14 space-y-2" data-testid="job-materials" id="sec-materials" data-jump="Materials">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">Materials</h2>
          {canManage && workable && job.materials.some((m) => !m.madeInHouse) && (
            <div className="flex flex-wrap items-center gap-2">
              {changeable && <ReserveStockButton jobId={job.id} uncovered={uncovered} />}
              <Link href={`/jobs/${job.id}/pull`} className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm hover:bg-slate-100">
                Check stock &amp; pull material
              </Link>
            </div>
          )}
        </div>
        <MaterialSummary statuses={[...status.values()]} />
        <LineGrid columns={materialColumns} testId="job-material-grid">
          {job.materials.map((m) => {
            const editable = changeable && !m.madeInHouse;
            const st = status.get(m.id);
            return (
              <EditableRow
                key={m.id}
                testId="job-material-row"
                values={{
                  Material: m.description, "Step · issue": m.madeInHouse ? null : `${m.step === null ? "First step" : `Step ${m.step}`} · ${m.issueMethod === "BACKFLUSH" ? "backflush" : "by hand"}`,
                  "Per piece": m.quantityPer, [`For ${job.quantity.toLocaleString("en-US")} pcs`]: m.required,
                  Status: st ? MATERIAL_STATE_LABELS[st.state] : m.madeInHouse ? "Made on a sub-job" : null,
                  Issued: m.stocked && !m.madeInHouse ? m.issued : null, "Unit cost": m.unitCost,
                }}
                colSpan={materialColumns.length}
                action={editable ? updateJobMaterialAction.bind(null, job.id, m.id) : undefined}
                cells={
                  <>
                    <td className="px-2 py-1.5">
                      {m.description}
                      {m.forPart && <span className="block text-xs text-slate-500">for {m.forPart}</span>}
                      {m.notes && <span className="block text-xs text-slate-500">{m.notes}</span>}
                    </td>
                    <td className="px-2 py-1.5">
                      {m.madeInHouse ? "—" : <>{m.step === null ? "First step" : `Step ${m.step}`} · {m.issueMethod === "BACKFLUSH" ? "backflush" : "by hand"}</>}
                    </td>
                    <td className="px-2 py-1.5 text-right tabular-nums">
                      {editable ? (
                        <span className="inline-flex items-center gap-1">
                          <CellInput label={`Quantity per piece (${m.unit})`} name="quantityPer" defaultValue={m.quantityPer} inputMode="decimal" className="w-20 text-right" />
                          <span className="text-slate-600">{m.unit}</span>
                        </span>
                      ) : <>{m.quantityPer} {m.unit}</>}
                    </td>
                    <td className="px-2 py-1.5 text-right tabular-nums">{m.required} {m.unit}</td>
                    <td className="px-2 py-1.5">
                      {st ? <MaterialStatusCell s={st} unit={m.unit} canManage={canManage} />
                        : <span className="text-slate-500">{m.madeInHouse ? "made on a sub-job" : "—"}</span>}
                      {st && st.notCovered !== "0" && changeable && workable && (
                        <BuyForJobForm jobId={job.id} materialId={m.id} unit={m.unit} left={st.notCovered} />
                      )}
                    </td>
                    <td className="px-2 py-1.5" data-testid="material-issued">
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
                    {showCosts && (
                      <td className="px-2 py-1.5 text-right tabular-nums">
                        {m.madeInHouse ? "made in house" : editable ? (
                          <span className="inline-flex items-center gap-1">
                            $<CellInput label={`Unit cost ($ per ${m.unit})`} name="unitCost" defaultValue={m.unitCost ?? ""} inputMode="decimal" placeholder="none" className="w-24 text-right" />
                          </span>
                        ) : m.unitCost !== null ? `$${m.unitCost}/${m.unit}` : "—"}
                      </td>
                    )}
                  </>
                }
                actions={changeable && <RemoveMaterialButton jobId={job.id} materialId={m.id} />}
              />
            );
          })}
          {job.materials.length === 0 && (
            <tbody><tr><td colSpan={materialColumns.length} className="px-3 py-3 text-slate-600">No materials yet.{changeable && " Add them with Part search or Quick material below."}</td></tr></tbody>
          )}
        </LineGrid>
        {changeable && (
          <JobAddButtons
            jobId={job.id}
            showCost={showCosts}
            productClasses={productClasses.map((c) => ({ id: c.id, name: c.name }))}
            steps={job.operations.map((o) => ({
              value: o.id,
              label: `Step ${o.sequence} · ${o.kind === "OUTSIDE" ? (o.description ?? "Outside") : (o.workCenter?.name ?? "")}`,
            }))}
          />
        )}
      </section>

      {job.subJobs.length > 0 && (
        <section className="scroll-mt-14 space-y-3" data-testid="sub-jobs" id="sec-sub-jobs" data-jump="Sub-jobs">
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
        <section className="scroll-mt-14 space-y-2 rounded-lg border border-slate-200 bg-white p-5" data-testid="planned-cost" id="sec-planned-cost" data-jump="Planned cost">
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
        <section className="scroll-mt-14 space-y-3" data-testid="job-time" id="sec-time" data-jump="Time">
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
                      {e.setupComplete ? (
                        <span className="block text-xs text-green-800">setup complete</span>
                      ) : e.kind === "SETUP" && e.setupPercent !== null ? (
                        <span className="block text-xs text-slate-600" data-testid="setup-percent">setup {e.setupPercent}% complete</span>
                      ) : null}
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
                        {e.stopped && workable && <CorrectEntry jobId={job.id} entry={e} rateClasses={rateClasses} reasons={scrapReasons} />}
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
      <section className="scroll-mt-14 space-y-3" data-testid="job-shipping" id="sec-shipping" data-jump="Shipping">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">
            Shipping{" "}
            <span className="text-base font-normal text-slate-600">
              · {shipping.shipped.toLocaleString("en-US")} of {job.orderQuantity.toLocaleString("en-US")} shipped
            </span>
          </h2>
          {canShip && (
            <Link href={`/shipments/new?job=${job.id}`} className="rounded-md bg-safety px-3 py-1.5 text-sm font-medium text-charcoal hover:bg-safety-dark">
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

    </div>
  );
}

