"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { requireAuth } from "@/server/auth/current";
import { ForbiddenError } from "@/server/auth/permissions";
import * as po from "@/server/services/purchasing";
import { createPoFromRequirements } from "@/server/services/requirements";
import { UserFacingError } from "@/server/services/errors";
import { fieldErrors } from "@/server/services/validation";
import type { FormState } from "@/components/form";

type Auth = Awaited<ReturnType<typeof requireAuth>>;

function known(e: unknown): FormState | null {
  if (e instanceof UserFacingError || e instanceof ForbiddenError) return { error: e.message };
  if (e instanceof ZodError) return { fields: fieldErrors(e), error: "Please check the highlighted fields." };
  return null;
}

async function change(poId: string, fn: (a: Auth) => Promise<unknown>, ok?: string): Promise<FormState> {
  const auth = await requireAuth();
  try {
    await fn(auth);
  } catch (e) {
    const k = known(e);
    if (k) return k;
    throw e;
  }
  revalidatePath(`/purchasing/${poId}`);
  revalidatePath("/purchasing");
  revalidatePath("/inventory");
  revalidatePath("/purchasing/requirements");
  revalidatePath("/jobs/[id]", "page");
  revalidatePath("/suppliers/[id]/receive", "page");
  return { ok };
}

const form = <T,>(fd: FormData) => Object.fromEntries(fd) as T;

export async function createPurchaseOrderAction(_p: FormState, fd: FormData): Promise<FormState> {
  const auth = await requireAuth();
  let id: string;
  try {
    id = (await po.createPurchaseOrder(auth, form(fd))).id;
  } catch (e) {
    const k = known(e);
    if (k) return k;
    throw e;
  }
  revalidatePath("/purchasing");
  // From a part's "Create purchase order": the part is picked in the add-line row.
  const partId = String(fd.get("partId") ?? "");
  redirect(partId ? `/purchasing/${id}?part=${encodeURIComponent(partId)}` : `/purchasing/${id}`);
}

export async function updatePurchaseOrderAction(id: string, _p: FormState, fd: FormData) {
  return change(id, (a) => po.updatePurchaseOrder(a, id, form(fd)), "Saved.");
}

/** The last row of a draft PO: a one-off item typed in, optionally added to the part master. */
export async function addPoLineAction(id: string, _p: FormState, fd: FormData) {
  return change(id, (a) => po.addOneOffPoLine(a, id, form(fd)), "Added.");
}

/** PART SEARCH on a PO: adds the part with the quantity typed in the search window, at its cost. */
export async function addPoPartAction(id: string, partId: string, extra: { quantity: string; price: string }): Promise<FormState> {
  return change(id, (a) => po.addPoLine(a, id, { partId, quantity: extra.quantity, unitPrice: extra.price }), "Added.");
}

export async function updatePoLineAction(id: string, lineId: string, _p: FormState, fd: FormData) {
  return change(id, (a) => po.updatePoLine(a, lineId, form(fd)), "Saved.");
}

export async function removePoLineAction(id: string, lineId: string, _p: FormState, _fd: FormData) {
  return change(id, (a) => po.removePoLine(a, lineId));
}

export async function addAllocationAction(id: string, lineId: string, _p: FormState, fd: FormData) {
  return change(id, (a) => po.addAllocation(a, lineId, form(fd)), "Added.");
}

export async function removeAllocationAction(id: string, allocationId: string, _p: FormState, _fd: FormData) {
  return change(id, (a) => po.removeAllocation(a, allocationId));
}

export async function receivePoLineAction(id: string, lineId: string, _p: FormState, fd: FormData) {
  return change(id, (a) => po.receivePoLine(a, lineId, form(fd)), "Received.");
}

export async function setPoStatusAction(
  id: string,
  to: "ORDERED" | "DRAFT" | "CANCELLED" | "CLOSED",
  _p: FormState,
  _fd: FormData,
) {
  return change(id, (a) =>
    to === "ORDERED" ? po.markOrdered(a, id) : to === "DRAFT" ? po.reopenAsDraft(a, id) : to === "CANCELLED" ? po.cancelPurchaseOrder(a, id) : po.closeShort(a, id),
  );
}

/** SEARCH JOB REQUIREMENTS on a draft PO: the ticked requirements join this PO (one line per part). */
export async function addRequirementsToPoAction(id: string, supplierId: string, requirementIds: string[]): Promise<FormState> {
  return change(id, (a) => createPoFromRequirements(a, { supplierId, poId: id, requirementIds }), "Added.");
}
