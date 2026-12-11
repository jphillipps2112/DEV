"use server";

import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requireAuth } from "@/server/auth/current";
import { ForbiddenError } from "@/server/auth/permissions";
import * as bom from "@/server/services/bom";
import { UserFacingError } from "@/server/services/errors";
import { fieldErrors } from "@/server/services/validation";
import type { FormState } from "@/components/form";

type Auth = Awaited<ReturnType<typeof requireAuth>>;

async function change(partId: string, fn: (a: Auth) => Promise<unknown>, ok?: string): Promise<FormState> {
  const auth = await requireAuth();
  try {
    await fn(auth);
  } catch (e) {
    if (e instanceof UserFacingError || e instanceof ForbiddenError) return { error: e.message };
    if (e instanceof ZodError) return { fields: fieldErrors(e), error: "Please check the highlighted fields." };
    throw e;
  }
  // Other parts' pages show this part in their structure, so refresh every part page.
  revalidatePath("/parts/[id]", "page");
  revalidatePath(`/parts/${partId}`);
  return { ok };
}

const form = <T,>(fd: FormData) => Object.fromEntries(fd) as T;

export async function addPartOperationAction(partId: string, _p: FormState, fd: FormData) {
  return change(partId, (a) => bom.addPartOperation(a, partId, form(fd)), "Step added.");
}
export async function updatePartOperationAction(partId: string, opId: string, _p: FormState, fd: FormData) {
  return change(partId, (a) => bom.updatePartOperation(a, opId, form(fd)), "Saved.");
}
export async function removePartOperationAction(partId: string, opId: string, _p: FormState, _fd: FormData) {
  return change(partId, (a) => bom.removePartOperation(a, opId));
}
export async function movePartOperationAction(partId: string, opId: string, dir: "up" | "down", _p: FormState, _fd: FormData) {
  return change(partId, (a) => bom.movePartOperation(a, opId, dir));
}
/** PART SEARCH on a part's bill of materials: adds the component with the quantity per typed in the search window. */
export async function addBomPartAction(partId: string, componentPartId: string, extra: { quantity: string }): Promise<FormState> {
  return change(partId, (a) => bom.addBomLine(a, partId, { componentPartId, quantityPer: extra.quantity }), "Component added.");
}
export async function updateBomLineAction(partId: string, lineId: string, _p: FormState, fd: FormData) {
  return change(partId, (a) => bom.updateBomLine(a, lineId, form(fd)), "Saved.");
}
export async function removeBomLineAction(partId: string, lineId: string, _p: FormState, _fd: FormData) {
  return change(partId, (a) => bom.removeBomLine(a, lineId));
}
export async function switchBomLineAction(partId: string, lineId: string, _p: FormState, _fd: FormData) {
  return change(partId, (a) => bom.switchBomLineToActive(a, lineId), "Switched to the active revision.");
}
