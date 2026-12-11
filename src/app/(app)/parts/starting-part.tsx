import { getPart, partLabel } from "@/server/services/parts";
import { UserFacingError } from "@/server/services/errors";
import type { requireAuth } from "@/server/auth/current";

export type StartingPart = { id: string; partNumber: string; label: string; type: string; customerId: string | null; customerName: string | null };

/** The part a "Create …" button on the part screen started from (`?part=`), or null if there is none or it's gone. */
export async function startingPart(auth: Awaited<ReturnType<typeof requireAuth>>, id: string | undefined): Promise<StartingPart | null> {
  if (!id) return null;
  try {
    const p = await getPart(auth, id);
    if (!p.active || p.revisionStatus !== "ACTIVE") return null;
    return { id: p.id, partNumber: p.partNumber, label: `${partLabel(p)} — ${p.description}`, type: p.type, customerId: p.customerId, customerName: p.customer?.name ?? null };
  } catch (e) {
    if (e instanceof UserFacingError) return null;
    throw e;
  }
}

/** A customer's part can only go to that customer; a shop part to anyone. */
export function customersFor<T extends { id: string }>(customers: T[], part: StartingPart | null): T[] {
  return part?.customerId ? customers.filter((c) => c.id === part.customerId) : customers;
}

export function StartingPartNote({ part, what }: { part: StartingPart; what: string }) {
  return (
    <p className="rounded-md border-2 border-safety bg-safety/10 px-3 py-2 text-sm" data-testid="starting-part">
      <span className="font-semibold">{part.label}</span>
      {part.customerName ? ` (${part.customerName}'s part)` : part.type === "MANUFACTURED" ? " (shop part: choose the customer)" : ""} {what}
    </p>
  );
}
