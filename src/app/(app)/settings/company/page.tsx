import { requireAuth } from "@/server/auth/current";
import { getCompanySettings, getLetterhead } from "@/server/services/company";
import { COMMON_TIME_ZONES } from "@/lib/dates";
import { PageHeader } from "@/components/ui";
import { workingManFooterText } from "@/components/print-footer";
import { CompanySettingsForm, LogoForm } from "./company-forms";

export const metadata = { title: "Company settings — WorkingMan ERP" };

export default async function CompanySettingsPage() {
  const auth = await requireAuth();
  if (auth.role !== "ADMIN") return <p>Only Admins can change company settings.</p>;
  const [s, letterhead] = await Promise.all([getCompanySettings(auth), getLetterhead(auth)]);
  // Keep the shop's current zone in the list even if it isn't one of the common ones.
  const zones = COMMON_TIME_ZONES.some((z) => z.value === s.timeZone)
    ? COMMON_TIME_ZONES
    : [{ value: s.timeZone, label: s.timeZone }, ...COMMON_TIME_ZONES];
  const text = (v: string | null) => v ?? "";
  return (
    <div className="max-w-3xl space-y-8">
      <PageHeader title="Company settings" />
      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Logo</h2>
        <LogoForm logoUrl={letterhead.logoUrl} />
      </section>
      <CompanySettingsForm
        timeZones={zones}
        footerPreview={workingManFooterText(s.name)}
        values={{
          name: s.name, addressLine1: text(s.addressLine1), addressLine2: text(s.addressLine2), city: text(s.city),
          state: text(s.state), postalCode: text(s.postalCode), country: text(s.country), phone: text(s.phone),
          email: text(s.email), website: text(s.website), timeZone: s.timeZone,
          defaultMarkupPercent: s.defaultMarkupPercent, showWorkingManFooter: s.showWorkingManFooter,
        }}
      />
    </div>
  );
}
