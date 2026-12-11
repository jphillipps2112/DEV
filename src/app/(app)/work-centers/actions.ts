"use server";

import { revalidatePath } from "next/cache";
import { requireAuth } from "@/server/auth/current";
import { ForbiddenError } from "@/server/auth/permissions";
import {
  addWorkCenterAlternate, createWorkCenter, removeWorkCenterAlternate, setWorkCenterActive, setWorkCenterRate, updateWorkCenter,
  workCenterSchema,
} from "@/server/services/work-centers";
import { UserFacingError } from "@/server/services/errors";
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

/** Form fields, with the ticked alternates as a list and the "rate:<id>" boxes as prices per billing rate. */
function formInput(fd: FormData) {
  const fields = Object.fromEntries(fd) as Record<string, string>;
  const rates: Record<string, string> = {};
  for (const [k, v] of Object.entries(fields)) {
    if (k.startsWith("rate:")) {
      rates[k.slice(5)] = String(v);
      delete fields[k];
    }
  }
  delete fields.alternatesListed;
  // Only the add form lists alternates; the work center's page changes them in their own grid.
  const alternateIds = fd.has("alternatesListed") ? fd.getAll("alternateIds").map(String) : undefined;
  return { ...fields, alternateIds, rates };
}

export async function createWorkCenterAction(_p: FormState, fd: FormData): Promise<FormState> {
  const auth = await requireAuth();
  const input = formInput(fd);
  const parsed = workCenterSchema.safeParse(input);
  if (!parsed.success) return { fields: fieldErrors(parsed.error) };
  const failed = await save(() => createWorkCenter(auth, input as never));
  if (failed) return failed;
  revalidatePath("/work-centers");
  return { ok: `${parsed.data.name} added.` };
}

export async function updateWorkCenterAction(id: string, _p: FormState, fd: FormData): Promise<FormState> {
  const auth = await requireAuth();
  const input = formInput(fd);
  const parsed = workCenterSchema.safeParse(input);
  if (!parsed.success) return { fields: fieldErrors(parsed.error) };
  const failed = await save(() => updateWorkCenter(auth, id, input as never));
  if (failed) return failed;
  revalidatePath("/work-centers");
  revalidatePath(`/work-centers/${id}`);
  revalidatePath("/settings/billing-rates");
  return { ok: "Saved." };
}

async function change(id: string, fn: () => Promise<unknown>, ok = ""): Promise<FormState> {
  const failed = await save(fn);
  if (failed) return failed;
  revalidatePath("/work-centers");
  revalidatePath(`/work-centers/${id}`);
  revalidatePath("/settings/billing-rates");
  return { ok };
}

export async function setWorkCenterRateAction(id: string, billingRateId: string, _p: FormState, fd: FormData) {
  const auth = await requireAuth();
  return change(id, () => setWorkCenterRate(auth, id, billingRateId, String(fd.get("rate") ?? "")), "Saved.");
}

export async function addWorkCenterAlternateAction(id: string, _p: FormState, fd: FormData) {
  const auth = await requireAuth();
  return change(id, () => addWorkCenterAlternate(auth, id, String(fd.get("alternateId") ?? "")), "Alternate added.");
}

export async function removeWorkCenterAlternateAction(id: string, alternateId: string, _p: FormState, _fd: FormData) {
  const auth = await requireAuth();
  return change(id, () => removeWorkCenterAlternate(auth, id, alternateId));
}

export async function setWorkCenterActiveAction(id: string, active: boolean) {
  const auth = await requireAuth();
  await setWorkCenterActive(auth, id, active);
  revalidatePath("/work-centers");
  revalidatePath(`/work-centers/${id}`);
}
