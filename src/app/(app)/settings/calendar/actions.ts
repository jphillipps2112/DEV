"use server";

import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requireAuth } from "@/server/auth/current";
import { ForbiddenError } from "@/server/auth/permissions";
import * as cal from "@/server/services/calendar";
import { UserFacingError } from "@/server/services/errors";
import { fieldErrors } from "@/server/services/validation";
import type { FormState } from "@/components/form";

type Auth = Awaited<ReturnType<typeof requireAuth>>;

async function run(paths: string[], fn: (a: Auth) => Promise<unknown>, ok?: (r: unknown) => string): Promise<FormState> {
  const auth = await requireAuth();
  let result: unknown;
  try {
    result = await fn(auth);
  } catch (e) {
    if (e instanceof UserFacingError || e instanceof ForbiddenError) return { error: e.message };
    if (e instanceof ZodError) return { fields: fieldErrors(e), error: "Please check the highlighted fields." };
    throw e;
  }
  // "/work-centers/[id]" means every work center page (the shop calendar shows on each of them).
  for (const p of paths) {
    if (p.includes("[")) revalidatePath(p, "page");
    else revalidatePath(p);
  }
  return { ok: ok ? ok(result) : "Saved." };
}

const form = (fd: FormData) => Object.fromEntries(fd) as Record<string, string>;
const daysSaved = (n: unknown) => (n === 1 ? "1 date saved." : `${n} dates saved.`);
const wcPaths = (id: string) => [`/work-centers/${id}`, "/work-centers"];

export async function setShopWeekAction(_p: FormState, fd: FormData) {
  return run(["/settings/calendar", "/work-centers/[id]"], (a) => cal.setShopWeek(a, form(fd) as never), () => "Weekly hours saved.");
}
export async function setShopDaysAction(_p: FormState, fd: FormData) {
  return run(["/settings/calendar", "/work-centers/[id]"], (a) => cal.setShopDays(a, form(fd) as never), daysSaved);
}
export async function removeShopDayAction(id: string, _p: FormState, _fd: FormData) {
  return run(["/settings/calendar", "/work-centers/[id]"], (a) => cal.removeShopDay(a, id));
}
export async function setWorkCenterWeekAction(workCenterId: string, _p: FormState, fd: FormData) {
  return run(wcPaths(workCenterId), (a) => cal.setWorkCenterWeek(a, workCenterId, form(fd) as never), () => "This machine's weekly hours saved.");
}
export async function useShopWeekAction(workCenterId: string, _p: FormState, _fd: FormData) {
  return run(wcPaths(workCenterId), (a) => cal.setWorkCenterWeek(a, workCenterId, null), () => "Back on the shop calendar's weekly hours.");
}
export async function setWorkCenterDaysAction(workCenterId: string, _p: FormState, fd: FormData) {
  return run(wcPaths(workCenterId), (a) => cal.setWorkCenterDays(a, workCenterId, form(fd) as never), daysSaved);
}
export async function removeWorkCenterDayAction(workCenterId: string, id: string, _p: FormState, _fd: FormData) {
  return run(wcPaths(workCenterId), (a) => cal.removeWorkCenterDay(a, id));
}
