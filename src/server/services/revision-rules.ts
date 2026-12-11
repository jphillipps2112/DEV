import type { RevisionStatus } from "@/generated/prisma/client";

/**
 * Part revision rules that need no database (shared by the services and the screens).
 * Draft → Active → Inactive; one Active revision per customer + part number.
 */

export const REVISION_STATUS_LABELS: Record<RevisionStatus, string> = {
  DRAFT: "Draft",
  ACTIVE: "Active",
  INACTIVE: "Inactive",
};

type RevPart = { partNumber: string; revision: string; revisionStatus: RevisionStatus };

function revName(p: RevPart) {
  return p.revision ? `Rev ${p.revision}` : `${p.partNumber} (no revision)`;
}

/**
 * Why this revision can't go on new work (a quote line, order line, job, BOM, job material or
 * PO line), or null when it can. `active` is the part number's active revision, if any.
 */
export function revisionProblem(part: RevPart, active?: { revision: string; partNumber: string } | null): string | null {
  if (part.revisionStatus === "ACTIVE") return null;
  const use = active ? ` Use ${active.revision ? `Rev ${active.revision}` : active.partNumber}.` : "";
  if (part.revisionStatus === "DRAFT") return `${part.partNumber} ${revName(part)} is a draft; make it active first.${use}`;
  return `${part.partNumber} ${revName(part)} is no longer the active revision.${use}`;
}

/** Inactive revisions are kept for history and can't be changed (details, routing, BOM, picture). */
export function readOnlyProblem(part: RevPart): string | null {
  if (part.revisionStatus !== "INACTIVE") return null;
  return `${part.partNumber} ${revName(part)} is inactive, so it can't be changed. Start a new revision or make this one active again.`;
}
