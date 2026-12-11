"use server";

import { revalidatePath } from "next/cache";
import { requireAuth } from "@/server/auth/current";
import { ForbiddenError } from "@/server/auth/permissions";
import {
  billingRateSchema, createBillingRate, renameBillingRate, setBillingRateActive, setRateOnAllWorkCenters,
} from "@/server/services/billing-rates";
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
  revalidatePath("/settings/billing-rates");
  revalidatePath("/work-centers");
  revalidatePath("/work-centers/[id]", "page");
  revalidatePath("/quotes/[id]", "page");
  return { ok };
}

export async function createBillingRateAction(_p: FormState, fd: FormData): Promise<FormState> {
  const auth = await requireAuth();
  const parsed = billingRateSchema.safeParse({ name: fd.get("name") ?? "" });
  if (!parsed.success) return { fields: fieldErrors(parsed.error) };
  const amount = String(fd.get("amount") ?? "").trim();
  let count = 0;
  const result = await run(async () => {
    count = (await createBillingRate(auth, { ...parsed.data, amount })).count;
  }, "");
  if (result?.error) return result;
  return {
    ok: amount
      ? `${parsed.data.name} added at $${amount}/h on ${count === 1 ? "1 work center" : `${count} work centers`}. Change single machines on their own pages.`
      : `${parsed.data.name} added. Work centers charge their Standard price for it until you give it a price.`,
  };
}

export async function renameBillingRateAction(id: string, _p: FormState, fd: FormData): Promise<FormState> {
  const auth = await requireAuth();
  const parsed = billingRateSchema.safeParse({ name: fd.get("name") ?? "" });
  if (!parsed.success) return { fields: fieldErrors(parsed.error) };
  return run(() => renameBillingRate(auth, id, parsed.data), "Saved.");
}

export async function setBillingRateActiveAction(id: string, active: boolean, _p: FormState): Promise<FormState> {
  const auth = await requireAuth();
  return run(() => setBillingRateActive(auth, id, active), active ? "In use again." : "No longer offered on quotes.");
}

export async function setRateOnAllAction(id: string, _p: FormState, fd: FormData): Promise<FormState> {
  const auth = await requireAuth();
  let count = 0;
  const result = await run(async () => {
    count = await setRateOnAllWorkCenters(auth, id, String(fd.get("amount") ?? ""));
  }, "");
  if (result?.error) return result;
  return { ok: `Set on ${count === 1 ? "1 work center" : `${count} work centers`}.` };
}
