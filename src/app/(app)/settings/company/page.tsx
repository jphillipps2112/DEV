import { requireAuth } from "@/server/auth/current";
import { getCompanySettings, getLetterhead } from "@/server/services/company";
import { COMMON_TIME_ZONES } from "@/lib/dates";
import { PageHeader } from "@/components/ui";
import { workingManFooterText } from "@/components/print-footer";
import { CompanySettingsForm, LogoForm } from "./company-forms";
import { getValuation, valuationLocked, VALUATION_LABELS } from "@/server/services/inventory";
import { ValuationForm } from "../../inventory/stock-forms";

export const metadata = { title: "Company settings — WorkingMan ERP" };

export default async function CompanySettingsPage() {
  const auth = await requireAuth();
  if (auth.role !== "ADMIN") return <p>Only Admins can change company settings.</p>;
  const [s, letterhead, method, locked] = await Promise.all([
    getCompanySettings(auth), getLetterhead(auth), getValuation(auth.companyId), valuationLocked(auth),
  ]);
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
          showWorkingManFooter: s.showWorkingManFooter, defaultPricingMethod: s.defaultPricingMethod,
          defaultMarkupInHouse: s.defaultMarkupInHouse, defaultMarkupLabor: s.defaultMarkupLabor, defaultMarkupBurden: s.defaultMarkupBurden,
          defaultMarkupMachine: s.defaultMarkupMachine, defaultMarkupMaterial: s.defaultMarkupMaterial, defaultMarkupOutside: s.defaultMarkupOutside,
        }}
      />
      <section className="space-y-3 rounded-lg border border-slate-200 bg-white p-5" data-testid="valuation">
        <h2 className="text-lg font-semibold">Inventory valuation</h2>
        <p className="text-sm text-slate-600">
          How the value of stock (and material cost on jobs) is worked out when the same material is bought at different prices.
          Average: a running average price. FIFO: oldest stock is used first at the price paid for it. Standard: a set cost per
          part; price differences are tracked as variance.
        </p>
        <ValuationForm method={method} locked={locked} options={Object.entries(VALUATION_LABELS).map(([value, label]) => ({ value, label }))} />
      </section>
    </div>
  );
}
