"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { requireAuth } from "@/server/auth/current";
import { ForbiddenError } from "@/server/auth/permissions";
import {
  addSupplierContact, createSupplier, deleteSupplierContact, setPrimarySupplierContact, setSupplierActive, updateSupplier,
  updateSupplierContact,
} from "@/server/services/suppliers";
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

// ---- Contacts ----

async function contactChange(supplierId: string, fn: (a: Awaited<ReturnType<typeof requireAuth>>) => Promise<unknown>, ok = ""): Promise<FormState> {
  const auth = await requireAuth();
  try {
    await fn(auth);
  } catch (e) {
    const k = known(e);
    if (k) return k;
    throw e;
  }
  revalidatePath(`/suppliers/${supplierId}`);
  revalidatePath("/suppliers");
  return { ok };
}

export async function addSupplierContactAction(supplierId: string, _p: FormState, fd: FormData) {
  return contactChange(supplierId, (a) => addSupplierContact(a, supplierId, Object.fromEntries(fd) as never), "Contact added.");
}

export async function updateSupplierContactAction(supplierId: string, contactId: string, _p: FormState, fd: FormData) {
  return contactChange(supplierId, (a) => updateSupplierContact(a, contactId, Object.fromEntries(fd) as never), "Contact saved.");
}

export async function setPrimarySupplierContactAction(supplierId: string, contactId: string, _p: FormState, _fd: FormData) {
  return contactChange(supplierId, (a) => setPrimarySupplierContact(a, contactId));
}

export async function deleteSupplierContactAction(supplierId: string, contactId: string, _p: FormState, _fd: FormData) {
  return contactChange(supplierId, (a) => deleteSupplierContact(a, contactId));
}
