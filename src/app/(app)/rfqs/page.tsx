import Link from "next/link";
import { DataTable } from "@/components/data-table";
import { requireAuth } from "@/server/auth/current";
import { hasRole } from "@/server/auth/permissions";
import { listRfqs, RFQ_STATUS_LABELS } from "@/server/services/rfqs";
import type { RfqStatus } from "@/generated/prisma/client";
import { ButtonLink, NoAccess, PageHeader } from "@/components/ui";

export const metadata = { title: "RFQs — WorkingMan ERP" };

const link = "text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal";

export default async function RfqsPage({ searchParams }: { searchParams: Promise<{ q?: string; status?: string }> }) {
  const auth = await requireAuth();
  if (!hasRole(auth, "ADMIN", "OFFICE")) return <NoAccess />;
  const { q = "", status = "OPEN" } = await searchParams;
  const valid = status === "OPEN" || status in RFQ_STATUS_LABELS;
  const rfqs = await listRfqs(auth, { search: q, status: status === "ALL" || !valid ? undefined : (status as RfqStatus | "OPEN") });
  return (
    <div className="space-y-5">
      <PageHeader title="Requests for quote" actions={<ButtonLink href="/rfqs/new">New RFQ</ButtonLink>} />
      <form className="flex flex-wrap items-center gap-3" role="search">
        <input name="q" defaultValue={q} placeholder="RFQ number, supplier or item" aria-label="Search RFQs" className="w-72 rounded-md border border-slate-300 bg-white px-3 py-2" />
        <select name="status" defaultValue={status} aria-label="Status" className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm">
          <option value="OPEN">Open (draft, sent)</option>
          <option value="ALL">All</option>
          {Object.entries(RFQ_STATUS_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        <button className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm hover:bg-slate-100">Search</button>
      </form>
      <DataTable
        id="rfqs"
        empty="No RFQs here."
        columns={[
          { key: "rfq", label: "RFQ" },
          { key: "status", label: "Status" },
          { key: "supplier", label: "Supplier" },
          { key: "lines", label: "Lines", kind: "number" },
          { key: "priced", label: "Priced", kind: "number" },
          { key: "total", label: "Total", kind: "money", total: true },
          { key: "lead", label: "Longest lead (days)", kind: "number" },
          { key: "inRequest", label: "Suppliers in request", kind: "number" },
          { key: "sent", label: "Sent", kind: "date" },
          { key: "respondBy", label: "Respond by", kind: "date" },
        ]}
        rows={rfqs.map((r) => ({
          id: r.id,
          testId: "rfq-row",
          values: {
            rfq: r.label,
            status: RFQ_STATUS_LABELS[r.status],
            supplier: r.supplier ?? "—",
            lines: String(r.lines),
            priced: String(r.priced),
            total: r.total,
            lead: r.longestLead === null ? null : String(r.longestLead),
            inRequest: String(r.inRequest),
            sent: r.sentAt?.toISOString().slice(0, 10) ?? null,
            respondBy: r.respondBy?.toISOString().slice(0, 10) ?? null,
          },
          cells: { rfq: <Link href={`/rfqs/${r.id}`} className={`font-medium ${link}`}>{r.label}</Link> },
        }))}
      />
    </div>
  );
}
