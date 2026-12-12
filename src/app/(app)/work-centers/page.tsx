import Link from "next/link";
import { imagesFor } from "@/server/services/images";
import { RecordPicture } from "@/components/record-picture";
import { DataTable } from "@/components/data-table";
import { requireAuth } from "@/server/auth/current";
import { hasRole } from "@/server/auth/permissions";
import { listWorkCenters } from "@/server/services/work-centers";
import { listBillingRates, workCenterRates } from "@/server/services/billing-rates";
import { formatMoney } from "@/lib/money";
import { Badge, NoAccess, PageHeader } from "@/components/ui";
import { WorkCenterForm } from "./work-center-form";
import { RecordSection } from "@/components/record-card";
import { createWorkCenterAction, setWorkCenterActiveAction } from "./actions";

export const metadata = { title: "Work centers — WorkingMan ERP" };

export default async function WorkCentersPage() {
  const auth = await requireAuth();
  if (!hasRole(auth, "ADMIN", "OFFICE")) return <NoAccess />;
  const isAdmin = auth.role === "ADMIN";
  const centers = await listWorkCenters(auth, { includeInactive: isAdmin });
  const pictures = await imagesFor(auth, "WORK_CENTER", centers.map((w) => w.id));
  const names = await listBillingRates(auth);
  const standardName = names.find((r) => r.isStandard)?.name ?? "Standard";
  const newRates = isAdmin ? (await workCenterRates(auth, "")).filter((r) => r.active) : [];

  return (
    <div className="space-y-8">
      <PageHeader
        title="Work centers"
        actions={
          <a href="/work-centers/barcodes" target="_blank" className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm hover:bg-slate-100">
            Print barcode list
          </a>
        }
      />
      <p className="max-w-2xl text-slate-600">
        Machines and departments that jobs are routed through. Quotes use each one&apos;s hourly rate for the billing rate they pick (see{" "}
        <Link href="/settings/billing-rates" className="underline decoration-steel/50 underline-offset-2">Billing rates</Link>).
      </p>
      {centers.length === 0 ? (
        <p className="text-slate-600">No work centers yet.{isAdmin && " Add your first one below."}</p>
      ) : (
        <DataTable
          id="work-centers"
          columns={[
            { key: "pic", label: "", plain: true, className: "w-12" },
            { key: "name", label: "Name" },
            { key: "description", label: "Description" },
            { key: "alternates", label: "Alternates" },
            { key: "reassign", label: "Moves to alternates" },
            { key: "scheduling", label: "Scheduling" },
            { key: "rate", label: `${standardName} rate`, kind: "money" },
            { key: "machine", label: "Machine + overhead", kind: "money" },
            { key: "labor", label: "Std labor cost", kind: "money" },
            { key: "state", label: "Status" },
            ...(isAdmin ? [{ key: "actions", label: "", plain: true }] : []),
          ]}
          rows={centers.map((w) => ({
            id: w.id,
            testId: "work-center-row",
            values: { pic: null, name: w.name, description: w.description ?? null, alternates: w.alternates.filter((a) => a.active).map((a) => a.name).join(", ") || null, reassign: w.reassignMode === "AUTOMATIC" ? "Automatically" : "By hand", scheduling: w.scheduling === "FINITE" ? "Finite" : "Infinite", rate: w.hourlyRate, machine: w.machineRate ?? null, labor: w.laborCostRate ?? null, state: w.active ? "Active" : "Inactive", actions: null },
            cells: {
              pic: pictures.get(w.id) ? <RecordPicture image={pictures.get(w.id)!} alt={`${w.name} photo`} size="xs" /> : null,
              name: (
                <span className="font-medium">
                  {w.name}
                  {!w.active && <span className="ml-2"><Badge tone="amber">Inactive</Badge></span>}
                </span>
              ),
              machine: w.machineRate ? formatMoney(w.machineRate) : "—",
              labor: w.laborCostRate ? formatMoney(w.laborCostRate) : "—",
              actions: (
                <div className="flex justify-end gap-2">
                  <Link href={`/work-centers/${w.id}`} className="rounded-md px-2 py-1 text-charcoal underline decoration-steel/50 underline-offset-2 hover:bg-safety/20">Edit</Link>
                  <form action={setWorkCenterActiveAction.bind(null, w.id, !w.active)}>
                    <button className="rounded-md px-2 py-1 text-slate-700 hover:bg-slate-100">{w.active ? "Deactivate" : "Reactivate"}</button>
                  </form>
                </div>
              ),
            },
          }))}
        />
      )}
      {isAdmin && (
        <RecordSection title="Add a work center" card>
          <WorkCenterForm adding action={createWorkCenterAction} others={centers.filter((w) => w.active)} standardName={standardName} rates={newRates} submitLabel="Add work center" />
        </RecordSection>
      )}
    </div>
  );
}
