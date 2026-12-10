"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAuth } from "@/server/auth/current";
import { ForbiddenError } from "@/server/auth/permissions";
import { createPart, createRevision, partSchema, setPartActive, updatePart, type PartInput } from "@/server/services/parts";
import { UserFacingError } from "@/server/services/errors";
import { fieldErrors } from "@/server/services/validation";
import type { FormState } from "@/components/form";

function known(e: unknown): FormState | null {
  if (e instanceof UserFacingError || e instanceof ForbiddenError) return { error: e.message };
  return null;
}

function refresh(customerId?: string | null) {
  revalidatePath("/parts");
  if (customerId) revalidatePath(`/customers/${customerId}`);
}

export async function createPartAction(_p: FormState, fd: FormData): Promise<FormState> {
  const auth = await requireAuth();
  const input = Object.fromEntries(fd) as PartInput;
  const parsed = partSchema.safeParse(input);
  if (!parsed.success) return { fields: fieldErrors(parsed.error) };
  let id: string;
  try {
    id = (await createPart(auth, input)).id;
  } catch (e) {
    const k = known(e);
    if (k) return k;
    throw e;
  }
  refresh(parsed.data.customerId);
  redirect(`/parts/${id}`);
}

export async function updatePartAction(id: string, _p: FormState, fd: FormData): Promise<FormState> {
  const auth = await requireAuth();
  const input = Object.fromEntries(fd) as PartInput;
  const parsed = partSchema.safeParse(input);
  if (!parsed.success) return { fields: fieldErrors(parsed.error) };
  try {
    await updatePart(auth, id, input);
  } catch (e) {
    const k = known(e);
    if (k) return k;
    throw e;
  }
  refresh(parsed.data.customerId);
  revalidatePath(`/parts/${id}`);
  return { ok: "Saved." };
}

export async function createRevisionAction(id: string, _p: FormState, fd: FormData): Promise<FormState> {
  const auth = await requireAuth();
  const revision = String(fd.get("revision") ?? "").trim();
  if (!revision) return { fields: { revision: "Enter the new revision." } };
  let newId: string;
  try {
    newId = (await createRevision(auth, id, revision)).id;
  } catch (e) {
    const k = known(e);
    if (k) return k;
    throw e;
  }
  refresh();
  redirect(`/parts/${newId}`);
}

export async function setPartActiveAction(id: string, active: boolean) {
  const auth = await requireAuth();
  await setPartActive(auth, id, active);
  refresh();
  revalidatePath(`/parts/${id}`);
}
