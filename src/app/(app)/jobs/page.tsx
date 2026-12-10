import Link from "next/link";
import type { JobStatus } from "@/generated/prisma/client";
import { requireAuth } from "@/server/auth/current";
import { hasRole } from "@/server/auth/permissions";
import { jobNumberLabel, listJobs } from "@/server/services/jobs";
import { partLabel } from "@/server/services/parts";
import { formatMoney } from "@/lib/money";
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
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="px-4 py-2 font-medium">Job</th>
                <th className="px-4 py-2 font-medium">Due</th>
                <th className="px-4 py-2 font-medium">Customer</th>
                <th className="px-4 py-2 font-medium">Part</th>
                <th className="px-4 py-2 text-right font-medium">Qty</th>
                <th className="px-4 py-2 font-medium">Status</th>
                <th className="px-4 py-2 font-medium">Steps done</th>
                {canManage && <th className="px-4 py-2 text-right font-medium">Value</th>}
              </tr>
            </thead>
            <tbody>
              {rows.map((j) => (
                <tr key={j.id} className="border-t border-slate-100" data-testid="job-row">
                  <td className="px-4 py-2">
                    <Link href={`/jobs/${j.id}`} className="font-medium text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal">{jobNumberLabel(j.number)}</Link>
                  </td>
                  <td className={`px-4 py-2 ${j.late ? "font-semibold text-red-700" : ""}`}>
                    {fmtDue(j.dueDate)} {j.late && <LateBadge />}
                  </td>
                  <td className="px-4 py-2">{j.customer.name}</td>
                  <td className="px-4 py-2">{partLabel(j.part)}</td>
                  <td className="px-4 py-2 text-right tabular-nums">{j.quantity.toLocaleString("en-US")}</td>
                  <td className="px-4 py-2"><JobStatusBadge status={j.status} /></td>
                  <td className="px-4 py-2 tabular-nums">{j.stepsDone} of {j.operations.length}</td>
                  {canManage && <td className="px-4 py-2 text-right tabular-nums">{j.total ? formatMoney(j.total) : ""}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
