import type { QuoteStatus } from "@/generated/prisma/client";

const STYLES: Record<QuoteStatus, string> = {
  DRAFT: "bg-slate-100 text-slate-800",
  SENT: "bg-blue-100 text-blue-900",
  WON: "bg-green-100 text-green-900",
  LOST: "bg-red-100 text-red-900",
};
const LABELS: Record<QuoteStatus, string> = { DRAFT: "Draft", SENT: "Sent", WON: "Won", LOST: "Lost" };

export function QuoteStatusBadge({ status }: { status: QuoteStatus }) {
  return <span className={`rounded px-2 py-0.5 text-xs font-medium ${STYLES[status]}`}>{LABELS[status]}</span>;
}
