import { requireAuth } from "@/server/auth/current";
import { hasRole } from "@/server/auth/permissions";
import { availability, getShopCalendar } from "@/server/services/calendar";
import { todayIn } from "@/lib/dates";
import { NoAccess, PageHeader } from "@/components/ui";
import { DayChangeForm, WeekForm } from "./calendar-forms";
import { AvailabilityPreview, DayChangeList } from "./calendar-views";
import { removeShopDayAction, setShopDaysAction, setShopWeekAction } from "./actions";

export const metadata = { title: "Shop calendar — WorkingMan ERP" };

export default async function ShopCalendarPage() {
  const auth = await requireAuth();
  if (!hasRole(auth, "ADMIN", "OFFICE")) return <NoAccess />;
  const isAdmin = auth.role === "ADMIN";
  const today = todayIn(auth.timeZone);
  const [cal, next] = await Promise.all([getShopCalendar(auth, today), availability(auth, { from: today, days: 14 })]);
  return (
    <div className="max-w-5xl space-y-8">
      <PageHeader title="Shop calendar" />
      <p className="max-w-3xl text-slate-600">
        The hours the shop is available each day. Every work center uses this calendar unless its own page gives it
        different weekly hours or dates. Scheduling will use these hours.
      </p>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Usual week</h2>
        <p className="text-sm text-slate-600" data-testid="weekly-total">{cal.weeklyHours} hours a week.</p>
        <WeekForm action={setShopWeekAction} week={cal.week} submitLabel="Save weekly hours" readOnly={!isAdmin} />
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Holidays and special days</h2>
        <DayChangeList days={cal.days} remove={isAdmin ? (id) => removeShopDayAction.bind(null, id) : undefined} empty="None coming up." />
        {isAdmin && <DayChangeForm action={setShopDaysAction} submitLabel="Add to the calendar" notePlaceholder="e.g. Thanksgiving" />}
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Next 14 days</h2>
        <AvailabilityPreview days={next} />
      </section>
    </div>
  );
}
