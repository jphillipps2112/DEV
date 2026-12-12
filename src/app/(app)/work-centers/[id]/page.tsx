import Link from "next/link";
import { RecordHeaderCard, RecordSection } from "@/components/record-card";
import { canEditImage, imageFor } from "@/server/services/images";
import { RecordPicture } from "@/components/record-picture";
import { requireAuth } from "@/server/auth/current";
import { getWorkCenter, listWorkCenters } from "@/server/services/work-centers";
import { listBillingRates, workCenterRates } from "@/server/services/billing-rates";
import { UserFacingError } from "@/server/services/errors";
import { Badge, NoAccess, PageHeader } from "@/components/ui";
import { WorkCenterForm } from "../work-center-form";
import { setWorkCenterActiveAction, updateWorkCenterAction } from "../actions";
import { AlternatesGrid, BillingRatesGrid } from "./grids";
import { availability, getWorkCenterCalendar } from "@/server/services/calendar";
import { todayIn } from "@/lib/dates";
import { ActionButton } from "@/components/action-button";
import { DayChangeForm, WeekForm } from "../../settings/calendar/calendar-forms";
import { AvailabilityPreview, DayChangeList } from "../../settings/calendar/calendar-views";
import {
  removeWorkCenterDayAction, setWorkCenterDaysAction, setWorkCenterWeekAction, useShopWeekAction,
} from "../../settings/calendar/actions";

export const metadata = { title: "Work center — WorkingMan ERP" };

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
  const choices = (await listWorkCenters(auth)).filter((x) => x.id !== id && !listed.has(x.id)).map((x) => ({ id: x.id, name: x.name }));
  const picture = await imageFor(auth, "WORK_CENTER", id);
  const today = todayIn(auth.timeZone);
  const [cal, next, rates, names] = await Promise.all([
    getWorkCenterCalendar(auth, id, today),
    availability(auth, { from: today, days: 14, workCenterId: id }),
    workCenterRates(auth, id),
    listBillingRates(auth),
  ]);
  const standardName = names.find((r) => r.isStandard)?.name ?? "Standard";
  return (
    <div className="space-y-6">
      <Link href="/work-centers" className="text-sm text-charcoal underline decoration-steel/50 underline-offset-2 hover:decoration-charcoal">← Work centers</Link>
      <RecordHeaderCard>
        <PageHeader
          title={w.name}
          picture={<RecordPicture image={picture} alt={`${w.name} photo`} edit={canEditImage(auth, "WORK_CENTER") ? { kind: "work-centers", recordId: id, path: `/work-centers/${id}` } : undefined} />}
          actions={
            <form action={setWorkCenterActiveAction.bind(null, id, !w.active)} className="flex items-center gap-3">
              {!w.active && <Badge tone="amber">Inactive</Badge>}
              <button className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm hover:bg-slate-100">{w.active ? "Deactivate" : "Reactivate"}</button>
            </form>
          }
        />
        <WorkCenterForm action={updateWorkCenterAction.bind(null, id)} values={w} standardName={standardName} submitLabel="Save changes" />
      </RecordHeaderCard>

      <RecordSection title="Billing rates" hint="What this machine charges per hour at each billing rate a quote can pick. Blank = the Standard price.">
        <BillingRatesGrid workCenterId={id} standardName={standardName} standardRate={w.hourlyRate} rates={rates} />
      </RecordSection>

      <RecordSection title="Alternates" hint="Machines that can take this one's work when a job step is moved.">
        <AlternatesGrid workCenterId={id} alternates={w.alternates} choices={choices} />
      </RecordSection>

      <RecordSection title="Hours available" testId="wc-calendar" card>
        <div className="space-y-3">
        {w.scheduling === "INFINITE" && (
          <p className="text-sm text-slate-600">This work center is infinite, so scheduling won&apos;t limit it to these hours.</p>
        )}
        {cal.ownWeek ? (
          <>
            <p className="text-sm text-slate-600" data-testid="week-source">Uses its own weekly hours (not the shop calendar&apos;s).</p>
            <WeekForm action={setWorkCenterWeekAction.bind(null, id)} week={cal.ownWeek} submitLabel="Save this machine's week" />
            <ActionButton action={useShopWeekAction.bind(null, id)}>Use the shop calendar&apos;s week instead</ActionButton>
          </>
        ) : (
          <>
            <p className="text-sm text-slate-600" data-testid="week-source">
              Uses the shop calendar&apos;s weekly hours. To give this machine different hours (e.g. a second shift), change
              them below and save.
            </p>
            <WeekForm action={setWorkCenterWeekAction.bind(null, id)} week={cal.shopWeek} submitLabel="Give this machine its own week" />
          </>
        )}
        <h3 className="font-semibold">This machine&apos;s dates</h3>
        <p className="text-sm text-slate-600">Days this machine differs from everything else: maintenance, an extra Saturday. These win over shop holidays.</p>
        <DayChangeList days={cal.days} remove={(dayId) => removeWorkCenterDayAction.bind(null, id, dayId)} empty="None coming up." />
        <DayChangeForm action={setWorkCenterDaysAction.bind(null, id)} submitLabel="Add to this machine" notePlaceholder="e.g. Spindle rebuild" />
        <h3 className="font-semibold">Next 14 days</h3>
        <AvailabilityPreview days={next} />
        </div>
      </RecordSection>
    </div>
  );
}
