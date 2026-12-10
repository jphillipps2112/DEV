import Link from "next/link";
import { requireAuth } from "@/server/auth/current";
import { hasRole } from "@/server/auth/permissions";
import { listCustomers, PAYMENT_TERMS_LABELS } from "@/server/services/customers";
import { Badge, ButtonLink, NoAccess, PageHeader } from "@/components/ui";

export const metadata = { title: "Customers — WorkingMan ERP" };

export default async function CustomersPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; archived?: string }>;
}) {
  const auth = await requireAuth();
  if (!hasRole(auth, "ADMIN", "OFFICE")) return <NoAccess />;
  const { q = "", archived } = await searchParams;
  const customers = await listCustomers(auth, { search: q, includeArchived: archived === "1" });

  return (
    <div className="space-y-5">
      <PageHeader title="Customers" actions={<ButtonLink href="/customers/new">New customer</ButtonLink>} />
      <form className="flex flex-wrap items-center gap-3" role="search">
        <input
          name="q"
          defaultValue={q}
          placeholder="Search by name"
          aria-label="Search customers"
          className="w-64 rounded-md border border-slate-300 bg-white px-3 py-2"
        />
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="archived" value="1" defaultChecked={archived === "1"} /> Show archived
        </label>
        <button className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm hover:bg-slate-100">Search</button>
      </form>
      {customers.length === 0 ? (
        <p className="text-slate-600">
          {q ? "No customers match that search." : "No customers yet. Add your first one."}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="px-4 py-2 font-medium">Name</th>
                <th className="px-4 py-2 font-medium">Primary contact</th>
                <th className="px-4 py-2 font-medium">Phone</th>
                <th className="px-4 py-2 font-medium">Terms</th>
              </tr>
            </thead>
            <tbody>
              {customers.map((c) => (
                <tr key={c.id} className="border-t border-slate-100" data-testid="customer-row">
                  <td className="px-4 py-2">
                    <Link href={`/customers/${c.id}`} className="font-medium text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal">{c.name}</Link>
                    {!c.active && <span className="ml-2"><Badge tone="amber">Archived</Badge></span>}
                  </td>
                  <td className="px-4 py-2">{c.contacts[0]?.name ?? "—"}</td>
                  <td className="px-4 py-2">{c.phone ?? "—"}</td>
                  <td className="px-4 py-2">{PAYMENT_TERMS_LABELS[c.paymentTerms]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
