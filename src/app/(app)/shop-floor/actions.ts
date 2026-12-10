"use server";

import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requireAuth } from "@/server/auth/current";
import { ForbiddenError } from "@/server/auth/permissions";
import * as floor from "@/server/services/shop-floor";
import { UserFacingError } from "@/server/services/errors";
import type { FormState } from "@/components/form";

type Auth = Awaited<ReturnType<typeof requireAuth>>;

async function run(jobId: string, fn: (a: Auth) => Promise<unknown>, ok?: string): Promise<FormState> {
  const auth = await requireAuth();
  try {
    await fn(auth);
  } catch (e) {
    if (e instanceof UserFacingError || e instanceof ForbiddenError) return { error: e.message };
    if (e instanceof ZodError) return { error: e.issues[0]?.message ?? "Check the quantity." };
    throw e;
  }
  revalidatePath("/shop-floor");
  revalidatePath("/jobs");
  revalidatePath(`/jobs/${jobId}`);
  return { ok };
}

const qty = (fd: FormData) => String(fd.get("quantity") ?? "");

export async function startStepAction(jobId: string, opId: string, _p: FormState, _fd: FormData) {
  return run(jobId, (a) => floor.startStep(a, opId));
}
export async function recordQuantityAction(jobId: string, opId: string, _p: FormState, fd: FormData) {
  return run(jobId, (a) => floor.recordQuantity(a, opId, qty(fd)), "Count saved.");
}
export async function completeStepAction(jobId: string, opId: string, _p: FormState, fd: FormData) {
  return run(jobId, (a) => floor.completeStep(a, opId, qty(fd)));
}
export async function reopenStepAction(jobId: string, opId: string, _p: FormState, _fd: FormData) {
  return run(jobId, (a) => floor.reopenStep(a, opId));
}
