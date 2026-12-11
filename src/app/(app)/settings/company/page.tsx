import { requireAuth } from "@/server/auth/current";
import { getCompanySettings, getLetterhead } from "@/server/services/company";
import { COMMON_TIME_ZONES } from "@/lib/dates";
import { PageHeader } from "@/components/ui";
import { workingManFooterText } from "@/components/print-footer";
import { CompanyDetailsForm, LogoForm, PricingDefaultsForm, ShopPreferencesForm, type CompanyValues } from "./company-forms";
import { RecordHeaderCard, RecordSection } from "@/components/record-card";
import { getValuation, valuationLocked, VALUATION_LABELS } from "@/server/services/inventory";
import { ValuationForm } from "../../inventory/stock-forms";
import { listScrapReasons } from "@/server/services/scrap-reasons";
import { ScrapReasonsGrid } from "./scrap-reasons";

export const metadata = { title: "Company settings — WorkingMan ERP" };

export default async function CompanySettingsPage() {
  const auth = await requireAuth();
  if (auth.role !== "ADMIN") return <p>Only Admins can change company settings.</p>;
  const [s, letterhead, method, locked, reasons] = await Promise.all([
    getCompanySettings(auth), getLetterhead(auth), getValuation(auth.companyId), valuationLocked(auth), listScrapReasons(auth, { includeInactive: true }),
  ]);
  // Keep the shop's current zone in the list even if it isn't one of the common ones.
  const zones = COMMON_TIME_ZONES.some((z) => z.value === s.timeZone)
    ? COMMON_TIME_ZONES
    : [{ value: s.timeZone, label: s.timeZone }, ...COMMON_TIME_ZONES];
  const text = (v: string | null) => v ?? "";
  const values: CompanyValues = {
    name: s.name, addressLine1: text(s.addressLine1), addressLine2: text(s.addressLine2), city: text(s.city),
    state: text(s.state), postalCode: text(s.postalCode), country: text(s.country), phone: text(s.phone),
    email: text(s.email), website: text(s.website), timeZone: s.timeZone,
    showWorkingManFooter: s.showWorkingManFooter, defaultPricingMethod: s.defaultPricingMethod,
    defaultMarkupInHouse: s.defaultMarkupInHouse, defaultMarkupLabor: s.defaultMarkupLabor, defaultMarkupBurden: s.defaultMarkupBurden,
    defaultMarkupMachine: s.defaultMarkupMachine, defaultMarkupMaterial: s.defaultMarkupMaterial, defaultMarkupOutside: s.defaultMarkupOutside,
  };
  return (
    <div className="space-y-6">
      <RecordHeaderCard>
        <PageHeader title="Company settings" />
        <div className="grid gap-6 lg:grid-cols-[16rem_1fr]">
          <div className="space-y-2">
            <h3 className="text-sm font-medium text-slate-700">Logo</h3>
            <LogoForm logoUrl={letterhead.logoUrl} />
          </div>
          <CompanyDetailsForm values={values} />
        </div>
      </RecordHeaderCard>

      <RecordSection title="Shop preferences" card>
        <ShopPreferencesForm values={values} timeZones={zones} footerPreview={workingManFooterText(s.name)} />
      </RecordSection>

      <RecordSection title="Quote pricing defaults" hint="New quote lines start with these; each line's pricing worksheet (the calculator on the quote) can change them." card>
        <PricingDefaultsForm values={values} />
      </RecordSection>

      <RecordSection title="Scrap reasons" testId="scrap-reasons-section" hint="What operators pick when they report scrapped pieces on the shop floor.">
        <ScrapReasonsGrid reasons={reasons} />
      </RecordSection>

      <RecordSection
        title="Inventory valuation"
        testId="valuation"
        card
        hint="How the value of stock (and material cost on jobs) is worked out when the same material is bought at different prices."
      >
        <p className="text-sm text-slate-600">
          Average: a running average price. FIFO: oldest stock is used first at the price paid for it. Standard: a set cost per
          part; price differences are tracked as variance.
        </p>
        <ValuationForm method={method} locked={locked} options={Object.entries(VALUATION_LABELS).map(([value, label]) => ({ value, label }))} />
      </RecordSection>
    </div>
  );
}
