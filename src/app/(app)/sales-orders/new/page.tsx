import Link from "next/link";
import { requireAuth } from "@/server/auth/current";
import { hasRole } from "@/server/auth/permissions";
import { listCustomers } from "@/server/services/customers";
import { quotesToOrder } from "@/server/services/sales-orders";
import { getQuote, quoteNumberLabel } from "@/server/services/quotes";
import { partLabel } from "@/server/services/parts";
import { assemblyPartIds } from "@/server/services/job-plan";
import { UserFacingError } from "@/server/services/errors";
import { NoAccess, PageHeader } from "@/components/ui";
import { RecordSection } from "@/components/record-card";
import { NewSalesOrderForm } from "../so-forms";
import { customersFor, startingPart, StartingPartNote } from "../../parts/starting-part";
import { ConvertQuoteForm } from "../../quotes/[id]/convert-form";
import { QuoteStatusBadge } from "../../quotes/status-badge";

export const metadata = { title: "New sales order — WorkingMan ERP" };

const link = "text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal";
const fmt = (d: Date | null) => (d ? d.toLocaleDateString("en-US", { timeZone: "UTC" }) : "—");

/**
 * New sales order: pull in a sent or won quote (search for it), or start a blank order. Picking a quote shows the same
 * form as "Create sales order" on the quote, so its prices, steps and materials come along.
 */
export default async function NewSalesOrderPage({
  searchParams,
}: {
  searchParams: Promise<{ customer?: string; q?: string; quote?: string; part?: string }>;
}) {
  const auth = await requireAuth();
  if (!hasRole(auth, "ADMIN", "OFFICE")) return <NoAccess />;
  const { customer, q = "", quote: quoteId, part: partId } = await searchParams;

  if (quoteId) return <FromQuote auth={auth} quoteId={quoteId} />;
  const part = await startingPart(auth, partId);
  if (part) {
    // Started from a part's "Create sales order": a blank order for the part's customer (or a chosen one), the part
    // picked in the order's add-line row on the next page.
    const customers = customersFor(await listCustomers(auth), part);
    return (
      <div className="space-y-6">
        <Link href={`/parts/${part.id}`} className={`text-sm ${link}`}>← Back to the part</Link>
        <PageHeader title="New sales order" />
        <StartingPartNote part={part} what="will be ready to add on the next page: type the quantity and price." />
        <div className="max-w-xl">
          <NewSalesOrderForm customers={customers.map((c) => ({ value: c.id, label: c.name }))} customerId={part.customerId ?? customer} partId={part.id} />
        </div>
      </div>
    );
  }

  const [customers, quotes] = await Promise.all([listCustomers(auth), quotesToOrder(auth, { q, customerId: customer })]);
  return (
    <div className="space-y-6">
      <Link href="/sales-orders" className={`text-sm ${link}`}>← Sales orders</Link>
      <PageHeader title="New sales order" />

      <RecordSection
        title="From a quote"
        testId="from-quote"
        hint="Sent and won quotes not on an order yet. Picking one brings its parts, prices, steps and materials; a sent quote is marked won."
      >
        <form role="search" className="flex flex-wrap items-center gap-3">
          {customer && <input type="hidden" name="customer" value={customer} />}
          <input
            name="q"
            defaultValue={q}
            placeholder="Quote number, customer, part number or description"
            aria-label="Search quotes"
            className="w-96 rounded-md border border-slate-300 bg-white px-3 py-2"
          />
          <button className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm hover:bg-slate-100">Search</button>
          {(q || customer) && <Link href="/sales-orders/new" className={`text-sm ${link}`}>Show all</Link>}
        </form>
        <div className="overflow-x-auto rounded-lg border border-charcoal/20 bg-white shadow-sm">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b-[3px] border-safety bg-charcoal text-offwhite">
                {["Quote", "Customer", "Status", "Sent", "Valid until", "Parts", ""].map((h) => (
                  <th key={h} scope="col" className="whitespace-nowrap px-3 py-2 font-semibold">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {quotes.map((x) => (
                <tr key={x.id} className="border-t border-slate-100" data-testid="quote-to-order">
                  <td className="whitespace-nowrap px-3 py-2"><Link href={`/quotes/${x.id}`} className={link}>{quoteNumberLabel(x.number)}</Link></td>
                  <td className="px-3 py-2">{x.customerName}</td>
                  <td className="px-3 py-2"><QuoteStatusBadge status={x.status} /></td>
                  <td className="px-3 py-2">{fmt(x.sentAt)}</td>
                  <td className="px-3 py-2">{fmt(x.validUntil)}</td>
                  <td className="px-3 py-2">{x.lines.join(", ")}</td>
                  <td className="px-3 py-2 text-right">
                    <Link
                      href={`/sales-orders/new?quote=${x.id}`}
                      className="whitespace-nowrap rounded-md bg-safety px-3 py-1 font-medium text-charcoal hover:bg-safety-dark"
                    >
                      Use this quote
                    </Link>
                  </td>
                </tr>
              ))}
              {quotes.length === 0 && (
                <tr><td colSpan={7} className="px-3 py-3 text-slate-600">
                  {q ? "No sent or won quotes match that search." : "No sent or won quotes waiting for an order."}
                </td></tr>
              )}
            </tbody>
          </table>
        </div>
      </RecordSection>

      <RecordSection title="Start a blank order" card hint="Enter the customer's PO and dates, then add the lines on the next page.">
        {customers.length === 0 ? (
          <p><Link href="/customers/new?then=so" className={link}>Add a customer first.</Link></p>
        ) : (
          <div className="max-w-xl">
            <NewSalesOrderForm key={customer ?? ""} customers={customers.map((c) => ({ value: c.id, label: c.name }))} customerId={customer} />
          </div>
        )}
      </RecordSection>
    </div>
  );
}

async function FromQuote({ auth, quoteId }: { auth: Awaited<ReturnType<typeof requireAuth>>; quoteId: string }) {
  let quote;
  try {
    quote = await getQuote(auth, quoteId);
  } catch (e) {
    if (e instanceof UserFacingError) return <p>Quote not found. <Link href="/sales-orders/new" className={link}>Back</Link></p>;
    throw e;
  }
  const label = quoteNumberLabel(quote.number);
  const usable = quote.status === "SENT" || quote.status === "WON";
  const assemblies = await assemblyPartIds(auth, quote.lines.flatMap((l) => (l.part.id ? [l.part.id] : [])));
  return (
    <div className="space-y-6">
      <Link href="/sales-orders/new" className={`text-sm ${link}`}>← Pick another quote</Link>
      <PageHeader title={`New sales order from ${label}`} />
      <p className="text-slate-600">
        {quote.customer.name} · <Link href={`/quotes/${quote.id}`} className={link}>{label}</Link> <QuoteStatusBadge status={quote.status} />
        {quote.status === "SENT" && <> · it will be marked won when the order is created</>}
      </p>
      {usable ? (
        <section className="rounded-lg border border-slate-200 bg-white p-5 shadow-sm" data-testid="convert-quote">
          <ConvertQuoteForm
            quoteId={quote.id}
            lines={quote.lines.map((l) => ({
              id: l.id,
              label: l.part.partNumber ? partLabel(l.part) : l.part.description,
              isAssembly: l.part.id !== null && assemblies.has(l.part.id),
              quantities: l.quantities.map((x) => ({ quantity: x.quantity, unitPrice: x.price.unitPrice })),
            }))}
          />
        </section>
      ) : (
        <p className="text-amber-800">Only sent or won quotes can become sales orders. This one is {quote.status.toLowerCase()}.</p>
      )}
    </div>
  );
}
