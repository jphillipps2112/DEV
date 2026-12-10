"use client";

import { useActionState, useId } from "react";
import { addMemberAction, changeRoleAction, removeMemberAction } from "./actions";
import { Field, FormError, SubmitButton } from "@/components/form";

const ROLES = [
  { value: "ADMIN", label: "Admin" },
  { value: "OFFICE", label: "Office" },
  { value: "SHOP_FLOOR", label: "Shop Floor" },
];

export function AddMemberForm() {
  const [state, action, pending] = useActionState(addMemberAction, undefined);
  const roleId = useId();
  return (
    <form action={action} className="space-y-4 rounded-lg border border-slate-200 bg-white p-4">
      <FormError message={state?.error} />
      {state?.ok && <p role="status" className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-800">{state.ok}</p>}
      <Field label="Name" name="name" required error={state?.fields?.name} />
      <Field label="Email" name="email" type="email" required error={state?.fields?.email} />
      <div className="space-y-1">
        <label htmlFor={roleId} className="block text-sm font-medium text-slate-700">Role</label>
        <select id={roleId} name="role" defaultValue="SHOP_FLOOR" className="block w-full rounded-md border border-slate-300 bg-white px-3 py-2">
          {ROLES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
        </select>
      </div>
      <Field label="Starting password (10+ characters)" name="password" type="text" minLength={10} required autoComplete="off" error={state?.fields?.password} />
      <SubmitButton pending={pending}>Add user</SubmitButton>
    </form>
  );
}

export function MemberActions({ membershipId, role, name }: { membershipId: string; role: string; name: string }) {
  const [roleState, roleAction, rolePending] = useActionState(changeRoleAction, undefined);
  const [removeState, removeAction, removePending] = useActionState(removeMemberAction, undefined);
  const error = roleState?.error ?? removeState?.error;
  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center gap-2">
        <form action={roleAction} className="flex items-center gap-2">
          <input type="hidden" name="membershipId" value={membershipId} />
          <select name="role" defaultValue={role} aria-label={`Role for ${name}`} className="rounded-md border border-slate-300 bg-white px-2 py-1">
            {ROLES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
          </select>
          <button disabled={rolePending} className="rounded-md border border-slate-300 px-2 py-1 hover:bg-slate-100">Save</button>
        </form>
        <form
          action={removeAction}
          onSubmit={(e) => { if (!confirm(`Remove ${name} from your company?`)) e.preventDefault(); }}
        >
          <input type="hidden" name="membershipId" value={membershipId} />
          <button disabled={removePending} className="rounded-md px-2 py-1 text-red-700 hover:bg-red-50">Remove</button>
        </form>
      </div>
      {error && <p className="text-sm text-red-700">{error}</p>}
    </div>
  );
}
