"use server";

import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requireAuth } from "@/server/auth/current";
import { ForbiddenError } from "@/server/auth/permissions";
import * as company from "@/server/services/company";
import { UserFacingError } from "@/server/services/errors";
import { fieldErrors } from "@/server/services/validation";
import type { FormState } from "@/components/form";

function known(e: unknown): FormState | null {
  if (e instanceof UserFacingError || e instanceof ForbiddenError) return { error: e.message };
  if (e instanceof ZodError) return { fields: fieldErrors(e), error: "Please check the highlighted fields." };
  return null;
}

export async function saveCompanySettingsAction(_p: FormState, fd: FormData): Promise<FormState> {
  const auth = await requireAuth();
  try {
    await company.updateCompanySettings(auth, Object.fromEntries(fd) as never);
  } catch (e) {
    const k = known(e);
    if (k) return k;
    throw e;
  }
  revalidatePath("/", "layout"); // company name shows in the menu bar on every page
  return { ok: "Saved." };
}

export async function uploadLogoAction(_p: FormState, fd: FormData): Promise<FormState> {
  const auth = await requireAuth();
  const file = fd.get("logo");
  try {
    if (!(file instanceof File) || file.size === 0) throw new UserFacingError("Choose a picture file to upload.");
    if (file.size > company.MAX_LOGO_BYTES) throw new UserFacingError("That picture is too large. Use one under 512 KB.");
    await company.setCompanyLogo(auth, new Uint8Array(await file.arrayBuffer()));
  } catch (e) {
    const k = known(e);
    if (k) return k;
    throw e;
  }
  revalidatePath("/settings/company");
  return { ok: "Logo saved." };
}

export async function removeLogoAction(_p: FormState, _fd: FormData): Promise<FormState> {
  const auth = await requireAuth();
  try {
    await company.removeCompanyLogo(auth);
  } catch (e) {
    const k = known(e);
    if (k) return k;
    throw e;
  }
  revalidatePath("/settings/company");
  return { ok: "Logo removed." };
}
