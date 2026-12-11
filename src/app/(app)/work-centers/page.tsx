import Link from "next/link";
import { requireAuth } from "@/server/auth/current";
import { hasRole } from "@/server/auth/permissions";
import { listWorkCenters } from "@/server/services/work-centers";
import { listWorkCenterGroups } from "@/server/services/employees";
import { formatMoney } from "@/lib/money";
import { Badge, NoAccess, PageHeader } from "@/components/ui";
import { WorkCenterForm } from "./work-center-form";
import { createWorkCenterAction, deleteGroupAction, setWorkCenterActiveAction } from "./actions";
import { AddGroupForm, RenameGroupForm } from "./group-forms";

export const metadata = { title: "Work centers — WorkingMan ERP" };

export default async function WorkCentersPage() {
  const auth = await requireAuth();
  if (!hasRole(auth, "ADMIN", "OFFICE")) return <NoAccess />;
  const isAdmin = auth.role === "ADMIN";
  const [centers, groups] = await Promise.all([listWorkCenters(auth, { includeInactive: isAdmin }), listWorkCenterGroups(auth)]);
  const groupOptions = groups.map((g) => ({ value: g.id, label: g.name }));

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
                <th className="px-4 py-2 font-medium">Alternates group</th>
                <th className="px-4 py-2 text-right font-medium">Hourly rate</th>
                <th className="px-4 py-2 text-right font-medium">Machine + overhead</th>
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
                  <td className="px-4 py-2">{w.groupName ?? "—"}</td>
                  <td className="px-4 py-2 text-right tabular-nums">{formatMoney(w.hourlyRate)}</td>
                  <td className="px-4 py-2 text-right tabular-nums">{w.machineRate ? formatMoney(w.machineRate) : "—"}</td>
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
          <WorkCenterForm action={createWorkCenterAction} groups={groupOptions} submitLabel="Add work center" />
        </section>
      )}
      <section className="max-w-3xl space-y-3" data-testid="wc-groups">
        <h2 className="text-lg font-semibold">Alternates groups</h2>
        <p className="text-sm text-slate-600">
          Group machines that can do the same work (e.g. &ldquo;3-axis mills&rdquo;), so a job can move to another
          machine in its group. Put a work center in a group from its Edit page.
        </p>
        {groups.length === 0 ? (
          <p className="text-sm text-slate-600">No groups yet.</p>
        ) : (
          <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200 bg-white">
            {groups.map((g) => (
              <li key={g.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3" data-testid="wc-group">
                <div>
                  {isAdmin ? <RenameGroupForm id={g.id} name={g.name} /> : <span className="font-medium">{g.name}</span>}
                  <p className="text-sm text-slate-600">{g.workCenters.length ? g.workCenters.map((w) => w.name).join(", ") : "No work centers yet"}</p>
                </div>
                {isAdmin && (
                  <form action={deleteGroupAction.bind(null, g.id)}>
                    <button className="rounded-md px-2 py-1 text-sm text-slate-700 hover:bg-slate-100">Delete group</button>
                  </form>
                )}
              </li>
            ))}
          </ul>
        )}
        {isAdmin && <AddGroupForm />}
      </section>
    </div>
  );
}
