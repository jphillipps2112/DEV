"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAuth } from "@/server/auth/current";
import { ForbiddenError } from "@/server/auth/permissions";
import {
  createWorkCenter, setWorkCenterActive, updateWorkCenter, workCenterSchema,
} from "@/server/services/work-centers";
import { UserFacingError } from "@/server/services/errors";
import { createWorkCenterGroup, deleteWorkCenterGroup, groupSchema, updateWorkCenterGroup } from "@/server/services/employees";
import { fieldErrors } from "@/server/services/validation";
import type { FormState } from "@/components/form";

async function save(fn: () => Promise<unknown>): Promise<FormState | null> {
  try {
    await fn();
    return null;
  } catch (e) {
    if (e instanceof UserFacingError || e instanceof ForbiddenError) return { error: e.message };
    throw e;
  }
}

export async function createWorkCenterAction(_p: FormState, fd: FormData): Promise<FormState> {
  const auth = await requireAuth();
  const input = Object.fromEntries(fd) as Record<string, string>;
  const parsed = workCenterSchema.safeParse(input);
  if (!parsed.success) return { fields: fieldErrors(parsed.error) };
  const failed = await save(() => createWorkCenter(auth, input as never));
  if (failed) return failed;
  revalidatePath("/work-centers");
  return { ok: `${parsed.data.name} added.` };
}

export async function updateWorkCenterAction(id: string, _p: FormState, fd: FormData): Promise<FormState> {
  const auth = await requireAuth();
  const input = Object.fromEntries(fd) as Record<string, string>;
  const parsed = workCenterSchema.safeParse(input);
  if (!parsed.success) return { fields: fieldErrors(parsed.error) };
  const failed = await save(() => updateWorkCenter(auth, id, input as never));
  if (failed) return failed;
  revalidatePath("/work-centers");
  redirect("/work-centers");
}

export async function setWorkCenterActiveAction(id: string, active: boolean) {
  const auth = await requireAuth();
  await setWorkCenterActive(auth, id, active);
  revalidatePath("/work-centers");
}

export async function createGroupAction(_p: FormState, fd: FormData): Promise<FormState> {
  const auth = await requireAuth();
  const input = Object.fromEntries(fd) as Record<string, string>;
  const parsed = groupSchema.safeParse(input);
  if (!parsed.success) return { fields: fieldErrors(parsed.error) };
  const failed = await save(() => createWorkCenterGroup(auth, input as never));
  if (failed) return failed;
  revalidatePath("/work-centers");
  return { ok: `${parsed.data.name} added.` };
}

export async function renameGroupAction(id: string, _p: FormState, fd: FormData): Promise<FormState> {
  const auth = await requireAuth();
  const input = Object.fromEntries(fd) as Record<string, string>;
  const parsed = groupSchema.safeParse(input);
  if (!parsed.success) return { fields: fieldErrors(parsed.error) };
  const failed = await save(() => updateWorkCenterGroup(auth, id, input as never));
  if (failed) return failed;
  revalidatePath("/work-centers");
  return { ok: "Saved." };
}

export async function deleteGroupAction(id: string) {
  const auth = await requireAuth();
  await deleteWorkCenterGroup(auth, id);
  revalidatePath("/work-centers");
}
