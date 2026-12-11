import { requireAuth } from "@/server/auth/current";
import { RecordSection } from "@/components/record-card";
import { DataTable } from "@/components/data-table";
import { ROLE_LABELS } from "@/server/auth/permissions";
import { listMembers } from "@/server/services/members";
import { AddMemberForm, MemberActions } from "./member-forms";

export const metadata = { title: "Users — WorkingMan ERP" };

export default async function UsersPage() {
  const auth = await requireAuth();
  if (auth.role !== "ADMIN") {
    return <p className="text-slate-700">Only Admins can manage users.</p>;
  }
  const members = await listMembers(auth);
  return (
    <div className="space-y-8">
      <h1 className="text-2xl font-semibold">Users</h1>
      <DataTable
        id="users"
        columns={[
          { key: "name", label: "Name" },
          { key: "email", label: "Email" },
          { key: "role", label: "Role" },
        ]}
        rows={members.map((m) => ({
          id: m.id,
          testId: "member-row",
          values: { name: m.name, email: m.email, role: ROLE_LABELS[m.role] },
          cells: {
            name: <>{m.name}{m.isYou && <span className="text-slate-500"> (you)</span>}</>,
            role: m.isYou ? ROLE_LABELS[m.role] : <MemberActions membershipId={m.id} role={m.role} name={m.name} />,
          },
        }))}
      />
      <RecordSection title="Add a user" card>
        <p className="text-sm text-slate-600">
          Choose a starting password and share it with them. Email invitations will come later.
        </p>
        <AddMemberForm />
      </RecordSection>
    </div>
  );
}
