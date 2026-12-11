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

async function save(fn: (auth: Awaited<ReturnType<typeof requireAuth>>) => Promise<unknown>): Promise<FormState> {
  const auth = await requireAuth();
  try {
    await fn(auth);
  } catch (e) {
    const k = known(e);
    if (k) return k;
    throw e;
  }
  revalidatePath("/", "layout"); // company name shows in the menu bar on every page
  return { ok: "Saved." };
}

export async function saveCompanyDetailsAction(_p: FormState, fd: FormData): Promise<FormState> {
  return save((a) => company.updateCompanyDetails(a, Object.fromEntries(fd) as never));
}

export async function saveShopPreferencesAction(_p: FormState, fd: FormData): Promise<FormState> {
  return save((a) => company.updateShopPreferences(a, Object.fromEntries(fd) as never));
}

export async function savePricingDefaultsAction(_p: FormState, fd: FormData): Promise<FormState> {
  return save((a) => company.updatePricingDefaults(a, Object.fromEntries(fd) as never));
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
