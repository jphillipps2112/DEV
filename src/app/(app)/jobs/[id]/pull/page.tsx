import Link from "next/link";
import { requireAuth } from "@/server/auth/current";
import { hasRole } from "@/server/auth/permissions";
import { getPullPlan } from "@/server/services/job-pull";
import { UserFacingError } from "@/server/services/errors";
import { NoAccess } from "@/components/ui";
import { PullForm } from "./pull-form";

export const metadata = { title: "Pull material — WorkingMan ERP" };

const link = "text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal";

export default async function PullPage({ params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth();
  if (!hasRole(auth, "ADMIN", "OFFICE")) return <NoAccess />;
  const { id } = await params;
  let plan;
  try {
    plan = await getPullPlan(auth, id);
  } catch (e) {
    if (e instanceof UserFacingError) return <p>Job not found. <Link href="/jobs" className={link}>Back to jobs</Link></p>;
    throw e;
  }
  return (
    <div className="space-y-5">
      <Link href={`/jobs/${plan.job.id}`} className={`text-sm ${link}`}>← {plan.job.label}</Link>
      <h1 className="text-2xl font-semibold">Pull material for {plan.job.label}</h1>
      <p className="max-w-3xl text-sm text-slate-600">
        Each material the job still needs, checked against stock. By default it’s taken from stock onto the job, oldest lot first
        (the lots and bins below). Line by line you can choose <strong>Buy it</strong> instead, which sends it to Purchasing as a job
        requirement, or <strong>Leave for now</strong>. If stock runs short, the rest goes to Purchasing too.
      </p>
      {!plan.job.workable ? (
        <p className="text-slate-600">This job is closed.</p>
      ) : (
        <PullForm jobId={plan.job.id} lines={plan.lines} />
      )}
    </div>
  );
}
