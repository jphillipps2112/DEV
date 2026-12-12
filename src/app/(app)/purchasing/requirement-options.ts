import "server-only";
import type { requireAuth } from "@/server/auth/current";
import { listRequirements } from "@/server/services/requirements";
import { rfqsForRequirements } from "@/server/services/rfqs";
import type { RequirementOption } from "@/components/requirement-search";

/** What jobs still need bought, for the SEARCH JOB REQUIREMENTS window (with the open RFQs each is on). */
export async function requirementOptions(auth: Awaited<ReturnType<typeof requireAuth>>): Promise<RequirementOption[]> {
  const [reqs, rfqs] = await Promise.all([listRequirements(auth), rfqsForRequirements(auth)]);
  return reqs.map((r) => ({
    id: r.id,
    job: { label: r.job.label, customer: r.job.customer },
    part: r.part ? { label: r.part.label } : null,
    description: r.description,
    unit: r.unit,
    toBuy: r.toBuy,
    onHand: r.onHand,
    neededBy: r.neededBy,
    note: r.note,
    rfqs: (rfqs.get(r.id) ?? []).map((x) => x.label),
  }));
}
