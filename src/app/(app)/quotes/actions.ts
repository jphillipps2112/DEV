"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { QuoteStatus } from "@/generated/prisma/client";
import { requireAuth } from "@/server/auth/current";
import { ForbiddenError } from "@/server/auth/permissions";
import * as quotes from "@/server/services/quotes";
import * as quoteMaterials from "@/server/services/quote-materials";
import { saveQuoteLineAsPart } from "@/server/services/save-as-part";
import { searchParts, type PartSearchRow, type PartSearchScope } from "@/server/services/parts";
import { imagesFor } from "@/server/services/images";
import { UserFacingError } from "@/server/services/errors";
import { fieldErrors } from "@/server/services/validation";
import type { FormState } from "@/components/form";
import { ZodError } from "zod";

type Auth = Awaited<ReturnType<typeof requireAuth>>;

/** Runs a quote change, turns known errors into messages, and refreshes the quote. */
async function change(quoteId: string, fn: (auth: Auth) => Promise<unknown>, ok?: string): Promise<FormState> {
  const auth = await requireAuth();
  try {
    await fn(auth);
  } catch (e) {
    if (e instanceof UserFacingError || e instanceof ForbiddenError) return { error: e.message };
    if (e instanceof ZodError) return { fields: fieldErrors(e), error: "Please check the highlighted fields." };
    throw e;
  }
  revalidatePath(`/quotes/${quoteId}`);
  revalidatePath("/quotes");
  return { ok };
}

// Form fields arrive as strings; the service validates them, so the type here is just a hand-off.
const form = <T,>(fd: FormData) => Object.fromEntries(fd) as T;

export async function createQuoteAction(_p: FormState, fd: FormData): Promise<FormState> {
  const auth = await requireAuth();
  const customerId = String(fd.get("customerId") ?? "");
  if (!customerId) return { fields: { customerId: "Choose a customer." } };
  const partId = String(fd.get("partId") ?? "");
  let id: string;
  try {
    if (partId) await quotes.assertQuotablePart(auth, partId, customerId);
    id = (await quotes.createQuote(auth, customerId)).id;
  } catch (e) {
    if (e instanceof UserFacingError || e instanceof ForbiddenError) return { error: e.message };
    throw e;
  }
  // Started from a part's "Create quote": the part (checked above) is the first line.
  if (partId) await quotes.addLine(auth, id, partId, { copyStructure: true });
  revalidatePath("/quotes");
  redirect(`/quotes/${id}`);
}

export async function updateHeaderAction(quoteId: string, _p: FormState, fd: FormData) {
  return change(quoteId, (a) => quotes.updateQuoteHeader(a, quoteId, form(fd)), "Saved.");
}

export async function setContactAction(quoteId: string, _p: FormState, fd: FormData) {
  const contactId = String(fd.get("contactId") ?? "");
  return change(quoteId, (a) => quotes.setQuoteContact(a, quoteId, contactId || null), "Saved. Address filled in from the contact's location.");
}

export async function updateAddressAction(quoteId: string, _p: FormState, fd: FormData) {
  return change(quoteId, (a) => quotes.updateQuoteAddress(a, quoteId, form(fd)), "Saved.");
}

export async function setStatusAction(quoteId: string, to: QuoteStatus, _p: FormState, _fd: FormData) {
  return change(quoteId, (a) => quotes.setQuoteStatus(a, quoteId, to));
}

export async function updateFreeformLineAction(quoteId: string, lineId: string, _p: FormState, fd: FormData) {
  return change(quoteId, (a) => quotes.updateFreeformLine(a, lineId, form(fd)), "Saved.");
}

export async function saveLineAsPartAction(quoteId: string, lineId: string, _p: FormState, fd: FormData) {
  return change(quoteId, (a) => saveQuoteLineAsPart(a, lineId, form(fd)), "Saved as a part.");
}

/** From a part page: add the part (with its routing and materials) to the quote and go back to it. */
export async function addPartToQuoteAction(quoteId: string, partId: string, _p: FormState, _fd: FormData): Promise<FormState> {
  const result = await change(quoteId, (a) => quotes.addLine(a, quoteId, partId));
  if (result?.error || result?.fields) return result;
  redirect(`/quotes/${quoteId}`);
}

