import Link from "next/link";
import type { ReactNode } from "react";
import { requireAuth } from "@/server/auth/current";
import { getDashboard } from "@/server/services/dashboard";
import { jobNumberLabel, type JobView } from "@/server/services/jobs";
import { partLabel } from "@/server/services/parts";
import { quoteNumberLabel } from "@/server/services/quotes";
import { formatMoney } from "@/lib/money";
import { fmtDue, LateBadge } from "../jobs/job-badges";

export const metadata = { title: "Dashboard — WorkingMan ERP" };

function Tile({ label, value, href, detail, alert }: { label: string; value: string; href: string; detail?: string; alert?: boolean }) {
  return (
    <Link
      href={href}
      data-testid="tile"
      className={`block rounded-lg border bg-white p-4 hover:border-safety-dark ${alert ? "border-red-300" : "border-slate-200"}`}
    >
      <p className="text-sm text-slate-600">{label}</p>
      <p className={`text-3xl font-semibold tabular-nums ${alert ? "text-red-700" : ""}`}>{value}</p>
      {detail && <p className="text-sm text-slate-500">{detail}</p>}
    </Link>
  );
}

function Panel({ title, href, children, testId }: { title: string; href: string; children: ReactNode; testId: string }) {
  return (
    <section className="space-y-2 rounded-lg border border-slate-200 bg-white p-4" data-testid={testId}>
      <div className="flex items-center justify-between">
        <h2 className="font-semibold">{title}</h2>
        <Link href={href} className="text-sm text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal">See all</Link>
      </div>
      {children}
    </section>
  );
}

const MAX_ROWS = 8;

function JobList({ jobs, empty }: { jobs: JobView[]; empty: string }) {
  if (jobs.length === 0) return <p className="text-sm text-slate-500">{empty}</p>;
  return (
    <ul className="divide-y divide-slate-100 text-sm">
      {jobs.slice(0, MAX_ROWS).map((j) => (
        <li key={j.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
          <span>
            <Link href={`/jobs/${j.id}`} className="font-medium text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal">{jobNumberLabel(j.number)}</Link>{" "}
            {partLabel(j.part)} · {j.customer.name} · Qty {j.quantity.toLocaleString("en-US")}
          </span>
          <span className="flex items-center gap-2 text-slate-600">
            {j.operations.length > 0 && <span>{j.stepsDone}/{j.operations.length} steps</span>}
            <span className={j.late ? "font-medium text-red-700" : ""}>Due {fmtDue(j.dueDate)}</span>
            {j.late && <LateBadge />}
          </span>
        </li>
      ))}
      {jobs.length > MAX_ROWS && <li className="py-2 text-slate-500">…and {jobs.length - MAX_ROWS} more</li>}
    </ul>
  );
}

export default async function DashboardPage() {
  const auth = await requireAuth();
  const d = await getDashboard(auth);
  const o = d.office;
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Welcome, {auth.userName}</h1>
        <p className="text-slate-600">{auth.companyName}</p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Tile label="Late jobs" value={String(d.late.length)} href="/jobs?status=LATE" alert={d.late.length > 0} />
        <Tile label="Due in the next 7 days" value={String(d.dueThisWeek.length)} href="/jobs" />
        <Tile label="Jobs in progress" value={String(d.inProgressCount)} href="/jobs?status=IN_PROGRESS" detail={`${d.openCount} open in total`} />
        <Tile label="Steps ready to work" value={String(d.stepsReady)} href="/shop-floor" detail={`${d.stepsRunning} running now`} />
        {o && (
          <>
            <Tile label="Ready to ship" value={String(o.readyToShip.length)} href="/jobs?status=COMPLETE" />
            <Tile label="Open order value" value={formatMoney(o.openOrderValue)} href="/jobs" detail="Still to ship on open jobs" />
            <Tile label="Shipped this month" value={formatMoney(o.shippedThisMonth.value)} href="/shipments" detail={`${o.shippedThisMonth.shipments} shipment${o.shippedThisMonth.shipments === 1 ? "" : "s"}`} />
            <Tile
              label="Open quotes"
              value={String(o.draftCount + o.quotesAwaiting.length)}
              href="/quotes"
              detail={`${formatMoney(o.sentValue)} sent · ${formatMoney(o.draftValue)} in draft`}
            />
          </>
        )}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Late jobs" href="/jobs?status=LATE" testId="late-jobs">
          <JobList jobs={d.late} empty="Nothing late." />
        </Panel>
        <Panel title="Due in the next 7 days" href="/jobs" testId="due-soon">
          <JobList jobs={d.dueThisWeek} empty="Nothing else due this week." />
        </Panel>
        {o && (
          <>
            <Panel title="Ready to ship" href="/jobs?status=COMPLETE" testId="ready-to-ship">
              {o.readyToShip.length === 0 ? (
                <p className="text-sm text-slate-500">No finished jobs waiting to ship.</p>
              ) : (
                <ul className="divide-y divide-slate-100 text-sm">
                  {o.readyToShip.slice(0, MAX_ROWS).map((j) => (
                    <li key={j.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                      <span>
                        <Link href={`/jobs/${j.id}`} className="font-medium text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal">{jobNumberLabel(j.number)}</Link>{" "}
                        {partLabel(j.part)} · {j.customer.name} · Due {fmtDue(j.dueDate)}
                      </span>
                      <Link href={`/shipments/new?job=${j.id}`} className="rounded-md border border-slate-300 px-3 py-1 hover:bg-slate-100">Ship</Link>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
            <Panel title="Quotes waiting on the customer" href="/quotes?status=SENT" testId="quotes-awaiting">
              {o.quotesAwaiting.length === 0 ? (
                <p className="text-sm text-slate-500">No sent quotes waiting for an answer.</p>
              ) : (
                <ul className="divide-y divide-slate-100 text-sm">
                  {o.quotesAwaiting.slice(0, MAX_ROWS).map((q) => (
                    <li key={q.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                      <span>
                        <Link href={`/quotes/${q.id}`} className="font-medium text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal">{quoteNumberLabel(q.number)}</Link>{" "}
                        {q.customer.name}
                      </span>
                      <span className="text-slate-600">
                        {q.sentAt && <>Sent {fmtDue(q.sentAt)} · </>}
                        {formatMoney(q.value)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          </>
        )}
      </div>
    </div>
  );
}
