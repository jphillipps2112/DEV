import Link from "next/link";
import { requireAuth } from "@/server/auth/current";
import { partLabel } from "@/server/services/parts";
import { shopFloorQueue, shopFloorStations, STEP_STATUS_LABELS } from "@/server/services/shop-floor";
import { PageHeader } from "@/components/ui";
import { fmtDue, LateBadge } from "../jobs/job-badges";
import { StepControls } from "./step-controls";
import { TimeControls } from "./time-controls";
import { runningEntries } from "@/server/services/time-tracking";
import { listScrapReasons } from "@/server/services/scrap-reasons";
import { jobChoices, workCenterChoices } from "@/server/services/shop-scan";
import { ScanStation } from "./scan-station";
import { hasRole } from "@/server/auth/permissions";
import { fmtClock } from "@/lib/dates";
import { imagesFor } from "@/server/services/images";
import { RecordPicture } from "@/components/record-picture";

export const metadata = { title: "Shop floor — WorkingMan ERP" };

export default async function ShopFloorPage({ searchParams }: { searchParams: Promise<{ at?: string }> }) {
  const auth = await requireAuth();
  const { at } = await searchParams;
  const [all, list] = await Promise.all([shopFloorQueue(auth, undefined), shopFloorStations(auth)]);
  const current = list.find((s) => s.key === at);
  const atStation = (key: string, i: (typeof all)[number]) => (key === "OUTSIDE" ? i.kind === "OUTSIDE" : i.workCenter?.id === key);
  const items = current ? all.filter((i) => atStation(current.key, i)) : all;
  const [pictures, running] = await Promise.all([
    imagesFor(auth, "PART", [...new Set(items.flatMap((i) => (i.job.partId ? [i.job.partId] : [])))]),
    runningEntries(auth, items.map((i) => i.id)),
  ]);
  const manager = hasRole(auth, "ADMIN", "OFFICE");
  const [reasonRows, wcChoices, jobList] = await Promise.all([listScrapReasons(auth), workCenterChoices(auth), jobChoices(auth)]);
  const reasons = reasonRows.map((r) => ({ id: r.id, name: r.name, needsNote: r.needsNote }));

  const chip = (active: boolean) =>
    `rounded-lg px-4 py-2.5 text-base ${active ? "bg-charcoal text-offwhite" : "bg-white text-slate-800 border border-slate-300 hover:bg-slate-100"}`;

  return (
    <div className="space-y-5">
      <PageHeader title={current ? `Shop floor — ${current.label}` : "Shop floor"} />
      <ScanStation reasons={reasons} workCenters={wcChoices} jobs={jobList} />
      <nav className="flex flex-wrap gap-2" aria-label="Choose a station">
        <Link href="/shop-floor" aria-current={!current ? "page" : undefined} className={chip(!current)}>
          All ({all.length})
        </Link>
        {list.map((s) => (
          <Link key={s.key} href={`/shop-floor?at=${s.key}`} aria-current={current?.key === s.key ? "page" : undefined} className={chip(current?.key === s.key)}>
            {s.label} ({all.filter((i) => atStation(s.key, i)).length})
          </Link>
        ))}
      </nav>

      {items.length === 0 ? (
        <p className="text-slate-600">
          Nothing to work on here. Steps appear when a job is open or in progress.
        </p>
      ) : (
        <ul className="space-y-3">
          {items.map((i) => (
            <li
              key={i.id}
              data-testid="queue-item"
              className={`rounded-lg border bg-white p-4 ${i.waitingOn ? "border-slate-200 opacity-75" : "border-slate-300"} ${i.status === "IN_PROGRESS" ? "border-l-4 border-l-blue-600" : ""}`}
            >
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex items-start gap-3">
                {i.job.partId && pictures.get(i.job.partId) && (
                  <RecordPicture image={pictures.get(i.job.partId)!} alt={`${partLabel(i.job.part)} picture`} size="sm" />
                )}
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link href={`/jobs/${i.job.id}`} className="text-lg font-semibold text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal">
                      {i.job.label}
                    </Link>
                    <span className="text-lg font-semibold">{partLabel(i.job.part)}</span>
                    {i.job.late && <LateBadge />}
                    {i.job.short > 0 && (
                      <span className="rounded bg-red-700 px-2 py-0.5 text-sm font-semibold text-white" data-testid="short-badge">
                        Short {i.job.short.toLocaleString("en-US")} pcs
                      </span>
                    )}
                  </div>
                  <p className="text-sm text-slate-600">
                    {i.job.part.description} · {i.job.customer} · Qty {i.job.quantity.toLocaleString("en-US")} · Due {fmtDue(i.job.dueDate)}
                  </p>
                  <p className="text-base">
                    <span className="font-medium">Step {i.sequence}:</span>{" "}
                    {i.kind === "OUTSIDE" ? `Outside${i.vendor ? ` — ${i.vendor}` : ""}` : i.workCenter?.name}
                    {i.description ? ` · ${i.description}` : ""}
                    {i.forPart ? <span className="text-slate-600"> · for {i.forPart}</span> : null}
                  </p>
                  {i.kind === "WORK_CENTER" && (
                    <p className="text-sm text-slate-600">Planned: setup {i.setupHours} h · run {i.runMinutesPerPiece} min/pc</p>
                  )}
                  <p className="text-sm">
                    <span className={i.status === "IN_PROGRESS" ? "font-medium text-blue-800" : "text-slate-600"}>
                      {STEP_STATUS_LABELS[i.status]}
                      {i.status === "IN_PROGRESS" && i.quantityDone > 0 ? ` · ${i.quantityDone} good so far` : ""}
                      {i.scrapQuantity > 0 ? ` · ${i.scrapQuantity} scrap` : ""}
                      {i.kind === "WORK_CENTER" && Number(i.setupHours) > 0 ? (i.setupDone ? " · Setup complete" : " · Setup not complete") : ""}
                    </span>
                    {i.waitingOn && (
                      <span className="ml-2 rounded bg-amber-100 px-2 py-0.5 text-amber-900">
                        Waiting on step {i.waitingOn.sequence} ({i.waitingOn.name})
                      </span>
                    )}
                  </p>
                </div>
                </div>
                {i.kind === "WORK_CENTER" ? (
                  <TimeControls
                    jobId={i.job.id}
                    manager={manager}
                    reasons={reasons}
                    running={running
                      .filter((r) => r.operationId === i.id)
                      .map((r) => ({ id: r.id, employeeName: r.employeeName, kind: r.kind, since: fmtClock(r.startedAt, auth.timeZone) }))}
                    step={{
                      id: i.id,
                      status: i.status,
                      needsSetup: i.needsSetup,
                      setupDone: i.setupDone,
                      hasPlannedSetup: Number(i.setupHours) > 0,
                      isFirst: i.isFirst,
                      quantityDone: i.quantityDone,
                      remaining: (i.previousGood ?? i.job.quantity) - i.quantityDone,
                    }}
                  />
                ) : (
                  <StepControls key={`${i.id}-${i.status}-${i.quantityDone}`} jobId={i.job.id} step={i} />
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
