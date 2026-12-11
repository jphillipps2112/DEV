import Link from "next/link";
import { DataTable } from "@/components/data-table";
import type { JobStatus } from "@/generated/prisma/client";
import { requireAuth } from "@/server/auth/current";
import { hasRole } from "@/server/auth/permissions";
import { JOB_STATUS_LABELS, listJobs } from "@/server/services/jobs";
import { partLabel } from "@/server/services/parts";
import { ButtonLink, PageHeader } from "@/components/ui";
import { fmtDue, JobStatusBadge, LateBadge } from "./job-badges";

export const metadata = { title: "Jobs — WorkingMan ERP" };

const FILTERS = [
  ["ACTIVE", "Active"],
  ["LATE", "Late"],
  ["OPEN", "Open"],
  ["IN_PROGRESS", "In progress"],
  ["COMPLETE", "Complete"],
  ["SHIPPED", "Shipped"],
  ["CANCELLED", "Cancelled"],
  ["ALL", "All"],
] as const;
type Filter = (typeof FILTERS)[number][0];

export default async function JobsPage({ searchParams }: { searchParams: Promise<{ status?: string; q?: string }> }) {
  const auth = await requireAuth();
  const canManage = hasRole(auth, "ADMIN", "OFFICE");
  const { status: raw, q = "" } = await searchParams;
  const filter: Filter = FILTERS.some(([k]) => k === raw) ? (raw as Filter) : "ACTIVE";
  const rows = await listJobs(auth, { status: filter === "ALL" ? undefined : (filter as JobStatus | "ACTIVE" | "LATE"), search: q });

  return (
    <div className="space-y-5">
      <PageHeader title="Jobs" actions={canManage ? <ButtonLink href="/jobs/new">New job</ButtonLink> : undefined} />
      <div className="flex flex-wrap items-center gap-4">
        <nav className="flex flex-wrap gap-1 text-sm" aria-label="Filter jobs">
          {FILTERS.map(([k, label]) => (
            <Link
              key={k}
              href={k === "ACTIVE" ? "/jobs" : `/jobs?status=${k}`}
              aria-current={filter === k ? "page" : undefined}
              className={`rounded-md px-3 py-1.5 ${filter === k ? "bg-charcoal text-offwhite" : "bg-white text-slate-700 hover:bg-slate-100"}`}
            >
              {label}
            </Link>
          ))}
        </nav>
        <form role="search" className="flex gap-2">
          {filter !== "ACTIVE" && <input type="hidden" name="status" value={filter} />}
          <input name="q" defaultValue={q} placeholder="Job #, part, customer or PO" aria-label="Search jobs" className="w-64 rounded-md border border-slate-300 bg-white px-3 py-1.5" />
          <button className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm hover:bg-slate-100">Search</button>
        </form>
      </div>
      {rows.length === 0 ? (
        <p className="text-slate-600">No jobs here.{canManage && filter === "ACTIVE" && !q && " Win a quote and turn it into a job, or add one directly."}</p>
      ) : (
        <DataTable
          id="jobs"
          columns={[
            { key: "job", label: "Job" },
            { key: "due", label: "Due", kind: "date" },
            { key: "customer", label: "Customer" },
            { key: "part", label: "Part" },
            { key: "class", label: "Product class" },
            { key: "qty", label: "Qty", kind: "number", total: true },
            { key: "status", label: "Status" },
            { key: "late", label: "Late" },
            { key: "steps", label: "Steps done" },
            ...(canManage ? [{ key: "value", label: "Value", kind: "money" as const, total: true }] : []),
          ]}
          rows={rows.map((j) => ({
            id: j.id,
            testId: "job-row",
            values: {
              job: j.label,
              due: j.dueDate.toISOString().slice(0, 10),
              customer: j.customer?.name ?? "For stock",
              part: partLabel(j.part),
              class: j.part.productClass,
              qty: j.quantity,
              status: j.status,
              late: j.late ? "Late" : "On time",
              steps: `${j.stepsDone} of ${j.operations.length}`,
              value: j.total ?? null,
            },
            labels: { status: JOB_STATUS_LABELS[j.status] },
            cells: {
              job: <Link href={`/jobs/${j.id}`} className="font-medium text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal">{j.label}</Link>,
              due: <span className={j.late ? "font-semibold text-red-700" : ""}>{fmtDue(j.dueDate)} {j.late && <LateBadge />}</span>,
              status: <JobStatusBadge status={j.status} />,
              late: j.late ? <LateBadge /> : "",
            },
          }))}
        />
      )}
    </div>
  );
}
