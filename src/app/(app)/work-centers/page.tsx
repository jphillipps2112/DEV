import Link from "next/link";
import { requireAuth } from "@/server/auth/current";
import { hasRole } from "@/server/auth/permissions";
import { listWorkCenters } from "@/server/services/work-centers";
import { formatMoney } from "@/lib/money";
import { Badge, NoAccess, PageHeader } from "@/components/ui";
import { WorkCenterForm } from "./work-center-form";
import { createWorkCenterAction, setWorkCenterActiveAction } from "./actions";

export const metadata = { title: "Work centers — WorkingMan ERP" };

export default async function WorkCentersPage() {
  const auth = await requireAuth();
  if (!hasRole(auth, "ADMIN", "OFFICE")) return <NoAccess />;
  const isAdmin = auth.role === "ADMIN";
  const centers = await listWorkCenters(auth, { includeInactive: isAdmin });

  return (
    <div className="space-y-8">
      <PageHeader title="Work centers" />
      <p className="max-w-2xl text-slate-600">
        Machines and departments that jobs are routed through. Quotes use each one&apos;s hourly rate.
      </p>
      {centers.length === 0 ? (
        <p className="text-slate-600">No work centers yet.{isAdmin && " Add your first one below."}</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="px-4 py-2 font-medium">Name</th>
                <th className="px-4 py-2 font-medium">Description</th>
                <th className="px-4 py-2 text-right font-medium">Hourly rate</th>
                {isAdmin && <th className="px-4 py-2" />}
              </tr>
            </thead>
            <tbody>
              {centers.map((w) => (
                <tr key={w.id} className="border-t border-slate-100" data-testid="work-center-row">
                  <td className="px-4 py-2 font-medium">
                    {w.name}
                    {!w.active && <span className="ml-2"><Badge tone="amber">Inactive</Badge></span>}
                  </td>
                  <td className="px-4 py-2">{w.description ?? "—"}</td>
                  <td className="px-4 py-2 text-right tabular-nums">{formatMoney(w.hourlyRate)}</td>
                  {isAdmin && (
                    <td className="px-4 py-2 text-right">
                      <div className="flex justify-end gap-2">
                        <Link href={`/work-centers/${w.id}`} className="rounded-md px-2 py-1 text-charcoal underline decoration-steel/50 underline-offset-2 hover:bg-safety/20">Edit</Link>
                        <form action={setWorkCenterActiveAction.bind(null, w.id, !w.active)}>
                          <button className="rounded-md px-2 py-1 text-slate-700 hover:bg-slate-100">
                            {w.active ? "Deactivate" : "Reactivate"}
                          </button>
                        </form>
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {isAdmin && (
        <section className="max-w-md space-y-3">
          <h2 className="text-lg font-semibold">Add a work center</h2>
          <WorkCenterForm action={createWorkCenterAction} submitLabel="Add work center" />
        </section>
      )}
    </div>
  );
}
