"use server";

import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requireAuth } from "@/server/auth/current";
import { ForbiddenError } from "@/server/auth/permissions";
import * as inventory from "@/server/services/inventory";
import type { Valuation } from "@/server/services/inventory-math";
import { UserFacingError } from "@/server/services/errors";
import { fieldErrors } from "@/server/services/validation";
import type { FormState } from "@/components/form";

type Auth = Awaited<ReturnType<typeof requireAuth>>;

async function run(partId: string | null, fn: (a: Auth) => Promise<unknown>, ok: string): Promise<FormState> {
  const auth = await requireAuth();
  try {
    await fn(auth);
  } catch (e) {
    if (e instanceof UserFacingError || e instanceof ForbiddenError) return { error: e.message };
    if (e instanceof ZodError) return { fields: fieldErrors(e), error: "Please check the highlighted fields." };
    throw e;
  }
  if (partId) revalidatePath(`/parts/${partId}`);
  revalidatePath("/inventory");
  return { ok };
}

const form = <T,>(fd: FormData) => Object.fromEntries(fd) as T;

export async function receiveStockAction(partId: string, _p: FormState, fd: FormData) {
  return run(partId, (a) => inventory.receiveStock(a, partId, form(fd)), "Received.");
}

export async function adjustStockAction(partId: string, _p: FormState, fd: FormData) {
  return run(partId, (a) => inventory.adjustStock(a, partId, form(fd)), "Stock adjusted.");
}

export async function setStandardCostAction(partId: string, _p: FormState, fd: FormData) {
  return run(partId, (a) => inventory.setStandardCost(a, partId, { standardCost: String(fd.get("standardCost") ?? "") }), "Saved.");
}

export async function setValuationAction(_p: FormState, fd: FormData) {
  const r = await run(null, (a) => inventory.setValuation(a, String(fd.get("method") ?? "") as Valuation), "Saved.");
  revalidatePath("/settings/company");
  return r;
}
