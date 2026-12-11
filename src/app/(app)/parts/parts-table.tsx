import Link from "next/link";
import { DataTable } from "@/components/data-table";
import { Badge } from "@/components/ui";
import { RecordPicture, type PictureRef } from "@/components/record-picture";
import { PART_TYPE_LABELS } from "@/server/services/parts";
import { REVISION_STATUS_LABELS } from "@/server/services/revision-rules";

export function PartsTable({
  parts,
  showCustomer,
  pictures = {},
}: {
  parts: {
    id: string;
    partNumber: string;
    revision: string;
    description: string;
    productClass: { id: string; name: string } | null;
    active: boolean;
    revisionStatus: "DRAFT" | "ACTIVE" | "INACTIVE";
    type: "MANUFACTURED" | "PURCHASED";
    stockUnit: string;
    customer: { id: string; name: string } | null;
  }[];
  showCustomer?: boolean;
  pictures?: Record<string, PictureRef>;
}) {
  return (
    <DataTable
      id={showCustomer ? "parts" : "customer-parts"}
      columns={[
        { key: "pic", label: "", plain: true, className: "w-12" },
        { key: "number", label: "Part number" },
        { key: "rev", label: "Rev" },
        { key: "description", label: "Description" },
        { key: "type", label: "Type" },
        ...(showCustomer ? [{ key: "customer", label: "Customer" }] : []),
        { key: "class", label: "Product class" },
        { key: "unit", label: "Unit" },
        { key: "state", label: "Status" },
      ]}
      rows={parts.map((p) => ({
        id: p.id,
        testId: "part-row",
        values: {
          pic: null,
          number: p.partNumber,
          rev: p.revision || null,
          description: p.description,
          type: PART_TYPE_LABELS[p.type],
          customer: p.customer?.name ?? "Shop part",
          class: p.productClass?.name ?? null,
          unit: p.stockUnit,
          // The revision's status (Draft / Active / Inactive), or Archived.
          state: p.active ? REVISION_STATUS_LABELS[p.revisionStatus] : "Archived",
        },
        cells: {
          pic: pictures[p.id] ? <RecordPicture image={pictures[p.id]} alt={`${p.partNumber} picture`} size="xs" /> : null,
          number: (
            <>
              <Link href={`/parts/${p.id}`} className="font-medium text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal">{p.partNumber}</Link>
              {!p.active && <span className="ml-2"><Badge tone="amber">Archived</Badge></span>}
            </>
          ),
        },
      }))}
    />
  );
}
