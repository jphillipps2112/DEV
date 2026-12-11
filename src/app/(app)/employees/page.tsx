import Link from "next/link";
import { requireAuth } from "@/server/auth/current";
import { hasRole } from "@/server/auth/permissions";
import { listEmployees } from "@/server/services/employees";
import { formatMoney } from "@/lib/money";
import { Badge, ButtonLink, NoAccess, PageHeader } from "@/components/ui";
import { setEmployeeActiveAction } from "./actions";

export const metadata = { title: "Employees — WorkingMan ERP" };

const link = "text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal";

export default async function EmployeesPage() {
  const auth = await requireAuth();
  if (!hasRole(auth, "ADMIN", "OFFICE")) return <NoAccess />;
  const isAdmin = auth.role === "ADMIN";
  const employees = await listEmployees(auth, { includeInactive: isAdmin });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Employees"
        actions={isAdmin ? (
          <>
            <Link href="/employees/pay" className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm hover:bg-slate-100">Pay classes &amp; burden</Link>
            <ButtonLink href="/employees/new">Add employee</ButtonLink>
          </>
        ) : undefined}
      />
      <p className="max-w-3xl text-slate-600">
        The people who work in the shop, and the work centers each may run. An employee doesn&apos;t need a login: at
        the shop tablet they use their badge number and PIN.{isAdmin ? " Pay rates are seen by Admins only." : ""}
      </p>
      {employees.length === 0 ? (
        <p className="text-slate-600">No employees yet.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="px-4 py-2 font-medium">Badge</th>
                <th className="px-4 py-2 font-medium">Name</th>
                <th className="px-4 py-2 font-medium">Work centers</th>
                <th className="px-4 py-2 font-medium">Login</th>
                {isAdmin && <th className="px-4 py-2 text-right font-medium">Pay rate</th>}
                {isAdmin && <th className="px-4 py-2" />}
              </tr>
            </thead>
            <tbody>
              {employees.map((e) => (
                <tr key={e.id} className="border-t border-slate-100 align-top" data-testid="employee-row">
                  <td className="px-4 py-2 tabular-nums">{e.number}</td>
                  <td className="px-4 py-2 font-medium">
                    {e.name}
                    {!e.active && <span className="ml-2"><Badge tone="amber">Inactive</Badge></span>}
                    {e.hasPin && <span className="ml-2 text-xs font-normal text-steel">PIN set</span>}
                  </td>
                  <td className="px-4 py-2">{e.workCenters.length ? e.workCenters.map((w) => w.name).join(", ") : <span className="text-amber-800">None yet</span>}</td>
                  <td className="px-4 py-2">{e.login ?? "—"}</td>
                  {isAdmin && <td className="px-4 py-2 text-right tabular-nums">{e.payRate ? `${formatMoney(e.payRate)}/h` : "—"}</td>}
                  {isAdmin && (
                    <td className="px-4 py-2 text-right">
                      <div className="flex justify-end gap-2">
                        <Link href={`/employees/${e.id}`} className={`rounded-md px-2 py-1 ${link}`}>Edit</Link>
                        <form action={setEmployeeActiveAction.bind(null, e.id, !e.active)}>
                          <button className="rounded-md px-2 py-1 text-slate-700 hover:bg-slate-100">{e.active ? "Deactivate" : "Reactivate"}</button>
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
    </div>
  );
}
