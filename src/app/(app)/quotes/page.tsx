import Link from "next/link";
import type { QuoteStatus } from "@/generated/prisma/client";
import { requireAuth } from "@/server/auth/current";
import { hasRole } from "@/server/auth/permissions";
import { listQuotes, quoteNumberLabel, QUOTE_STATUS_LABELS } from "@/server/services/quotes";
import { formatMoney } from "@/lib/money";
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
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="px-4 py-2 font-medium">Quote</th>
                <th className="px-4 py-2 font-medium">Customer</th>
                <th className="px-4 py-2 font-medium">Status</th>
                <th className="px-4 py-2 font-medium">Created</th>
                <th className="px-4 py-2 text-right font-medium">Parts</th>
                <th className="px-4 py-2 text-right font-medium" title="Total at each part's first quantity">Value</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-t border-slate-100" data-testid="quote-row">
                  <td className="px-4 py-2">
                    <Link href={`/quotes/${r.id}`} className="font-medium text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal">{quoteNumberLabel(r.number)}</Link>
                  </td>
                  <td className="px-4 py-2">{r.customer.name}</td>
                  <td className="px-4 py-2"><QuoteStatusBadge status={r.status} /></td>
                  <td className="px-4 py-2">{r.createdAt.toLocaleDateString("en-US")}</td>
                  <td className="px-4 py-2 text-right tabular-nums">{r.lineCount}</td>
                  <td className="px-4 py-2 text-right tabular-nums">{formatMoney(r.value)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
