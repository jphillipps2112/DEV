import Link from "next/link";
import { Badge } from "@/components/ui";

export function PartsTable({
  parts,
  showCustomer,
}: {
  parts: {
    id: string;
    partNumber: string;
    revision: string;
    description: string;
    material: string | null;
    active: boolean;
    customer: { id: string; name: string };
  }[];
  showCustomer?: boolean;
}) {
  return (
    <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
      <table className="w-full text-left text-sm">
        <thead className="bg-slate-50 text-slate-600">
          <tr>
            <th className="px-4 py-2 font-medium">Part number</th>
            <th className="px-4 py-2 font-medium">Rev</th>
            <th className="px-4 py-2 font-medium">Description</th>
            {showCustomer && <th className="px-4 py-2 font-medium">Customer</th>}
            <th className="px-4 py-2 font-medium">Material</th>
          </tr>
        </thead>
        <tbody>
          {parts.map((p) => (
            <tr key={p.id} className="border-t border-slate-100" data-testid="part-row">
              <td className="px-4 py-2">
                <Link href={`/parts/${p.id}`} className="font-medium text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal">{p.partNumber}</Link>
                {!p.active && <span className="ml-2"><Badge tone="amber">Archived</Badge></span>}
              </td>
              <td className="px-4 py-2">{p.revision || "—"}</td>
              <td className="px-4 py-2">{p.description}</td>
              {showCustomer && <td className="px-4 py-2">{p.customer.name}</td>}
              <td className="px-4 py-2">{p.material ?? "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
