import Link from "next/link";
import { requireAuth } from "@/server/auth/current";
import { hasRole } from "@/server/auth/permissions";
import { getPurchaseOrder, PO_STATUS_LABELS } from "@/server/services/purchasing";
import { UserFacingError } from "@/server/services/errors";
import { todayIn } from "@/lib/dates";
import { NoAccess } from "@/components/ui";
import { ReceiverForm } from "./receiver-form";

export const metadata = { title: "New receiver — WorkingMan ERP" };

const link = "text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal";
const fmt = (d: Date | null) => (d ? d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : "—");

export default async function NewReceiverPage({ searchParams }: { searchParams: Promise<{ po?: string }> }) {
  const auth = await requireAuth();
  if (!hasRole(auth, "ADMIN", "OFFICE")) return <NoAccess />;
  const { po: poId } = await searchParams;
  let po;
  try {
    po = poId ? await getPurchaseOrder(auth, poId) : null;
  } catch (e) {
    if (!(e instanceof UserFacingError)) throw e;
  }
  if (!po) return <p>Choose a purchase order on the <Link href="/receiving" className={link}>Receiving</Link> screen.</p>;
  const canReceive = po.status === "ORDERED" || po.status === "PARTIAL";
  const open = po.lines.filter((l) => l.remaining !== "0");
  const today = todayIn(auth.timeZone).toISOString().slice(0, 10);
  return (
    <div className="space-y-5">
      <Link href="/receiving" className={`text-sm ${link}`}>← Receiving</Link>
      <div>
        <h1 className="text-2xl font-semibold">New receiver for <Link href={`/purchasing/${po.id}`} className={link}>{po.label}</Link></h1>
        <p className="text-slate-600">{po.supplier.name} · {PO_STATUS_LABELS[po.status]} · due {fmt(po.dueDate)}</p>
      </div>
      {!canReceive ? (
        <p className="text-slate-600">{po.status === "DRAFT" ? "Mark the order as ordered before receiving." : "This purchase order is finished."}</p>
      ) : open.length === 0 ? (
        <p className="text-slate-600">Everything on this order has arrived.</p>
      ) : (
        <ReceiverForm
          poId={po.id}
          today={today}
          lines={open.map((l) => ({
            id: l.id, sequence: l.sequence, description: l.description, unit: l.unit, stockPerUnit: l.stockPerUnit, quantity: l.quantity,
            received: l.received, remaining: l.remaining, unitPrice: l.unitPrice, stocked: l.part !== null, forStock: l.forStock,
            forJobs: l.forJobs.map((j) => ({ label: j.label, due: fmt(j.dueDate), quantity: j.quantity, received: j.received })),
          }))}
        />
      )}
    </div>
  );
}
