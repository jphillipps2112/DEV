import Link from "next/link";
import { DataTable } from "@/components/data-table";
import type { QuoteStatus } from "@/generated/prisma/client";
import { requireAuth } from "@/server/auth/current";
import { hasRole } from "@/server/auth/permissions";
import { listQuotes, quoteNumberLabel, QUOTE_STATUS_LABELS } from "@/server/services/quotes";
import { ButtonLink, NoAccess, PageHeader } from "@/components/ui";
import { QuoteStatusBadge } from "./status-badge";

export const metadata = { title: "Quotes — WorkingMan ERP" };

const FILTERS: (QuoteStatus | "ALL")[] = ["ALL", "DRAFT", "SENT", "WON", "LOST"];

export default async function QuotesPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; q?: string }>;
}) {
  const auth = await requireAuth();
  if (!hasRole(auth, "ADMIN", "OFFICE")) return <NoAccess />;
  const { status: rawStatus, q = "" } = await searchParams;
  const status = FILTERS.includes(rawStatus as QuoteStatus) && rawStatus !== "ALL" ? (rawStatus as QuoteStatus) : undefined;
  const rows = await listQuotes(auth, { status, search: q });

  return (
    <div className="space-y-5">
      <PageHeader title="Quotes" actions={<ButtonLink href="/quotes/new">New quote</ButtonLink>} />
      <div className="flex flex-wrap items-center gap-4">
        <nav className="flex gap-1 text-sm" aria-label="Filter by status">
          {FILTERS.map((f) => {
            const active = (f === "ALL" && !status) || f === status;
            const href = f === "ALL" ? "/quotes" : `/quotes?status=${f}`;
            return (
              <Link
                key={f}
                href={href}
                aria-current={active ? "page" : undefined}
                className={`rounded-md px-3 py-1.5 ${active ? "bg-charcoal text-offwhite" : "bg-white text-slate-700 hover:bg-slate-100"}`}
              >
                {f === "ALL" ? "All" : QUOTE_STATUS_LABELS[f]}
              </Link>
            );
          })}
        </nav>
        <form role="search" className="flex gap-2">
          {status && <input type="hidden" name="status" value={status} />}
          <input name="q" defaultValue={q} placeholder="Quote # or customer" aria-label="Search quotes" className="w-56 rounded-md border border-slate-300 bg-white px-3 py-1.5" />
          <button className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm hover:bg-slate-100">Search</button>
        </form>
      </div>
      {rows.length === 0 ? (
        <p className="text-slate-600">No quotes{status || q ? " match" : " yet"}.</p>
      ) : (
        <DataTable
          id="quotes"
          columns={[
            { key: "quote", label: "Quote" },
            { key: "customer", label: "Customer" },
            { key: "status", label: "Status" },
            { key: "created", label: "Created", kind: "date" },
            { key: "parts", label: "Parts", kind: "number" },
            { key: "class", label: "Product class" },
            { key: "value", label: "Value", kind: "money", total: true },
          ]}
          rows={rows.map((r) => ({
            id: r.id,
            testId: "quote-row",
            values: { quote: quoteNumberLabel(r.number), customer: r.customer.name, status: r.status, created: r.createdAt.toISOString().slice(0, 10), parts: r.lineCount, class: r.productClasses || null, value: r.value },
            labels: { status: QUOTE_STATUS_LABELS[r.status] },
            cells: {
              quote: <Link href={`/quotes/${r.id}`} className="font-medium text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal">{quoteNumberLabel(r.number)}</Link>,
              status: <QuoteStatusBadge status={r.status} />,
            },
          }))}
        />
      )}
    </div>
  );
}
