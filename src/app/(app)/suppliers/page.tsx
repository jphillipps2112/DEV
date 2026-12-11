import Link from "next/link";
import { requireAuth } from "@/server/auth/current";
import { hasRole } from "@/server/auth/permissions";
import { listSuppliers } from "@/server/services/suppliers";
import { PAYMENT_TERMS_LABELS } from "@/server/services/customers";
import { Badge, ButtonLink, NoAccess, PageHeader } from "@/components/ui";

export const metadata = { title: "Suppliers — WorkingMan ERP" };

export default async function SuppliersPage({ searchParams }: { searchParams: Promise<{ q?: string; archived?: string }> }) {
  const auth = await requireAuth();
  if (!hasRole(auth, "ADMIN", "OFFICE")) return <NoAccess />;
  const { q = "", archived } = await searchParams;
  const suppliers = await listSuppliers(auth, { search: q, includeArchived: archived === "1" });
  return (
    <div className="space-y-5">
      <PageHeader title="Suppliers" actions={<ButtonLink href="/suppliers/new">New supplier</ButtonLink>} />
      <form className="flex flex-wrap items-center gap-3" role="search">
        <input name="q" defaultValue={q} placeholder="Search by name" aria-label="Search suppliers" className="w-64 rounded-md border border-slate-300 bg-white px-3 py-2" />
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="archived" value="1" defaultChecked={archived === "1"} /> Show archived
        </label>
        <button className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm hover:bg-slate-100">Search</button>
      </form>
      {suppliers.length === 0 ? (
        <p className="text-slate-600">{q ? "No suppliers match that search." : "No suppliers yet. Add the companies you buy from."}</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="px-4 py-2 font-medium">Name</th>
                <th className="px-4 py-2 font-medium">Contact</th>
                <th className="px-4 py-2 font-medium">Phone</th>
                <th className="px-4 py-2 font-medium">Terms</th>
              </tr>
            </thead>
            <tbody>
              {suppliers.map((s) => (
                <tr key={s.id} className="border-t border-slate-100" data-testid="supplier-row">
                  <td className="px-4 py-2">
                    <Link href={`/suppliers/${s.id}`} className="font-medium text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal">{s.name}</Link>
                    {!s.active && <span className="ml-2"><Badge tone="amber">Archived</Badge></span>}
                  </td>
                  <td className="px-4 py-2">{s.contactName ?? "—"}</td>
                  <td className="px-4 py-2">{s.phone ?? "—"}</td>
                  <td className="px-4 py-2">{PAYMENT_TERMS_LABELS[s.paymentTerms]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
