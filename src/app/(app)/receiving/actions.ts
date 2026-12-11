"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { requireAuth } from "@/server/auth/current";
import { ForbiddenError } from "@/server/auth/permissions";
import { receiveDelivery } from "@/server/services/purchasing";
import { UserFacingError } from "@/server/services/errors";
import { fieldErrors } from "@/server/services/validation";
import type { FormState } from "@/components/form";

/** "Save receiver": every line with a quantity is received on one new receiver. */
export async function createReceiverAction(poId: string, lineIds: string[], _p: FormState, fd: FormData): Promise<FormState> {
  const auth = await requireAuth();
  const get = (k: string) => String(fd.get(k) ?? "");
  let id: string;
  try {
    const r = await receiveDelivery(auth, poId, {
      receivedAt: get("receivedAt"),
      packingSlip: get("packingSlip"),
      notes: get("notes"),
      lines: lineIds.map((lineId) => ({
        lineId,
        quantity: get(`${lineId}.quantity`),
        unitPrice: get(`${lineId}.unitPrice`),
        lotNumber: get(`${lineId}.lotNumber`),
        location: get(`${lineId}.location`),
        certNote: get(`${lineId}.certNote`),
      })),
    });
    id = r.id;
  } catch (e) {
    if (e instanceof UserFacingError || e instanceof ForbiddenError) return { error: e.message };
    if (e instanceof ZodError) return { fields: fieldErrors(e), error: "Please check the highlighted lines." };
    throw e;
  }
  revalidatePath("/receiving");
  revalidatePath(`/purchasing/${poId}`);
  revalidatePath("/purchasing");
  revalidatePath("/inventory");
  revalidatePath("/purchasing/requirements");
  revalidatePath("/jobs/[id]", "page");
  revalidatePath("/suppliers/[id]/receive", "page");
  redirect(`/receiving/${id}`);
}
