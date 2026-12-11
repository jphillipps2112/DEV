"use server";

import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requireAuth } from "@/server/auth/current";
import { ForbiddenError } from "@/server/auth/permissions";
import { createScrapReason, setScrapReasonActive, updateScrapReason } from "@/server/services/scrap-reasons";
import { UserFacingError } from "@/server/services/errors";
import { fieldErrors } from "@/server/services/validation";
import type { FormState } from "@/components/form";

async function change(fn: (a: Awaited<ReturnType<typeof requireAuth>>) => Promise<unknown>, ok: string): Promise<FormState> {
  const auth = await requireAuth();
  try {
    await fn(auth);
  } catch (e) {
    if (e instanceof UserFacingError || e instanceof ForbiddenError) return { error: e.message };
    if (e instanceof ZodError) return { fields: fieldErrors(e), error: Object.values(fieldErrors(e))[0] };
    throw e;
  }
  revalidatePath("/settings/company");
  revalidatePath("/shop-floor");
  return { ok };
}

// "on" = the operator must say what happened (a ticked box when adding, "Yes" in the grid).
const input = (fd: FormData) => ({ name: String(fd.get("name") ?? ""), needsNote: fd.getAll("needsNote").includes("on") });

export async function addScrapReasonAction(_p: FormState, fd: FormData) {
  return change((a) => createScrapReason(a, input(fd)), "Scrap reason added.");
}
export async function updateScrapReasonAction(id: string, _p: FormState, fd: FormData) {
  return change((a) => updateScrapReason(a, id, input(fd)), "Saved.");
}
export async function setScrapReasonActiveAction(id: string, active: boolean, _p: FormState, _fd: FormData) {
  return change((a) => setScrapReasonActive(a, id, active), active ? "In use again." : "No longer offered.");
}
