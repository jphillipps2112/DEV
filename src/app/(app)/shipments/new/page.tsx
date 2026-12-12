import Link from "next/link";
import { requireAuth } from "@/server/auth/current";
import { hasRole } from "@/server/auth/permissions";
import { getJob } from "@/server/services/jobs";
import { customersReadyToShip, shippingCandidates } from "@/server/services/shipping";
import { UserFacingError } from "@/server/services/errors";
import { NoAccess, PageHeader } from "@/components/ui";
import { todayIn } from "@/lib/dates";
import { SelectField } from "@/components/form";
import { NewShipmentForm } from "./new-shipment-form";

export const metadata = { title: "New shipment — WorkingMan ERP" };


export default async function NewShipmentPage({ searchParams }: { searchParams: Promise<{ customer?: string; job?: string }> }) {
  const auth = await requireAuth();
  if (!hasRole(auth, "ADMIN", "OFFICE")) return <NoAccess />;
  const { customer: customerParam, job: jobParam } = await searchParams;

  // Coming from a job's "Ship" button: use that job's customer and pre-fill that job.
  let customerId = customerParam;
  if (jobParam && !customerId) {
    try {
      customerId = (await getJob(auth, jobParam)).customer?.id;
    } catch (e) {
      if (!(e instanceof UserFacingError)) throw e;
    }
  }

  if (!customerId) {
    const customers = await customersReadyToShip(auth);
    return (
      <div className="max-w-xl space-y-5">
        <PageHeader title="New shipment" />
        {customers.length === 0 ? (
          <p className="text-slate-600">No open jobs to ship. <Link href="/jobs" className="text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal">Go to jobs</Link></p>
        ) : (
          <form className="flex items-end gap-2">
            <div className="flex-1">
              <SelectField label="Customer" name="customer" required options={customers.map((c) => ({ value: c.id, label: c.name }))} />
            </div>
            <button className="rounded-md bg-safety px-3 py-1.5 text-sm font-medium text-charcoal hover:bg-safety-dark">Continue</button>
          </form>
        )}
      </div>
    );
  }

  let data;
  try {
    data = await shippingCandidates(auth, customerId);
  } catch (e) {
    if (e instanceof UserFacingError) return <p>Customer not found. <Link href="/shipments/new" className="text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal">Start again</Link></p>;
    throw e;
  }
  return (
    <div className="space-y-5">
      <PageHeader title={`New shipment — ${data.customer.name}`} />
      <Link href="/shipments/new" className="text-sm text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal">← Choose a different customer</Link>
      {data.jobs.length === 0 ? (
        <p className="text-slate-600">This customer has no open jobs to ship.</p>
      ) : (
        <NewShipmentForm
          customerId={data.customer.id}
          shipTo={data.shipTo}
          shipDate={todayIn(auth.timeZone).toISOString().slice(0, 10)}
          preselectJobId={jobParam}
          jobs={data.jobs.map((j) => ({ ...j, dueDate: j.dueDate.toISOString().slice(0, 10) }))}
        />
      )}
    </div>
  );
}
