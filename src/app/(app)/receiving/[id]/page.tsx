import Link from "next/link";
import { RecordHeaderCard } from "@/components/record-card";
import { requireAuth } from "@/server/auth/current";
import { hasRole } from "@/server/auth/permissions";
import { getReceiver } from "@/server/services/receiving";
import { UserFacingError } from "@/server/services/errors";
import { formatMoney, priceText } from "@/lib/money";
import { NoAccess } from "@/components/ui";
import { HeaderField, EditableRow, LineGrid } from "@/components/line-grid";

export const metadata = { title: "Receiver — WorkingMan ERP" };

const link = "text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal";
const fmt = (d: Date) => d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

export default async function ReceiverPage({ params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth();
  if (!hasRole(auth, "ADMIN", "OFFICE")) return <NoAccess />;
  const { id } = await params;
  let r;
  try {
    r = await getReceiver(auth, id);
  } catch (e) {
    if (e instanceof UserFacingError) return <p>Receiver not found. <Link href="/receiving" className={link}>Back to receiving</Link></p>;
    throw e;
  }
  const columns = [
    { label: "#" }, { label: "Item" }, { label: "Received", right: true }, { label: "Price ($)", right: true }, { label: "Total", right: true },
    { label: "Lot / heat" }, { label: "Bin" }, { label: "Cert note" }, { label: "Went to" }, { label: "" },
  ];
  return (
    <div className="space-y-6">
      <Link href="/receiving" className={`text-sm ${link}`}>← Receiving</Link>
      <RecordHeaderCard>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <h1 className="text-2xl font-semibold">{r.label}</h1>
          <Link href={`/receiving/new?po=${r.po.id}`} className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm hover:bg-slate-100">Another receiver for {r.po.label}</Link>
        </div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <HeaderField label="Purchase order"><Link href={`/purchasing/${r.po.id}`} className={link}>{r.po.label}</Link></HeaderField>
          <HeaderField label="Supplier"><Link href={`/suppliers/${r.supplier.id}`} className={link}>{r.supplier.name}</Link></HeaderField>
          <HeaderField label="Received">{fmt(r.receivedAt)}{r.byName ? ` · ${r.byName}` : ""}</HeaderField>
          <HeaderField label="Packing slip">{r.packingSlip ?? "—"}</HeaderField>
          {r.notes && <HeaderField label="Notes" wide><span className="whitespace-pre-line">{r.notes}</span></HeaderField>}
        </div>
      </RecordHeaderCard>
      <section className="scroll-mt-14 space-y-2" id="sec-lines-received" data-jump="Lines received">
        <h2 className="text-lg font-semibold">Lines received</h2>
        <LineGrid columns={columns} testId="receiver-lines">
          {r.lines.map((l) => (
            <EditableRow
              key={l.id}
              testId="receiver-line"
              colSpan={columns.length}
              values={{
                "#": l.sequence, Item: l.description, Received: l.quantity, "Price ($)": l.unitPrice, Total: l.total,
                "Lot / heat": l.lotNumber, Bin: l.location, "Cert note": l.certNote, "Went to": l.distribution,
              }}
              cells={
                <>
                  <td className="px-2 py-1.5 text-steel">{l.sequence}</td>
                  <td className="px-2 py-1.5">{l.description}</td>
                  <td className="whitespace-nowrap px-2 py-1.5 text-right tabular-nums">{l.quantity} {l.unit}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums">{priceText(l.unitPrice)}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums">{formatMoney(l.total)}</td>
                  <td className="px-2 py-1.5">{l.lotNumber ?? (l.stocked ? "—" : "")}</td>
                  <td className="px-2 py-1.5">{l.location ?? ""}</td>
                  <td className="px-2 py-1.5">{l.certNote ?? ""}</td>
                  <td className="px-2 py-1.5" data-testid="receiver-line-to">{l.distribution ?? ""}</td>
                </>
              }
            />
          ))}
        </LineGrid>
      </section>
    </div>
  );
}
