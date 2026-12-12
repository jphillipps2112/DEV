import Link from "next/link";
import { requireAuth } from "@/server/auth/current";
import { hasRole } from "@/server/auth/permissions";
import { draftPosBySupplier, listRequirements } from "@/server/services/requirements";
import { listSuppliers } from "@/server/services/suppliers";
import { NoAccess, PageHeader } from "@/components/ui";
import { BuyRequirementsForm } from "./requirement-forms";

export const metadata = { title: "Job requirements — WorkingMan ERP" };

const link = "text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal";

export default async function RequirementsPage({ searchParams }: { searchParams: Promise<{ q?: string; show?: string }> }) {
  const auth = await requireAuth();
  if (!hasRole(auth, "ADMIN", "OFFICE")) return <NoAccess />;
  const { q = "", show = "TO_BUY" } = await searchParams;
  const [rows, suppliers, drafts] = await Promise.all([
    listRequirements(auth, { search: q, show: show === "OPEN" ? "OPEN" : "TO_BUY" }),
    listSuppliers(auth),
    draftPosBySupplier(auth),
  ]);
  return (
    <div className="space-y-5">
      <Link href="/purchasing" className={`text-sm ${link}`}>← Purchasing</Link>
      <PageHeader title="Job requirements" />
      <p className="max-w-3xl text-sm text-slate-600">
        Material jobs need that has to be bought. Tick the ones to buy from one supplier and put them on a purchase order; each
        part gets one line, rounded up to whole buy units, and anything extra goes into stock when it arrives. Add requirements
        from a job’s Materials section: “Reserve stock &amp; request the rest”, or “Ask Purchasing to buy” on a material line.
      </p>
      <form className="flex flex-wrap items-center gap-3" role="search">
        <input name="q" defaultValue={q} placeholder="Material or customer" aria-label="Search requirements" className="w-72 rounded-md border border-slate-300 bg-white px-3 py-2" />
        <select name="show" defaultValue={show} aria-label="Show" className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm">
          <option value="TO_BUY">Still to buy</option>
          <option value="OPEN">All open (including on order)</option>
        </select>
        <button className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm hover:bg-slate-100">Search</button>
      </form>
      {rows.length === 0 ? (
        <p className="text-slate-600">Nothing to buy for jobs right now.</p>
      ) : (
        <BuyRequirementsForm
          rows={rows.map((r) => ({
            id: r.id,
            job: r.job,
            part: r.part,
            description: r.description,
            unit: r.unit,
            quantity: r.quantity,
            ordered: r.ordered,
            toBuy: r.toBuy,
            needsBuying: r.needsBuying,
            onHand: r.onHand,
            neededBy: r.neededBy ? r.neededBy.toISOString().slice(0, 10) : null,
            pos: r.pos,
          }))}
          suppliers={suppliers.map((s) => ({ value: s.id, label: s.name }))}
          drafts={drafts}
        />
      )}
    </div>
  );
}
