"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAuth } from "@/server/auth/current";
import { ForbiddenError } from "@/server/auth/permissions";
import {
  addContact, contactSchema, createCustomer, customerSchema, deleteContact,
  setCustomerActive, setPrimaryContact, updateContact, updateCustomer,
} from "@/server/services/customers";
import { addLocation, removeLocation, setDefaultLocation, updateLocation } from "@/server/services/customer-locations";
import { UserFacingError } from "@/server/services/errors";
import { ZodError } from "zod";
import { fieldErrors } from "@/server/services/validation";
import type { FormState } from "@/components/form";

function known(e: unknown): FormState | null {
  if (e instanceof UserFacingError || e instanceof ForbiddenError) return { error: e.message };
  return null;
}

/** `then`: go on to start a quote or job for the new customer (the "start on a transaction" path). */
export async function createCustomerAction(then: "quote" | "job" | "so" | undefined, _p: FormState, fd: FormData): Promise<FormState> {
  const auth = await requireAuth();
  const input = Object.fromEntries(fd);
  const parsed = customerSchema.safeParse(input);
  if (!parsed.success) return { fields: fieldErrors(parsed.error) };
  let id: string;
  try {
    id = (await createCustomer(auth, input as never)).id;
  } catch (e) {
    const k = known(e);
    if (k) return k;
    throw e;
  }
  revalidatePath("/customers");
  if (then === "quote") redirect(`/quotes/new?customer=${id}`);
  if (then === "job") redirect(`/jobs/new?customer=${id}`);
  if (then === "so") redirect(`/sales-orders/new?customer=${id}`);
  redirect(`/customers/${id}`);
}

export async function updateCustomerAction(id: string, _p: FormState, fd: FormData): Promise<FormState> {
  const auth = await requireAuth();
  const input = Object.fromEntries(fd);
  const parsed = customerSchema.safeParse(input);
  if (!parsed.success) return { fields: fieldErrors(parsed.error) };
  try {
    await updateCustomer(auth, id, input as never);
  } catch (e) {
    const k = known(e);
    if (k) return k;
    throw e;
  }
  revalidatePath("/customers");
  revalidatePath(`/customers/${id}`);
  return { ok: "Saved." };
}

export async function setCustomerActiveAction(id: string, active: boolean) {
  const auth = await requireAuth();
  await setCustomerActive(auth, id, active);
  revalidatePath("/customers");
  revalidatePath(`/customers/${id}`);
}

export async function addContactAction(customerId: string, _p: FormState, fd: FormData): Promise<FormState> {
  const auth = await requireAuth();
  const input = Object.fromEntries(fd);
  const parsed = contactSchema.safeParse(input);
  if (!parsed.success) return { fields: fieldErrors(parsed.error) };
  try {
    await addContact(auth, customerId, input as never);
  } catch (e) {
    const k = known(e);
    if (k) return k;
    throw e;
  }
  revalidatePath(`/customers/${customerId}`);
  return { ok: "Contact added." };
}

export async function updateContactAction(
  customerId: string, contactId: string, _p: FormState, fd: FormData,
): Promise<FormState> {
  const auth = await requireAuth();
  const input = Object.fromEntries(fd);
  const parsed = contactSchema.safeParse(input);
  if (!parsed.success) return { fields: fieldErrors(parsed.error) };
  try {
    await updateContact(auth, contactId, input as never);
  } catch (e) {
    const k = known(e);
    if (k) return k;
    throw e;
  }
  revalidatePath(`/customers/${customerId}`);
  return { ok: "Contact saved." };
}

export async function deleteContactAction(customerId: string, contactId: string, _p: FormState, _fd: FormData) {
  return locationChange(customerId, (a) => deleteContact(a, contactId));
}

export async function setPrimaryContactAction(customerId: string, contactId: string, _p: FormState, _fd: FormData) {
  return locationChange(customerId, (a) => setPrimaryContact(a, contactId));
}

// ---- Locations (ship-to addresses) ----

async function locationChange(customerId: string, fn: (a: Awaited<ReturnType<typeof requireAuth>>) => Promise<unknown>, ok = ""): Promise<FormState> {
  const auth = await requireAuth();
  try {
    await fn(auth);
  } catch (e) {
    if (e instanceof ZodError) return { fields: fieldErrors(e) };
    const k = known(e);
    if (k) return k;
    throw e;
  }
  revalidatePath(`/customers/${customerId}`);
  return { ok };
}

export async function addLocationAction(customerId: string, _p: FormState, fd: FormData) {
  return locationChange(customerId, (a) => addLocation(a, customerId, Object.fromEntries(fd) as never), "Location added.");
}

export async function updateLocationAction(customerId: string, id: string, _p: FormState, fd: FormData) {
  return locationChange(customerId, (a) => updateLocation(a, id, Object.fromEntries(fd) as never));
}

export async function setDefaultLocationAction(customerId: string, id: string, _p: FormState, _fd: FormData) {
  return locationChange(customerId, (a) => setDefaultLocation(a, id));
}

export async function removeLocationAction(customerId: string, id: string, _p: FormState, _fd: FormData) {
  return locationChange(customerId, (a) => removeLocation(a, id));
}
