"use server";

import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requireAuth } from "@/server/auth/current";
import { ForbiddenError } from "@/server/auth/permissions";
import * as floor from "@/server/services/shop-floor";
import * as time from "@/server/services/time-tracking";
import { UserFacingError } from "@/server/services/errors";
import type { FormState } from "@/components/form";
import { zonedInputToDate } from "@/lib/dates";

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
  return run(jobId, (a) => floor.recordQuantity(a, opId, qty(fd), fd.get("confirmOver") === "on"), "Count saved.");
}
export async function reopenStepAction(jobId: string, opId: string, _p: FormState, _fd: FormData) {
  return run(jobId, (a) => floor.reopenStep(a, opId));
}

// ---------- time on steps (labor step 2) ----------

const text = (fd: FormData, k: string) => String(fd.get(k) ?? "");
const on = (fd: FormData, k: string) => fd.get(k) === "on";

export async function clockOnAction(jobId: string, opId: string, _p: FormState, fd: FormData) {
  return run(jobId, (a) => time.clockOn(a, opId, { badge: text(fd, "badge"), pin: text(fd, "pin"), kind: text(fd, "kind") as "SETUP", override: on(fd, "override") }), "Clocked on.");
}
export async function clockOffAction(jobId: string, entryId: string, _p: FormState, fd: FormData) {
  return run(jobId, (a) =>
    time.clockOff(a, entryId, {
      pin: text(fd, "pin"),
      good: text(fd, "good"),
      scrap: text(fd, "scrap"),
      scrapReason: text(fd, "scrapReason"),
      scrapNote: text(fd, "scrapNote"),
      setupPercent: text(fd, "setupPercent"),
      setupComplete: on(fd, "setupComplete"),
      finishStep: on(fd, "finishStep"),
      confirmOver: on(fd, "confirmOver"),
    }),
  );
}
export async function finishStepAction(jobId: string, opId: string, _p: FormState, _fd: FormData) {
  return run(jobId, (a) => time.finishStep(a, opId));
}
export async function completeOutsideStepAction(jobId: string, opId: string, _p: FormState, fd: FormData) {
  return run(jobId, (a) => floor.completeStep(a, opId, qty(fd), on(fd, "confirmOver")));
}
export async function correctEntryAction(jobId: string, entryId: string, _p: FormState, fd: FormData) {
  return run(jobId, (a) =>
    time.correctEntry(a, entryId, {
      kind: text(fd, "kind") as "SETUP",
      startedAt: zonedInputToDate(text(fd, "startedAt"), a.timeZone) ?? "",
      endedAt: zonedInputToDate(text(fd, "endedAt"), a.timeZone) ?? "",
      good: text(fd, "good"),
      scrap: text(fd, "scrap"),
      scrapReason: text(fd, "scrapReason"),
      scrapNote: text(fd, "scrapNote"),
      rateClassId: text(fd, "rateClassId"),
    }), "Entry corrected.");
}
export async function deleteEntryAction(jobId: string, entryId: string, _p: FormState, _fd: FormData) {
  return run(jobId, (a) => time.deleteEntry(a, entryId));
}