export async function updateLineCostsAction(quoteId: string, lineId: string, _p: FormState, fd: FormData) {
  return change(quoteId, (a) => quotes.updateLineCosts(a, lineId, form(fd)), "Saved.");
}

export async function updateLineRowAction(quoteId: string, lineId: string, _p: FormState, fd: FormData) {
  return change(quoteId, (a) => quotes.updateLineRow(a, lineId, form(fd)), "Saved.");
}

export async function updateOperationAction(quoteId: string, id: string, _p: FormState, fd: FormData) {
  return change(quoteId, (a) => quotes.updateOperation(a, id, form(fd)), "Saved.");
}

export async function updateOutsideAction(quoteId: string, id: string, _p: FormState, fd: FormData) {
  return change(quoteId, (a) => quotes.updateOutsideService(a, id, form(fd)), "Saved.");
}

export async function removeLineAction(quoteId: string, lineId: string, _p: FormState, _fd: FormData) {
  return change(quoteId, (a) => quotes.removeLine(a, lineId));
}

export async function addOperationAction(quoteId: string, lineId: string, _p: FormState, fd: FormData) {
  return change(quoteId, (a) => quotes.addOperation(a, lineId, form(fd)), "Step added.");
}

export async function removeOperationAction(quoteId: string, id: string, _p: FormState, _fd: FormData) {
  return change(quoteId, (a) => quotes.removeOperation(a, id));
}

/** The routing grid's add row: an in-house step or an outside service, by the "kind" chosen. */
export async function addQuoteStepAction(quoteId: string, lineId: string, _p: FormState, fd: FormData) {
  if (fd.get("kind") === "OUTSIDE") return change(quoteId, (a) => quotes.addOutsideService(a, lineId, form(fd)), "Service added.");
  return change(quoteId, (a) => quotes.addOperation(a, lineId, form(fd)), "Step added.");
}

export async function addOutsideAction(quoteId: string, lineId: string, _p: FormState, fd: FormData) {
  return change(quoteId, (a) => quotes.addOutsideService(a, lineId, form(fd)), "Service added.");
}

export async function removeOutsideAction(quoteId: string, id: string, _p: FormState, _fd: FormData) {
  return change(quoteId, (a) => quotes.removeOutsideService(a, id));
}

export async function addQuantityAction(quoteId: string, lineId: string, _p: FormState, fd: FormData) {
  return change(quoteId, (a) => quotes.addQuantity(a, lineId, form(fd)), "Quantity added.");
}

export async function setOverrideAction(quoteId: string, id: string, _p: FormState, fd: FormData) {
  return change(quoteId, (a) => quotes.setQuantityOverride(a, id, String(fd.get("unitPriceOverride") ?? "")), "Saved.");
}

export async function removeQuantityAction(quoteId: string, id: string, _p: FormState, _fd: FormData) {
  return change(quoteId, (a) => quotes.removeQuantity(a, id));
}

export async function setQuoteRateAction(quoteId: string, _p: FormState, fd: FormData) {
  const id = String(fd.get("billingRateId") ?? "");
  return change(quoteId, (a) => quotes.setQuoteBillingRate(a, quoteId, id || null), "Billing rate changed; steps re-priced.");
}

export async function setLineRateAction(quoteId: string, lineId: string, _p: FormState, fd: FormData) {
  const id = String(fd.get("billingRateId") ?? "");
  return change(quoteId, (a) => quotes.setLineBillingRate(a, lineId, id || null), "Billing rate changed; steps re-priced.");
}

export async function addQuoteChargeAction(quoteId: string, lineId: string, _p: FormState, fd: FormData) {
  return change(quoteId, (a) => quotes.addQuoteLineCharge(a, lineId, form(fd)), "Charge added.");
}

export async function updateQuoteChargeAction(quoteId: string, id: string, _p: FormState, fd: FormData) {
  return change(quoteId, (a) => quotes.updateQuoteLineCharge(a, id, form(fd)), "Saved.");
}

export async function removeQuoteChargeAction(quoteId: string, id: string, _p: FormState, _fd: FormData) {
  return change(quoteId, (a) => quotes.removeQuoteLineCharge(a, id));
}

