import Link from "next/link";
import { canEditImage, imageFor } from "@/server/services/images";
import { RecordPicture } from "@/components/record-picture";
import { requireAuth } from "@/server/auth/current";
import { getWorkCenter, listWorkCenters } from "@/server/services/work-centers";
import { UserFacingError } from "@/server/services/errors";
import { NoAccess, PageHeader } from "@/components/ui";
import { WorkCenterForm } from "../work-center-form";
import { updateWorkCenterAction } from "../actions";

export const metadata = { title: "Edit work center — WorkingMan ERP" };

export default async function EditWorkCenterPage({ params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth();
  if (auth.role !== "ADMIN") return <NoAccess />;
  const { id } = await params;
  let w;
  try {
    w = await getWorkCenter(auth, id);
  } catch (e) {
    if (e instanceof UserFacingError) return <p>Work center not found.</p>;
    throw e;
  }
  const listed = new Set(w.alternates.map((a) => a.id));
  const others = (await listWorkCenters(auth, { includeInactive: true })).filter((x) => x.id !== id && (x.active || listed.has(x.id)));
  const picture = await imageFor(auth, "WORK_CENTER", id);
  return (
    <div className="max-w-md space-y-5">
      <Link href="/work-centers" className="text-sm text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal">← Work centers</Link>
      <PageHeader title={`Edit ${w.name}`} picture={<RecordPicture image={picture} alt={`${w.name} photo`} edit={canEditImage(auth, "WORK_CENTER") ? { kind: "work-centers", recordId: id, path: `/work-centers/${id}` } : undefined} />} />
      <WorkCenterForm action={updateWorkCenterAction.bind(null, id)} values={w} others={others} submitLabel="Save changes" />
    </div>
  );
}
