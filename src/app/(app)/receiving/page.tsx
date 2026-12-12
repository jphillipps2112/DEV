import Link from "next/link";
import { DataTable } from "@/components/data-table";
import { requireAuth } from "@/server/auth/current";
import { hasRole } from "@/server/auth/permissions";
import { PO_STATUS_LABELS } from "@/server/services/purchasing";
import { listReceivers, waitingToArrive } from "@/server/services/receiving";
import { NoAccess, PageHeader } from "@/components/ui";
import { RecordSection } from "@/components/record-card";

export const metadata = { title: "Receiving — WorkingMan ERP" };

const link = "text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal";
const day = (d: Date | null) => d?.toISOString().slice(0, 10) ?? null;

export default async function ReceivingPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const auth = await requireAuth();
  if (!hasRole(auth, "ADMIN", "OFFICE")) return <NoAccess />;
  const { q = "" } = await searchParams;
  const [waiting, receivers] = await Promise.all([waitingToArrive(auth, q), listReceivers(auth, { search: q })]);
  return (
    <div className="space-y-6">
      <PageHeader title="Receiving" />
      <form className="flex flex-wrap items-center gap-3" role="search">
        <input
          name="q"
          defaultValue={q}
          placeholder="PO, supplier, item, job, receiver or packing slip"
          aria-label="Search receiving"
          className="w-96 rounded-md border border-slate-300 bg-white px-3 py-2"
        />
        <button className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm hover:bg-slate-100">Search</button>
        {q && <Link href="/receiving" className={`text-sm ${link}`}>Clear</Link>}
      </form>

      <RecordSection title="Waiting to arrive" hint="Ordered purchase orders with something still to come, earliest due first. Create a receiver when a delivery comes in." testId="waiting">
        <DataTable
          id="receiving-waiting"
          empty={q ? "No open purchase order matches." : "Nothing is waiting to arrive."}
          columns={[
            { key: "po", label: "PO" },
            { key: "supplier", label: "Supplier" },
            { key: "status", label: "Status" },
            { key: "due", label: "Due", kind: "date" },
            { key: "jobDue", label: "First job due", kind: "date" },
            { key: "jobs", label: "For jobs" },
            { key: "items", label: "Still to come" },
            { key: "action", label: "" },
          ]}
          rows={waiting.map((p) => ({
            id: p.id,
            testId: "waiting-row",
            values: {
              po: p.label,
              supplier: p.supplier.name,
              status: PO_STATUS_LABELS[p.status],
              due: day(p.due),
              jobDue: day(p.jobDue),
              jobs: p.jobs.join(", "),
              items: p.items.join("; "),
              action: "",
            },
            cells: {
              po: <Link href={`/purchasing/${p.id}`} className={`font-medium ${link}`}>{p.label}</Link>,
              items: <ul className="text-sm">{p.items.map((i) => <li key={i}>{i}</li>)}</ul>,
              action: (
                <Link href={`/receiving/new?po=${p.id}`} className="whitespace-nowrap rounded-md bg-safety px-3 py-1.5 text-sm font-medium text-charcoal hover:bg-safety-dark">
                  Create receiver
                </Link>
              ),
            },
          }))}
        />
      </RecordSection>

      <RecordSection title="Receivers" hint="Each delivery booked, newest first." testId="receivers">
        <DataTable
          id="receiving-receivers"
          empty={q ? "No receiver matches." : "No deliveries received yet."}
          columns={[
            { key: "receiver", label: "Receiver" },
            { key: "date", label: "Received", kind: "date" },
            { key: "po", label: "PO" },
            { key: "supplier", label: "Supplier" },
            { key: "slip", label: "Packing slip" },
            { key: "lines", label: "Lines", kind: "number" },
            { key: "by", label: "By" },
          ]}
          rows={receivers.map((r) => ({
            id: r.id,
            testId: "receiver-row",
            values: {
              receiver: r.label,
              date: day(r.receivedAt),
              po: r.po.label,
              supplier: r.supplier.name,
              slip: r.packingSlip ?? "",
              lines: String(r.lines),
              by: r.byName ?? "",
            },
            cells: {
              receiver: <Link href={`/receiving/${r.id}`} className={`font-medium ${link}`}>{r.label}</Link>,
              po: <Link href={`/purchasing/${r.po.id}`} className={link}>{r.po.label}</Link>,
            },
          }))}
        />
      </RecordSection>
    </div>
  );
}
