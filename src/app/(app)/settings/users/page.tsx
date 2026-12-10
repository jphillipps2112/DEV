import { requireAuth } from "@/server/auth/current";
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
      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50 text-slate-600">
            <tr>
              <th className="px-4 py-2 font-medium">Name</th>
              <th className="px-4 py-2 font-medium">Email</th>
              <th className="px-4 py-2 font-medium">Role</th>
            </tr>
          </thead>
          <tbody>
            {members.map((m) => (
              <tr key={m.id} className="border-t border-slate-100" data-testid="member-row">
                <td className="px-4 py-2">{m.name}{m.isYou && <span className="text-slate-500"> (you)</span>}</td>
                <td className="px-4 py-2">{m.email}</td>
                <td className="px-4 py-2">
                  {m.isYou ? ROLE_LABELS[m.role] : <MemberActions membershipId={m.id} role={m.role} name={m.name} />}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <section className="max-w-md space-y-3">
        <h2 className="text-lg font-semibold">Add a user</h2>
        <p className="text-sm text-slate-600">
          Choose a starting password and share it with them. Email invitations will come later.
        </p>
        <AddMemberForm />
      </section>
    </div>
  );
}
