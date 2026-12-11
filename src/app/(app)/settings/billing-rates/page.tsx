import Link from "next/link";
import { requireAuth } from "@/server/auth/current";
import { hasRole } from "@/server/auth/permissions";
import { billingRateGrid, listBillingRates } from "@/server/services/billing-rates";
import { formatMoney } from "@/lib/money";
import { NoAccess, PageHeader } from "@/components/ui";
import { AddBillingRateForm, BillingRateRow } from "./rate-forms";

export const metadata = { title: "Billing rates — WorkingMan ERP" };

export default async function BillingRatesPage() {
  const auth = await requireAuth();
  if (!hasRole(auth, "ADMIN", "OFFICE")) return <NoAccess />;
  const isAdmin = auth.role === "ADMIN";
  const [all, grid] = await Promise.all([listBillingRates(auth, { includeInactive: true }), billingRateGrid(auth)]);
  return (
    <div className="space-y-8">
      <PageHeader title="Billing rates" />
      <p className="max-w-3xl text-slate-600">
        Names for the hourly rates you quote at, such as Standard, Rush or Best customer. Each work center has its own
        price for each name. A quote picks one rate for all its lines, and any line can pick a different one.
      </p>

      <section className="max-w-3xl space-y-3">
        <h2 className="text-lg font-semibold">Rate names</h2>
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full text-left text-sm">
            <tbody>
              {all.map((r) => <BillingRateRow key={r.id} {...r} canEdit={isAdmin} />)}
            </tbody>
          </table>
        </div>
        {isAdmin && <AddBillingRateForm />}
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Prices per work center ($/h)</h2>
        <p className="max-w-3xl text-sm text-slate-600">
          A blank price means that work center charges its {grid.rates[0]?.name ?? "Standard"} price for that rate.
          {isAdmin && " Change prices on each work center's page."}
        </p>
        {grid.rows.length === 0 ? (
          <p className="text-slate-600">No work centers yet.</p>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
            <table className="w-full text-left text-sm" data-testid="billing-rate-grid">
              <thead className="border-b-2 border-safety bg-charcoal text-offwhite">
                <tr>
                  <th className="px-4 py-2 font-medium">Work center</th>
                  {grid.rates.map((r) => <th key={r.id} className="px-4 py-2 text-right font-medium">{r.name}</th>)}
                </tr>
              </thead>
              <tbody>
                {grid.rows.map((w) => (
                  <tr key={w.id} className="border-t border-slate-100" data-testid="billing-grid-row">
                    <td className="px-4 py-2">
                      {isAdmin ? <Link href={`/work-centers/${w.id}`} className="underline decoration-steel/50 underline-offset-2">{w.name}</Link> : w.name}
                    </td>
                    {w.prices.map((p, i) => (
                      <td key={grid.rates[i].id} className="px-4 py-2 text-right tabular-nums">
                        {p ? formatMoney(p) : <span className="text-steel">same</span>}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
