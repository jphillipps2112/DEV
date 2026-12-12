import Link from "next/link";

const btn = "whitespace-nowrap rounded-md bg-safety px-3 py-1.5 text-sm font-medium text-charcoal hover:bg-safety-dark";

/**
 * "Start something with this part" buttons on the part screen. Each opens the usual new-record form with the part
 * filled in: a customer's part fills in its customer; a shop part asks for one; a purchase order asks for the supplier.
 */
export function PartCreateButtons({
  part,
  hasRouting,
}: {
  part: { id: string; type: string; active: boolean; revisionStatus: string; customerId: string | null };
  hasRouting: boolean;
}) {
  if (!part.active || part.revisionStatus !== "ACTIVE") return null;
  const q = new URLSearchParams({ part: part.id });
  if (part.customerId) q.set("customer", part.customerId);
  const made = part.type === "MANUFACTURED";
  return (
    <span className="flex flex-wrap gap-2" data-testid="part-create">
      {made && <Link href={`/quotes/new?${q}`} className={btn}>Create quote</Link>}
      {made && <Link href={`/sales-orders/new?${q}`} className={btn}>Create sales order</Link>}
      {(made || hasRouting) && <Link href={`/jobs/new?part=${part.id}&for=stock`} className={btn}>Create stock job</Link>}
      <Link href={`/purchasing/new?part=${part.id}`} className={btn}>Create purchase order</Link>
    </span>
  );
}
