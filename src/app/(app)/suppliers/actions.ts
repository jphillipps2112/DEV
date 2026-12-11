"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { requireAuth } from "@/server/auth/current";
import { ForbiddenError } from "@/server/auth/permissions";
import { createSupplier, setSupplierActive, updateSupplier } from "@/server/services/suppliers";
import { UserFacingError } from "@/server/services/errors";
import { fieldErrors } from "@/server/services/validation";
import type { FormState } from "@/components/form";

function known(e: unknown): FormState | null {
  if (e instanceof UserFacingError || e instanceof ForbiddenError) return { error: e.message };
  if (e instanceof ZodError) return { fields: fieldErrors(e), error: "Please check the highlighted fields." };
  return null;
}

/** `then` = "po": go on to start a purchase order for the new supplier. */
export async function createSupplierAction(then: "po" | undefined, _p: FormState, fd: FormData): Promise<FormState> {
  const auth = await requireAuth();
  let id: string;
  try {
    id = (await createSupplier(auth, Object.fromEntries(fd) as never)).id;
  } catch (e) {
    const k = known(e);
    if (k) return k;
    throw e;
  }
  revalidatePath("/suppliers");
  if (then === "po") redirect(`/purchasing/new?supplier=${id}`);
  redirect(`/suppliers/${id}`);
}

export async function updateSupplierAction(id: string, _p: FormState, fd: FormData): Promise<FormState> {
  const auth = await requireAuth();
  try {
    await updateSupplier(auth, id, Object.fromEntries(fd) as never);
  } catch (e) {
    const k = known(e);
    if (k) return k;
    throw e;
  }
  revalidatePath("/suppliers");
  revalidatePath(`/suppliers/${id}`);
  return { ok: "Saved." };
}

export async function setSupplierActiveAction(id: string, active: boolean) {
  const auth = await requireAuth();
  await setSupplierActive(auth, id, active);
  revalidatePath("/suppliers");
  revalidatePath(`/suppliers/${id}`);
}
