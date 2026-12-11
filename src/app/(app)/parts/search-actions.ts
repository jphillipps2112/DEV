"use server";

import { requireAuth } from "@/server/auth/current";
import { ForbiddenError } from "@/server/auth/permissions";
import { searchParts, type PartSearchPurpose, type PartSearchRow, type PartSearchScope } from "@/server/services/parts";
import { imagesFor } from "@/server/services/images";
import { UserFacingError } from "@/server/services/errors";

export type PartSearchResult = { rows: (PartSearchRow & { thumbUrl: string | null })[]; more: boolean } | { error: string };

export type PartSearchCriteria = {
  purpose: PartSearchPurpose;
  customerId?: string;
  q: string;
  scope: PartSearchScope;
  productClassId: string;
  type: "" | "MANUFACTURED" | "PURCHASED";
};

/** PART SEARCH everywhere (quotes, sales orders, jobs, materials, BOMs, purchase orders): see `searchParts`. */
export async function searchPartsAction(c: PartSearchCriteria): Promise<PartSearchResult> {
  const auth = await requireAuth();
  try {
    const purpose = (["SELL", "MAKE", "ANY"] as const).includes(c.purpose) ? c.purpose : "SELL";
    const scope = (["ALL", "CUSTOMER", "SHOP"] as const).includes(c.scope) ? c.scope : "ALL";
    const type = c.type === "MANUFACTURED" || c.type === "PURCHASED" ? c.type : "";
    const found = await searchParts(auth, {
      purpose,
      customerId: c.customerId || undefined,
      q: String(c.q ?? "").slice(0, 200),
      scope,
      productClassId: c.productClassId || undefined,
      type,
    });
    const pictures = await imagesFor(auth, "PART", found.rows.map((r) => r.id));
    return { more: found.more, rows: found.rows.map((r) => ({ ...r, thumbUrl: pictures.get(r.id)?.thumbUrl ?? null })) };
  } catch (e) {
    if (e instanceof UserFacingError || e instanceof ForbiddenError) return { error: e.message };
    throw e;
  }
}
