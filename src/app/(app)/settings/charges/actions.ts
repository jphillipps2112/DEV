"use server";

import { revalidatePath } from "next/cache";
import { requireAuth } from "@/server/auth/current";
import { ForbiddenError } from "@/server/auth/permissions";
import { createMiscCharge, miscChargeSchema, setMiscChargeActive, updateMiscCharge } from "@/server/services/misc-charges";
import { UserFacingError } from "@/server/services/errors";
import { fieldErrors } from "@/server/services/validation";
import type { FormState } from "@/components/form";

async function run(fn: () => Promise<unknown>, ok: string): Promise<FormState> {
  try {
    await fn();
  } catch (e) {
    if (e instanceof UserFacingError || e instanceof ForbiddenError) return { error: e.message };
    throw e;
  }
  revalidatePath("/settings/charges");
  return { ok };
}

const input = (fd: FormData) => ({ name: String(fd.get("name") ?? ""), defaultAmount: String(fd.get("defaultAmount") ?? "") });

export async function createMiscChargeAction(_p: FormState, fd: FormData): Promise<FormState> {
  const auth = await requireAuth();
  const parsed = miscChargeSchema.safeParse(input(fd));
  if (!parsed.success) return { fields: fieldErrors(parsed.error) };
  return run(() => createMiscCharge(auth, parsed.data), `${parsed.data.name} added.`);
}

export async function updateMiscChargeAction(id: string, _p: FormState, fd: FormData): Promise<FormState> {
  const auth = await requireAuth();
  const parsed = miscChargeSchema.safeParse(input(fd));
  if (!parsed.success) return { fields: fieldErrors(parsed.error) };
  return run(() => updateMiscCharge(auth, id, parsed.data), "Saved.");
}

export async function setMiscChargeActiveAction(id: string, active: boolean, _p: FormState): Promise<FormState> {
  const auth = await requireAuth();
  return run(() => setMiscChargeActive(auth, id, active), active ? "In use again." : "No longer offered.");
}
