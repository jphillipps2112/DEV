"use client";

import { useActionState } from "react";
import { ActionButton } from "@/components/action-button";
import { Field, FormError, FormSuccess, SelectField, SubmitButton, type FormState } from "@/components/form";
import {
  removeLogoAction, saveCompanyDetailsAction, savePricingDefaultsAction, saveShopPreferencesAction, uploadLogoAction,
} from "./actions";

export type CompanyValues = {
  name: string; addressLine1: string; addressLine2: string; city: string; state: string; postalCode: string;
  country: string; phone: string; email: string; website: string; timeZone: string;
  showWorkingManFooter: boolean;
  defaultPricingMethod: "BILLING_RATE" | "COST_PLUS";
  defaultMarkupInHouse: string; defaultMarkupLabor: string; defaultMarkupBurden: string; defaultMarkupMachine: string;
  defaultMarkupMaterial: string; defaultMarkupOutside: string;
};

const MARKUP_DEFAULTS = [
  ["defaultMarkupInHouse", "In-house work at the billing rate (Billing rate method)"],
  ["defaultMarkupLabor", "Labor (Cost + markup)"],
  ["defaultMarkupBurden", "Burden (Cost + markup)"],
  ["defaultMarkupMachine", "Machine and overhead (Cost + markup)"],
  ["defaultMarkupMaterial", "Material"],
  ["defaultMarkupOutside", "Outside services"],
] as const;

function useSave(action: (p: FormState, fd: FormData) => Promise<FormState>) {
  const [state, formAction, pending] = useActionState(action, undefined);
  return { state, formAction, pending, err: (k: string) => state?.fields?.[k] };
}

/** The header card's fields: the company's name, address and contact details, printed as the letterhead. */
export function CompanyDetailsForm({ values }: { values: CompanyValues }) {
  const { state, formAction, pending, err } = useSave(saveCompanyDetailsAction);
  return (
    <form action={formAction} className="space-y-4" data-testid="company-details">
      <FormError message={state?.error} />
      <FormSuccess message={state?.ok} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Company name" name="name" required defaultValue={values.name} error={err("name")} />
        <Field label="Website" name="website" defaultValue={values.website} placeholder="e.g. www.yourshop.com" error={err("website")} />
        <Field label="Phone" name="phone" type="tel" defaultValue={values.phone} error={err("phone")} />
        <Field label="Email" name="email" type="email" defaultValue={values.email} error={err("email")} />
        <Field label="Address line 1" name="addressLine1" defaultValue={values.addressLine1} error={err("addressLine1")} />
        <Field label="Address line 2" name="addressLine2" defaultValue={values.addressLine2} error={err("addressLine2")} />
        <Field label="City" name="city" defaultValue={values.city} error={err("city")} />
        <Field label="State / province" name="state" defaultValue={values.state} error={err("state")} />
        <Field label="Postal code" name="postalCode" defaultValue={values.postalCode} error={err("postalCode")} />
        <Field label="Country" name="country" defaultValue={values.country} error={err("country")} />
      </div>
      <p className="text-sm text-steel">Printed at the top of quotes, purchase orders and packing slips.</p>
      <div className="w-64"><SubmitButton pending={pending}>Save changes</SubmitButton></div>
    </form>
  );
}

/** Time zone and the WorkingMan Shop footer. */
export function ShopPreferencesForm({
  values, timeZones, footerPreview,
}: { values: CompanyValues; timeZones: { value: string; label: string }[]; footerPreview: string }) {
  const { state, formAction, pending, err } = useSave(saveShopPreferencesAction);
  return (
    <form action={formAction} className="space-y-4" data-testid="shop-preferences">
      <FormError message={state?.error} />
      <FormSuccess message={state?.ok} />
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <SelectField label="Time zone" name="timeZone" defaultValue={values.timeZone} options={timeZones} error={err("timeZone")} />
          <span className="text-xs text-steel">Decides when a job counts as late and what “this month” means on the dashboard.</span>
        </div>
        <label className="flex items-start gap-3 rounded-md border-2 border-safety p-3">
          <input type="checkbox" name="showWorkingManFooter" defaultChecked={values.showWorkingManFooter} className="mt-1 h-5 w-5" />
          <span>
            <span className="font-medium">Show the WorkingMan Shop footer on printed forms</span>
            <span className="block text-sm text-steel">
              Adds “{footerPreview}” to the bottom of quotes, travelers and packing slips. Shops that keep this footer
              on will qualify for a discount on their subscription.
            </span>
          </span>
        </label>
      </div>
      <div className="w-64"><SubmitButton pending={pending}>Save preferences</SubmitButton></div>
    </form>
  );
}

/** The pricing method and markups new quote lines start with. */
export function PricingDefaultsForm({ values }: { values: CompanyValues }) {
  const { state, formAction, pending, err } = useSave(savePricingDefaultsAction);
  return (
    <form action={formAction} className="space-y-4" data-testid="pricing-defaults">
      <FormError message={state?.error} />
      <FormSuccess message={state?.ok} />
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="sm:col-span-3 sm:max-w-xl">
          <SelectField
            label="Pricing method"
            name="defaultPricingMethod"
            defaultValue={values.defaultPricingMethod}
            options={[
              { value: "BILLING_RATE", label: "Billing rate: in-house work at the work center's billing rate" },
              { value: "COST_PLUS", label: "Cost + markup: labor, burden and machine cost plus markup" },
            ]}
            error={err("defaultPricingMethod")}
          />
        </div>
        {MARKUP_DEFAULTS.map(([name, label]) => (
          <Field key={name} label={`Markup on ${label} (%)`} name={name} inputMode="decimal" defaultValue={values[name]} error={err(name)} />
        ))}
      </div>
      <p className="text-sm text-steel">
        Markup is added on cost: 25% markup on $100 is $125 (a 20% margin). Each quote line&apos;s pricing worksheet can change them.
      </p>
      <div className="w-64"><SubmitButton pending={pending}>Save pricing defaults</SubmitButton></div>
    </form>
  );
}

export function LogoForm({ logoUrl }: { logoUrl: string | null }) {
  const [state, action, pending] = useActionState(uploadLogoAction, undefined);
  return (
    <div className="space-y-3">
      {logoUrl ? (
        <div className="flex items-center gap-4">
          {/* eslint-disable-next-line @next/next/no-img-element -- served from our own route, sized by CSS */}
          <img src={logoUrl} alt="Company logo" className="max-h-16 max-w-48 rounded border border-steel-light bg-white p-1" data-testid="logo-preview" />
          <ActionButton action={removeLogoAction} tone="danger" confirmText="Remove the logo?">Remove logo</ActionButton>
        </div>
      ) : (
        <div className="flex h-16 w-48 items-center justify-center rounded border border-dashed border-steel-light text-sm text-steel">No logo yet</div>
      )}
      <form action={action} className="flex flex-wrap items-end gap-3">
        <FormError message={state?.error} />
        <FormSuccess message={state?.ok} />
        <label className="block space-y-1">
          <span className="text-sm font-medium">Upload a logo (PNG, JPEG or WebP, up to 512 KB)</span>
          <input type="file" name="logo" accept="image/png,image/jpeg,image/webp" className="block text-sm" />
        </label>
        <div className="w-36"><SubmitButton pending={pending}>Upload logo</SubmitButton></div>
      </form>
    </div>
  );
}
