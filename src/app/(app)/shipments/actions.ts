"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { requireAuth } from "@/server/auth/current";
import { ForbiddenError } from "@/server/auth/permissions";
import * as shipping from "@/server/services/shipping";
import { UserFacingError } from "@/server/services/errors";
import type { FormState } from "@/components/form";

const ADDRESS_FIELDS = [
  "shipDate", "shipToName", "shipToLine1", "shipToLine2", "shipToCity", "shipToState", "shipToPostal", "shipToCountry",
  "carrier", "trackingNumber", "notes",
] as const;

export async function createShipmentAction(customerId: string, jobIds: string[], _p: FormState, fd: FormData): Promise<FormState> {
  const auth = await requireAuth();
  const text = (k: string) => String(fd.get(k) ?? "");
  // A job is on the shipment when a quantity was entered for it.
  const lines = jobIds
    .filter((id) => text(`quantity_${id}`).trim() !== "")
    .map((id) => ({ jobId: id, quantity: text(`quantity_${id}`), finalShipment: fd.get(`final_${id}`) === "on" }));
  let id: string;
  try {
    const input = Object.fromEntries(ADDRESS_FIELDS.map((k) => [k, text(k)]));
    id = (await shipping.createShipment(auth, { ...input, customerId, lines } as never)).id;
  } catch (e) {
    if (e instanceof ZodError) {
      const fields: Record<string, string> = {};
      for (const issue of e.issues) {
        const [first, idx, field] = issue.path;
        if (first === "lines" && typeof idx === "number" && field) fields[`${String(field)}_${lines[idx].jobId}`] ??= issue.message;
        else fields[String(first ?? "form")] ??= issue.message;
      }
      return { fields, error: fields.lines ?? "Please check the highlighted fields." };
    }
    if (e instanceof UserFacingError || e instanceof ForbiddenError) return { error: e.message };
    throw e;
  }
  revalidatePath("/shipments");
  revalidatePath("/jobs");
  redirect(`/shipments/${id}`);
}

export async function voidShipmentAction(id: string, _p: FormState, _fd: FormData): Promise<FormState> {
  const auth = await requireAuth();
  try {
    await shipping.voidShipment(auth, id);
  } catch (e) {
    if (e instanceof UserFacingError || e instanceof ForbiddenError) return { error: e.message };
    throw e;
  }
  revalidatePath(`/shipments/${id}`);
  revalidatePath("/shipments");
  revalidatePath("/jobs");
  return {};
}

export async function updateShipmentDetailsAction(id: string, _p: FormState, fd: FormData): Promise<FormState> {
  const auth = await requireAuth();
  try {
    await shipping.updateShipmentDetails(auth, id, Object.fromEntries(fd) as never);
  } catch (e) {
    if (e instanceof UserFacingError || e instanceof ForbiddenError) return { error: e.message };
    if (e instanceof ZodError) return { error: e.issues[0]?.message ?? "Please check the fields." };
    throw e;
  }
  revalidatePath(`/shipments/${id}`);
  revalidatePath("/shipments");
  return { ok: "Saved." };
}
