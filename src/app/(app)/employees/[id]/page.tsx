import Link from "next/link";
import { RecordHeaderCard } from "@/components/record-card";
import { canEditImage, imageFor } from "@/server/services/images";
import { RecordPicture } from "@/components/record-picture";
import { requireAuth } from "@/server/auth/current";
import { getEmployee, linkableLogins } from "@/server/services/employees";
import { listWorkCenters } from "@/server/services/work-centers";
import { UserFacingError } from "@/server/services/errors";
import { NoAccess, PageHeader } from "@/components/ui";
import { EmployeeForm } from "../employee-form";
import { updateEmployeeAction } from "../actions";

export const metadata = { title: "Edit employee — WorkingMan ERP" };

export default async function EditEmployeePage({ params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth();
  if (auth.role !== "ADMIN") return <NoAccess />;
  const { id } = await params;
  let e;
  try {
    e = await getEmployee(auth, id);
  } catch (err) {
    if (err instanceof UserFacingError) return <p>Employee not found.</p>;
    throw err;
  }
  const [logins, wcs] = await Promise.all([linkableLogins(auth, id), listWorkCenters(auth, { includeInactive: true })]);
  // Show inactive work centers only if this employee is already allowed on them.
  const allowed = new Set(e.workCenters.map((w) => w.id));
  const choices = wcs.filter((w) => w.active || allowed.has(w.id));
  const picture = await imageFor(auth, "EMPLOYEE", id);
  return (
    <div className="space-y-6">
      <Link href="/employees" className="text-sm text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal">← Employees</Link>
      <RecordHeaderCard>
      <PageHeader title={e.name} picture={<RecordPicture image={picture} alt={`${e.name} photo`} placeholder="No photo" edit={canEditImage(auth, "EMPLOYEE") ? { kind: "employees", recordId: id, path: `/employees/${id}` } : undefined} />}
        actions={<a href={`/employees/badges?id=${id}`} target="_blank" className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm hover:bg-slate-100">Print badge</a>} />
      <div className="max-w-3xl">
      <EmployeeForm
        action={updateEmployeeAction.bind(null, id)}
        values={{ ...e, workCenterIds: [...allowed] }}
        logins={logins}
        workCenters={choices.map((w) => ({ id: w.id, name: w.active ? w.name : `${w.name} (inactive)` }))}
        submitLabel="Save changes"
      />
      </div>
      </RecordHeaderCard>
    </div>
  );
}
