"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { requireAuth } from "@/server/auth/current";
import { ForbiddenError } from "@/server/auth/permissions";
import * as rfq from "@/server/services/rfqs";
import { UserFacingError } from "@/server/services/errors";
import { fieldErrors } from "@/server/services/validation";
import type { FormState } from "@/components/form";

type Auth = Awaited<ReturnType<typeof requireAuth>>;

function known(e: unknown): FormState | null {
  if (e instanceof UserFacingError || e instanceof ForbiddenError) return { error: e.message };
  if (e instanceof ZodError) return { fields: fieldErrors(e), error: "Please check the highlighted fields." };
  return null;
}

async function change(id: string, fn: (a: Auth) => Promise<unknown>, ok?: string): Promise<FormState> {
  const auth = await requireAuth();
  try {
    await fn(auth);
  } catch (e) {
    const k = known(e);
    if (k) return k;
    throw e;
  }
  revalidatePath(`/rfqs/${id}`);
  revalidatePath("/rfqs");
  revalidatePath("/purchasing/requirements");
  return { ok };
}

const form = <T,>(fd: FormData) => Object.fromEntries(fd) as T;

export async function createRfqAction(_p: FormState, fd: FormData): Promise<FormState> {
  const auth = await requireAuth();
  let id: string;
  try {
    id = (await rfq.createRfq(auth, form(fd))).id;
  } catch (e) {
    const k = known(e);
    if (k) return k;
    throw e;
  }
  revalidatePath("/rfqs");
  redirect(`/rfqs/${id}`);
}

export async function updateRfqAction(id: string, _p: FormState, fd: FormData) {
  return change(id, (a) => rfq.updateRfq(a, id, form(fd)), "Saved.");
}
export async function setRfqStatusAction(id: string, to: "SENT" | "DRAFT" | "CANCELLED" | "CLOSED", _p: FormState, _fd: FormData) {
  return change(id, (a) => rfq.setRfqStatus(a, id, to));
}
export async function addRfqSupplierAction(id: string, _p: FormState, fd: FormData) {
  return change(id, (a) => rfq.addRfqSupplier(a, id, String(fd.get("supplierId") ?? "")), "Added.");
}
export async function removeRfqSupplierAction(id: string, rfqSupplierId: string, _p: FormState, _fd: FormData) {
  return change(id, (a) => rfq.removeRfqSupplier(a, id, rfqSupplierId));
}
export async function addRfqRequirementsAction(id: string, ids: string[]): Promise<FormState> {
  return change(id, (a) => rfq.addRfqRequirements(a, id, ids), "Added.");
}
export async function addRfqPartAction(id: string, partId: string, extra: { quantity: string }): Promise<FormState> {
  return change(id, (a) => rfq.addRfqPartLine(a, id, { partId, quantity: extra.quantity }), "Added.");
}
export async function addRfqQuickLineAction(id: string, _p: FormState, fd: FormData) {
  return change(id, (a) => rfq.addRfqQuickLine(a, id, form(fd)), "Added.");
}
export async function updateRfqLineAction(id: string, lineId: string, _p: FormState, fd: FormData) {
  return change(id, (a) => rfq.updateRfqLine(a, lineId, form(fd)), "Saved.");
}
export async function removeRfqLineAction(id: string, lineId: string, _p: FormState, _fd: FormData) {
  return change(id, (a) => rfq.removeRfqLine(a, lineId));
}
/** One supplier's reply: fields named `<lineId>.unitPrice`, `.leadDays`, `.note`. */
export async function saveSupplierPricesAction(id: string, rfqSupplierId: string, lineIds: string[], _p: FormState, fd: FormData) {
  const get = (k: string) => String(fd.get(k) ?? "");
  return change(
    id,
    (a) =>
      rfq.saveSupplierPrices(
        a, id, rfqSupplierId,
        lineIds.map((lineId) => ({ lineId, unitPrice: get(`${lineId}.unitPrice`), leadDays: get(`${lineId}.leadDays`), note: get(`${lineId}.note`) })),
      ),
    "Prices saved.",
  );
}
export async function awardRfqLineAction(id: string, lineId: string, _p: FormState, fd: FormData) {
  return change(id, (a) => rfq.awardRfqLine(a, lineId, String(fd.get("supplier") ?? "")), "Saved.");
}
export async function createPosFromRfqAction(id: string, _p: FormState, _fd: FormData): Promise<FormState> {
  const auth = await requireAuth();
  let made;
  try {
    made = await rfq.createPosFromRfq(auth, id);
  } catch (e) {
    const k = known(e);
    if (k) return k;
    throw e;
  }
  revalidatePath(`/rfqs/${id}`);
  revalidatePath("/rfqs");
  revalidatePath("/purchasing");
  revalidatePath("/purchasing/requirements");
  revalidatePath("/jobs/[id]", "page");
  return { ok: `Made ${made.map((p) => `${p.label} (${p.supplier})`).join(", ")}.` };
}

// ---------- asked while estimating ----------

/** What a quote row would be asked for (for the "Ask for prices" window). */
export async function quoteRowSuggestionAction(kind: rfq.QuoteRowKind, rowId: string) {
  const auth = await requireAuth();
  try {
    const r = await rfq.quoteRowForRfq(auth, kind, rowId);
    return { description: r.description, quantity: r.quantity.toString(), unit: r.unit, note: r.note };
  } catch (e) {
    const k = known(e);
    if (k) return { error: k.error ?? "Something went wrong." };
    throw e;
  }
}

export type AskResult = (NonNullable<FormState> & { rfq?: { id: string; label: string } }) | undefined;

export async function askFromQuoteAction(quoteId: string, kind: rfq.QuoteRowKind, rowId: string, _p: AskResult, fd: FormData): Promise<AskResult> {
  const auth = await requireAuth();
  let made: { id: string; label: string };
  try {
    made = await rfq.askSuppliersFromQuote(auth, kind, rowId, {
      rfqId: String(fd.get("rfqId") ?? ""),
      supplierIds: fd.getAll("supplierId").map(String),
      quantity: String(fd.get("quantity") ?? ""),
      respondBy: String(fd.get("respondBy") ?? ""),
      note: String(fd.get("note") ?? ""),
    });
  } catch (e) {
    const k = known(e);
    if (k) return k;
    throw e;
  }
  revalidatePath(`/quotes/${quoteId}`);
  revalidatePath(`/rfqs/${made.id}`);
  revalidatePath("/rfqs");
  return { ok: `Added to ${made.label}.`, rfq: made };
}

/** Brings an RFQ line's chosen price onto its quote (from the quote or the RFQ page). */
export async function usePriceOnQuoteAction(rfqId: string, quoteId: string, rfqLineId: string, _p: FormState, _fd: FormData): Promise<FormState> {
  const auth = await requireAuth();
  let r;
  try {
    r = await rfq.usePriceOnQuote(auth, rfqLineId);
  } catch (e) {
    const k = known(e);
    if (k) return k;
    throw e;
  }
  revalidatePath(`/quotes/${quoteId}`);
  revalidatePath(`/rfqs/${rfqId}`);
  return { ok: `Put $${r.price}/${r.unit} (${r.supplier}) on the quote.` };
}
