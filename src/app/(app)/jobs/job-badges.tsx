import type { JobStatus } from "@/generated/prisma/client";

const STYLES: Record<JobStatus, string> = {
  OPEN: "bg-slate-100 text-slate-800",
  IN_PROGRESS: "bg-blue-100 text-blue-900",
  COMPLETE: "bg-green-100 text-green-900",
  SHIPPED: "bg-emerald-700 text-white",
  CANCELLED: "bg-slate-300 text-slate-700 line-through",
};
const LABELS: Record<JobStatus, string> = {
  OPEN: "Open", IN_PROGRESS: "In progress", COMPLETE: "Complete", SHIPPED: "Shipped", CANCELLED: "Cancelled",
};

export function JobStatusBadge({ status }: { status: JobStatus }) {
  return <span className={`rounded px-2 py-0.5 text-xs font-medium ${STYLES[status]}`}>{LABELS[status]}</span>;
}

export function LateBadge() {
  return <span className="rounded bg-red-600 px-2 py-0.5 text-xs font-semibold text-white">Late</span>;
}

export const fmtDue = (d: Date) => d.toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" });
