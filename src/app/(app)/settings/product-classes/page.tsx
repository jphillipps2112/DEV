import { requireAuth } from "@/server/auth/current";
import { hasRole } from "@/server/auth/permissions";
import { listProductClasses } from "@/server/services/product-classes";
import { NoAccess, PageHeader } from "@/components/ui";
import { RecordHeaderCard, RecordSection } from "@/components/record-card";
import { ProductClassesGrid } from "./grid";

export const metadata = { title: "Product classes — WorkingMan ERP" };

export default async function ProductClassesPage() {
  const auth = await requireAuth();
  if (!hasRole(auth, "ADMIN", "OFFICE")) return <NoAccess />;
  const classes = await listProductClasses(auth, { includeInactive: true });
  return (
    <div className="space-y-6">
      <RecordHeaderCard>
        <PageHeader title="Product classes" />
        <p className="text-slate-600">
          Groups of parts, such as Hydraulic fittings, Brackets or Bar stock. Each part can have one, picked on the part
          page. The parts list, quotes and jobs can then be filtered and grouped by class.
        </p>
      </RecordHeaderCard>
      <RecordSection title="Classes">
        <ProductClassesGrid classes={classes} canEdit />
      </RecordSection>
    </div>
  );
}
