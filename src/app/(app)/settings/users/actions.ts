"use server";

import { revalidatePath } from "next/cache";
import { requireAuth } from "@/server/auth/current";
import { ForbiddenError } from "@/server/auth/permissions";
import { addMember, addMemberSchema, changeRole, removeMember } from "@/server/services/members";
import { UserFacingError } from "@/server/services/errors";
import { fieldErrors } from "@/server/services/validation";
import type { FormState } from "@/components/form";
import type { Role } from "@/generated/prisma/client";

async function run(fn: () => Promise<void>, ok: string): Promise<FormState> {
  try {
    await fn();
  } catch (e) {
    if (e instanceof UserFacingError || e instanceof ForbiddenError) return { error: e.message };
    throw e;
  }
  revalidatePath("/settings/users");
  return { ok };
}

export async function addMemberAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const auth = await requireAuth();
  const parsed = addMemberSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fields: fieldErrors(parsed.error) };
  return run(() => addMember(auth, parsed.data).then(() => {}), `${parsed.data.name} was added.`);
}

export async function changeRoleAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const auth = await requireAuth();
  return run(
    () => changeRole(auth, String(formData.get("membershipId")), formData.get("role") as Role),
    "Role updated.",
  );
}

export async function removeMemberAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const auth = await requireAuth();
  return run(() => removeMember(auth, String(formData.get("membershipId"))), "User removed.");
}
