import Link from "next/link";
import { listProductClasses } from "@/server/services/product-classes";
import { requireAuth } from "@/server/auth/current";
import { hasRole } from "@/server/auth/permissions";
import { listCustomers } from "@/server/services/customers";
import { listParts, partLabel } from "@/server/services/parts";
import { NoAccess, PageHeader } from "@/components/ui";
import { NewJobForm } from "./new-job-form";
import { assemblyPartIds } from "@/server/services/job-plan";
import { linesToRelease } from "@/server/services/sales-orders";
import { RecordSection } from "@/components/record-card";
import { ReleaseForm } from "../../sales-orders/so-forms";

const fmt = (d: Date | null) => (d ? d.toLocaleDateString("en-US", { timeZone: "UTC" }) : "—");

export const metadata = { title: "New job — WorkingMan ERP" };

const link = "text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal";

export default async function NewJobPage({
  searchParams,
}: {
  searchParams: Promise<{ customer?: string; part?: string; q?: string; for?: string }>;
}) {
  const auth = await requireAuth();
  if (!hasRole(auth, "ADMIN", "OFFICE")) return <NoAccess />;
  const { customer, part, q = "", for: forWhat } = await searchParams;
  const forStock = forWhat === "stock";
  const [customers, madeParts, boughtParts, waiting, productClasses] = await Promise.all([
    listCustomers(auth),
    listParts(auth, { type: "MANUFACTURED", usableOnly: true }),
    listParts(auth, { type: "PURCHASED", usableOnly: true }),
    linesToRelease(auth, { q }),
    listProductClasses(auth),
  ]);
  // Purchased parts with a routing can be made too, for stock only.
  const parts = [...madeParts, ...boughtParts.filter((p) => p._count.operations > 0)];
  const assemblies = await assemblyPartIds(auth, [...parts.map((p) => p.id), ...waiting.flatMap((w) => (w.line.partId ? [w.line.partId] : []))]);
  return (
    <div className="space-y-6">
      <PageHeader title={forStock ? "New stock job" : "New job"} />
      {!forStock && (
      <RecordSection
        title="From a sales order"
        testId="from-sales-order"
        hint="Open order lines that still need a job. Make job pulls in the line's part, price, quoted steps and materials."
      >
        <form role="search" className="flex flex-wrap items-center gap-3">
          <input
            name="q"
            defaultValue={q}
            placeholder="Order number, customer, customer PO or part number"
            aria-label="Search sales orders"
            className="w-96 rounded-md border border-slate-300 bg-white px-3 py-2"
          />
          <button className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm hover:bg-slate-100">Search</button>
          {q && <Link href="/jobs/new" className={`text-sm ${link}`}>Show all</Link>}
        </form>
        <div className="overflow-x-auto rounded-lg border border-charcoal/20 bg-white shadow-sm">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b-[3px] border-safety bg-charcoal text-offwhite">
                {["Order", "Customer", "Customer PO", "Item", "Ordered", "Still to release", "Promised", ""].map((h) => (
                  <th key={h} scope="col" className="whitespace-nowrap px-3 py-2 font-semibold">{h}</th>
                ))}
              </tr>
            </thead>
            {waiting.map((w) => (
              <tbody key={w.line.id} className="border-t border-slate-100" data-testid="line-to-release">
                <tr>
                  <td className="whitespace-nowrap px-3 py-2">
                    <Link href={`/sales-orders/${w.orderId}`} className={link}>{w.orderLabel}</Link> · line {w.line.lineNumber}
                  </td>
                  <td className="px-3 py-2">{w.customer.name}</td>
                  <td className="px-3 py-2">{w.customerPo ?? "—"}</td>
                  <td className="px-3 py-2">
                    {w.line.item.partNumber ? partLabel(w.line.item) : ""} <span className="text-steel">{w.line.item.description}</span>
                  </td>
                  <td className="px-3 py-2 tabular-nums">{w.line.quantity}</td>
                  <td className="px-3 py-2 font-medium tabular-nums">{w.line.toRelease}</td>
                  <td className="px-3 py-2">{fmt(w.line.promiseDate)}</td>
                  <td className="px-3 py-2" />
                </tr>
                <tr>
                  <td colSpan={8} className="px-3 pb-3">
                    <details>
                      <summary className="w-fit cursor-pointer rounded-md bg-safety px-3 py-1 font-medium text-charcoal hover:bg-safety-dark">
                        Make job
                      </summary>
                      <div className="mt-2 rounded-md border border-slate-200 p-3">
                        <ReleaseForm
                          id={w.orderId}
                          lineId={w.line.id}
                          toRelease={w.line.toRelease}
                          promiseDate={w.line.promiseDate}
                          isAssembly={w.line.partId !== null && assemblies.has(w.line.partId)}
                          stock={w.line.partId ? { quantity: 0, reason: "" } : null}
                          openJob
                        />
                      </div>
                    </details>
                  </td>
                </tr>
              </tbody>
            ))}
            {waiting.length === 0 && (
              <tbody><tr><td colSpan={8} className="px-3 py-3 text-slate-600">
                {q ? "No open order lines match that search." : "Every open sales order line already has its job."}
              </td></tr></tbody>
            )}
          </table>
        </div>
      </RecordSection>
      )}

      <RecordSection
        title={forStock ? "Make it for stock" : "Quick job for a repeat order"}
        hint={forStock ? "No customer and no price; finished pieces go into stock at the job's actual cost." : "Also writes a one-line sales order behind the job."}
      >
      <div className="max-w-xl">
      {customers.length === 0 && !forStock ? (
        <p><Link href="/customers/new?then=job" className={link}>Add a customer first.</Link></p>
      ) : (
        <NewJobForm
          key={`${customer ?? ""}|${part ?? ""}|${forStock}`}
          customers={customers.map((c) => ({ id: c.id, name: c.name }))}
          parts={parts.map((p) => ({
            id: p.id,
            customerId: p.customerId,
            label: `${partLabel(p)} — ${p.description}`,
            hasRouting: p._count.operations > 0,
            made: p.type === "MANUFACTURED",
            isAssembly: assemblies.has(p.id),
          }))}
          initial={{ customerId: customer, partId: part, forStock }}
          productClasses={productClasses.map((c) => ({ id: c.id, name: c.name }))}
        />
      )}
      </div>
      </RecordSection>
    </div>
  );
}
