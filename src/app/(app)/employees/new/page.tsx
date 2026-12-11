import Link from "next/link";
import { requireAuth } from "@/server/auth/current";
import { linkableLogins } from "@/server/services/employees";
import { listWorkCenters } from "@/server/services/work-centers";
import { NoAccess, PageHeader } from "@/components/ui";
import { EmployeeForm } from "../employee-form";
import { createEmployeeAction } from "../actions";

export const metadata = { title: "Add employee — WorkingMan ERP" };

export default async function NewEmployeePage() {
  const auth = await requireAuth();
  if (auth.role !== "ADMIN") return <NoAccess />;
  const [logins, wcs] = await Promise.all([linkableLogins(auth), listWorkCenters(auth)]);
  return (
    <div className="max-w-3xl space-y-5">
      <Link href="/employees" className="text-sm text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal">← Employees</Link>
      <PageHeader title="Add employee" />
      <EmployeeForm
        action={createEmployeeAction}
        logins={logins}
        workCenters={wcs.map((w) => ({ id: w.id, name: w.name, group: w.groupName }))}
        submitLabel="Add employee"
      />
    </div>
  );
}
