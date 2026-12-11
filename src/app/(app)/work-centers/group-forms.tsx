"use client";

import { useActionState } from "react";
import { Field, FormError, FormSuccess, SubmitButton } from "@/components/form";
import { createGroupAction, renameGroupAction } from "./actions";

export function AddGroupForm() {
  const [state, action, pending] = useActionState(createGroupAction, undefined);
  return (
    <form action={action} key={state?.ok ?? ""} className="flex flex-wrap items-end gap-3">
      <div className="w-64"><Field label="New group" name="name" placeholder="e.g. 3-axis mills" error={state?.fields?.name} /></div>
      <div className="w-36"><SubmitButton pending={pending}>Add group</SubmitButton></div>
      <div className="w-full"><FormError message={state?.fields ? undefined : state?.error} /><FormSuccess message={state?.ok} /></div>
    </form>
  );
}

export function RenameGroupForm({ id, name }: { id: string; name: string }) {
  const [state, action, pending] = useActionState(renameGroupAction.bind(null, id), undefined);
  return (
    <form action={action} className="flex flex-wrap items-center gap-2">
      <input name="name" aria-label={`Group name ${name}`} defaultValue={name} className="w-56 rounded-md border border-slate-300 px-2 py-1 font-medium" />
      <button disabled={pending} className="rounded-md border border-slate-300 bg-white px-2 py-1 text-sm hover:bg-slate-100">Rename</button>
      {state?.ok && <span role="status" className="text-sm text-green-800">{state.ok}</span>}
      {(state?.error || state?.fields) && <span role="alert" className="text-sm text-red-700">{state.fields?.name ?? state.error}</span>}
    </form>
  );
}
