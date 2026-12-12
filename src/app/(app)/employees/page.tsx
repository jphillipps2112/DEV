import Link from "next/link";
import { imagesFor } from "@/server/services/images";
import { RecordPicture } from "@/components/record-picture";
import { DataTable } from "@/components/data-table";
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
  const pictures = await imagesFor(auth, "EMPLOYEE", employees.map((e) => e.id));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Employees"
        actions={isAdmin ? (
          <>
            <a href="/employees/badges" target="_blank" className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm hover:bg-slate-100">Print badges</a>
            <Link href="/employees/pay" className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm hover:bg-slate-100">Pay classes &amp; burden</Link>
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
        <DataTable
          id="employees"
          columns={[
            { key: "pic", label: "", plain: true, className: "w-12" },
            { key: "badge", label: "Badge" },
            { key: "name", label: "Name" },
            { key: "centers", label: "Work centers" },
            { key: "login", label: "Login" },
            { key: "state", label: "Status" },
            ...(isAdmin ? [{ key: "pay", label: "Pay rate", kind: "money" as const }, { key: "actions", label: "", plain: true }] : []),
          ]}
          rows={employees.map((e) => ({
            id: e.id,
            testId: "employee-row",
            values: { pic: null,
              badge: e.number,
              name: e.name,
              centers: e.workCenters.map((w) => w.name).join(", ") || null,
              login: e.login ?? null,
              state: e.active ? "Active" : "Inactive",
              pay: e.payRate ?? null,
              actions: null,
            },
            cells: {
              pic: pictures.get(e.id) ? <RecordPicture image={pictures.get(e.id)!} alt={`${e.name} photo`} size="xs" /> : null,
              name: (
                <span className="font-medium">
                  {e.name}
                  {!e.active && <span className="ml-2"><Badge tone="amber">Inactive</Badge></span>}
                  {e.hasPin && <span className="ml-2 text-xs font-normal text-steel">PIN set</span>}
                </span>
              ),
              centers: e.workCenters.length ? e.workCenters.map((w) => w.name).join(", ") : <span className="text-amber-800">None yet</span>,
              pay: e.payRate ? `${formatMoney(e.payRate)}/h` : "—",
              actions: (
                <div className="flex justify-end gap-2">
                  <Link href={`/employees/${e.id}`} className={`rounded-md px-2 py-1 ${link}`}>Edit</Link>
                  <form action={setEmployeeActiveAction.bind(null, e.id, !e.active)}>
                    <button className="rounded-md px-2 py-1 text-slate-700 hover:bg-slate-100">{e.active ? "Deactivate" : "Reactivate"}</button>
                  </form>
                </div>
              ),
            },
          }))}
        />
      )}
    </div>
  );
}
