"use server";

import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requireAuth } from "@/server/auth/current";
import { ForbiddenError } from "@/server/auth/permissions";
import { createProductClass, setProductClassActive, updateProductClass } from "@/server/services/product-classes";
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
  revalidatePath("/settings/product-classes");
  revalidatePath("/parts");
  return { ok };
}

const input = (fd: FormData) => ({ name: String(fd.get("name") ?? ""), description: String(fd.get("description") ?? "") });

export async function addProductClassAction(_p: FormState, fd: FormData) {
  return change((a) => createProductClass(a, input(fd)), "Product class added.");
}

export async function updateProductClassAction(id: string, _p: FormState, fd: FormData) {
  return change((a) => updateProductClass(a, id, input(fd)), "Saved.");
}

export async function setProductClassActiveAction(id: string, active: boolean, _p: FormState, _fd: FormData) {
  return change((a) => setProductClassActive(a, id, active), active ? "In use again." : "No longer offered.");
}
