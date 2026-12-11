import Link from "next/link";
import { requireAuth } from "@/server/auth/current";
import { hasRole } from "@/server/auth/permissions";
import { getSupplier } from "@/server/services/suppliers";
import { getPurchaseOrder, listPurchaseOrders, poNumberLabel } from "@/server/services/purchasing";
import { UserFacingError } from "@/server/services/errors";
import { NoAccess, PageHeader } from "@/components/ui";
import { RecordSection } from "@/components/record-card";
import { ReceiveLineForm } from "../../../purchasing/po-forms";

export const metadata = { title: "Receive material — WorkingMan ERP" };

const link = "text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal";
const fmt = (d: Date | null) => (d ? d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : "—");

/**
 * Everything still coming from one supplier, on one screen: the open lines of its ordered and partly received POs,
 * each with the same receive form as on the PO. The first part of a shop-wide Receiving screen.
 */
export default async function ReceiveFromSupplierPage({ params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth();
  if (!hasRole(auth, "ADMIN", "OFFICE")) return <NoAccess />;
  const { id } = await params;
  let s;
  try {
    s = await getSupplier(auth, id);
  } catch (e) {
    if (e instanceof UserFacingError) return <p>Supplier not found. <Link href="/suppliers" className={link}>Back to suppliers</Link></p>;
    throw e;
  }
  const open = (await listPurchaseOrders(auth, { supplierId: id })).filter((o) => o.status === "ORDERED" || o.status === "PARTIAL");
  const orders = await Promise.all(open.map((o) => getPurchaseOrder(auth, o.id)));
  const lines = orders
    .flatMap((po) => po.lines.filter((l) => l.remaining !== "0").map((l) => ({ po, l })))
    .sort((a, b) => {
      const due = (x: typeof a) => (x.l.dueDate ?? x.po.dueDate ?? new Date(8.64e15)).getTime();
      return due(a) - due(b) || a.po.number - b.po.number || a.l.sequence - b.l.sequence;
    });
  const columns = ["PO", "Line", "Item", "Ordered", "Received", "Still to come", "Due", "For"];
  return (
    <div className="space-y-6">
      <Link href={`/suppliers/${id}`} className={`text-sm ${link}`}>← {s.name}</Link>
      <PageHeader title={`Receive material from ${s.name}`} />
      <RecordSection
        title="Still to come"
        testId="receive-lines"
        hint="Open lines on this supplier's ordered POs, the earliest due first. Parts go into stock (or straight to the jobs they were bought for); the rest is recorded as received."
      >
        <div className="overflow-x-auto rounded-lg border border-charcoal/20 bg-white shadow-sm">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b-[3px] border-safety bg-charcoal text-offwhite">
                {columns.map((h) => <th key={h} scope="col" className="whitespace-nowrap px-3 py-2 font-semibold">{h}</th>)}
              </tr>
            </thead>
            {lines.map(({ po, l }) => (
              <tbody key={l.id} className="border-b border-slate-200" data-testid="receive-line">
                <tr className="bg-offwhite/60">
                  <td className="whitespace-nowrap px-3 py-2"><Link href={`/purchasing/${po.id}`} className={link}>{poNumberLabel(po.number)}</Link></td>
                  <td className="px-3 py-2">{l.sequence}</td>
                  <td className="px-3 py-2">{l.description}</td>
                  <td className="whitespace-nowrap px-3 py-2 tabular-nums">{l.quantity} {l.unit}</td>
                  <td className="whitespace-nowrap px-3 py-2 tabular-nums">{l.received}</td>
                  <td className="whitespace-nowrap px-3 py-2 font-semibold tabular-nums">{l.remaining} {l.unit}</td>
                  <td className="whitespace-nowrap px-3 py-2">{fmt(l.dueDate ?? po.dueDate)}</td>
                  <td className="px-3 py-2">
                    {l.forJobs.length > 0 ? l.forJobs.map((j) => `${j.label}: ${j.quantity}`).join(", ") : l.part ? "Stock" : "—"}
                  </td>
                </tr>
                <tr>
                  <td colSpan={columns.length} className="px-3 pb-3 pt-1">
                    <ReceiveLineForm id={po.id} lineId={l.id} unit={l.unit} remaining={l.remaining} stocked={l.part !== null} forJobs={l.forJobs.length > 0} />
                  </td>
                </tr>
              </tbody>
            ))}
            {lines.length === 0 && (
              <tbody><tr><td colSpan={columns.length} className="px-3 py-3 text-slate-600">
                Nothing to receive: no ordered purchase orders with lines still to come. (Draft POs need “Mark as ordered” first.)
              </td></tr></tbody>
            )}
          </table>
        </div>
      </RecordSection>
    </div>
  );
}
