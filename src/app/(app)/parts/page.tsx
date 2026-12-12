import { requireAuth } from "@/server/auth/current";
import { imagesFor } from "@/server/services/images";
import { hasRole } from "@/server/auth/permissions";
import { listParts } from "@/server/services/parts";
import { listProductClasses } from "@/server/services/product-classes";
import { ButtonLink, NoAccess, PageHeader } from "@/components/ui";
import { PartsTable } from "./parts-table";

export const metadata = { title: "Parts — WorkingMan ERP" };

export default async function PartsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; archived?: string; type?: string; class?: string }>;
}) {
  const auth = await requireAuth();
  if (!hasRole(auth, "ADMIN", "OFFICE")) return <NoAccess />;
  const { q = "", archived, type: typeParam, class: classParam } = await searchParams;
  const type = typeParam === "MANUFACTURED" || typeParam === "PURCHASED" ? typeParam : undefined;
  const classes = await listProductClasses(auth, { includeInactive: true });
  const productClassId = classes.some((c) => c.id === classParam) ? classParam : undefined;
  const parts = await listParts(auth, { search: q, type, productClassId, includeArchived: archived === "1" });

  return (
    <div className="space-y-5">
      <PageHeader title="Parts" actions={<ButtonLink href="/parts/new">New part</ButtonLink>} />
      <form className="flex flex-wrap items-center gap-3" role="search">
        <input
          name="q"
          defaultValue={q}
          placeholder="Part number, description or customer"
          aria-label="Search parts"
          className="w-80 rounded-md border border-slate-300 bg-white px-3 py-2"
        />
        <select
          name="type"
          defaultValue={type ?? ""}
          aria-label="Part type"
          className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
        >
          <option value="">All types</option>
          <option value="MANUFACTURED">Manufactured</option>
          <option value="PURCHASED">Purchased</option>
        </select>
        <select
          name="class"
          defaultValue={productClassId ?? ""}
          aria-label="Product class"
          className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
        >
          <option value="">All product classes</option>
          {classes.map((c) => (
            <option key={c.id} value={c.id}>{c.name}{c.active ? "" : " (not in use)"}</option>
          ))}
        </select>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="archived" value="1" defaultChecked={archived === "1"} /> Show archived
        </label>
        <button className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm hover:bg-slate-100">Search</button>
      </form>
      {parts.length === 0 ? (
        <p className="text-slate-600">{q || type || productClassId ? "No parts match that search." : "No parts yet. Add your first one."}</p>
      ) : (
        <PartsTable parts={parts} pictures={Object.fromEntries(await imagesFor(auth, "PART", parts.map((p) => p.id)))} showCustomer />
      )}
    </div>
  );
}