// ---------- a line's materials list ----------

export async function addQuoteMaterialAction(quoteId: string, lineId: string, _p: FormState, fd: FormData) {
  return change(quoteId, (a) => quoteMaterials.addQuoteMaterial(a, lineId, form(fd)), "Material added.");
}

export async function updateQuoteMaterialAction(quoteId: string, id: string, _p: FormState, fd: FormData) {
  return change(quoteId, (a) => quoteMaterials.updateQuoteMaterial(a, id, form(fd)));
}

export async function dropQuoteMaterialAction(quoteId: string, id: string, _p: FormState, _fd: FormData) {
  return change(quoteId, (a) => quoteMaterials.removeQuoteMaterial(a, id));
}

export async function copyPartMaterialsAction(quoteId: string, lineId: string, _p: FormState, _fd: FormData) {
  return change(quoteId, (a) => quoteMaterials.copyPartMaterials(a, lineId));
}

// ---------- pricing worksheet ----------

/** Works out the worksheet with the typed settings (nothing is saved). */
export async function previewWorksheetAction(lineId: string, settings: Record<string, string>, extraQuantity: number | null) {
  const auth = await requireAuth();
  try {
    const input = quotes.worksheetInputFromForm((k) => settings[k]);
    return { result: await quotes.previewLineWorksheet(auth, lineId, input, extraQuantity ?? undefined) };
  } catch (e) {
    if (e instanceof UserFacingError || e instanceof ForbiddenError) return { error: e.message };
    if (e instanceof ZodError) return { error: Object.values(fieldErrors(e))[0] ?? "Please check the numbers." };
    throw e;
  }
}

export async function saveWorksheetAction(quoteId: string, lineId: string, _p: FormState, fd: FormData) {
  return change(
    quoteId,
    (a) =>
      quotes.saveLineWorksheet(a, lineId, quotes.worksheetInputFromForm((k) => fd.get(k)?.toString()), {
        clearTypedPrices: fd.get("clearTypedPrices") === "on",
      }),
    "Saved. The line's prices are updated.",
  );
}

export async function refreshCostRatesAction(quoteId: string, lineId: string) {
  return change(quoteId, (a) => quotes.refreshLineCostRates(a, lineId), "Cost rates updated from the work centers.");
}

// ---------- QUICK QUOTE and PART SEARCH (under the quote's lines) ----------

/** QUICK QUOTE: a freeform item (not in the part master) with its quantity and price in one go. */
export async function addQuickQuoteAction(quoteId: string, _p: FormState, fd: FormData) {
  return change(quoteId, (a) => quotes.addQuickQuoteLine(a, quoteId, form(fd)), "Line added.");
}

export type PartSearchResult = { rows: (PartSearchRow & { thumbUrl: string | null })[]; more: boolean } | { error: string };

/** PART SEARCH: the parts this quote's customer can have, matching what was typed and the filters. */
export async function searchQuotePartsAction(
  quoteId: string,
  criteria: { q: string; scope: PartSearchScope; productClassId: string },
): Promise<PartSearchResult> {
  const auth = await requireAuth();
  try {
    const quote = await quotes.getQuote(auth, quoteId);
    const scope = (["ALL", "CUSTOMER", "SHOP"] as const).includes(criteria.scope) ? criteria.scope : "ALL";
    const found = await searchParts(auth, {
      customerId: quote.customerId,
      q: String(criteria.q ?? "").slice(0, 200),
      scope,
      productClassId: criteria.productClassId || undefined,
    });
    const pictures = await imagesFor(auth, "PART", found.rows.map((r) => r.id));
    return { more: found.more, rows: found.rows.map((r) => ({ ...r, thumbUrl: pictures.get(r.id)?.thumbUrl ?? null })) };
  } catch (e) {
    if (e instanceof UserFacingError || e instanceof ForbiddenError) return { error: e.message };
    throw e;
  }
}

/** PART SEARCH: add the picked part (copying its routing and materials unless unticked). */
export async function addSearchedPartAction(quoteId: string, partId: string, copyStructure: boolean): Promise<FormState> {
  return change(quoteId, (a) => quotes.addLine(a, quoteId, partId, { copyStructure }), "Added.");
}
