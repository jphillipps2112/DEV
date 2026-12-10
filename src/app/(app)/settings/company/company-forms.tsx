"use client";

import { useActionState } from "react";
import { ActionButton } from "@/components/action-button";
import { Field, FormError, FormSuccess, SelectField, SubmitButton } from "@/components/form";
import { removeLogoAction, saveCompanySettingsAction, uploadLogoAction } from "./actions";

type Values = {
  name: string; addressLine1: string; addressLine2: string; city: string; state: string; postalCode: string;
  country: string; phone: string; email: string; website: string; timeZone: string; defaultMarkupPercent: string;
  showWorkingManFooter: boolean;
};

export function CompanySettingsForm({
  values, timeZones, footerPreview,
}: { values: Values; timeZones: { value: string; label: string }[]; footerPreview: string }) {
  const [state, action, pending] = useActionState(saveCompanySettingsAction, undefined);
  const err = (k: string) => state?.fields?.[k];
  return (
    <form action={action} className="space-y-6">
      <FormError message={state?.error} />
      <FormSuccess message={state?.ok} />

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Company details</h2>
        <p className="text-sm text-steel">Printed at the top of quotes and packing slips.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2"><Field label="Company name" name="name" required defaultValue={values.name} error={err("name")} /></div>
          <Field label="Address line 1" name="addressLine1" defaultValue={values.addressLine1} error={err("addressLine1")} />
          <Field label="Address line 2" name="addressLine2" defaultValue={values.addressLine2} error={err("addressLine2")} />
          <Field label="City" name="city" defaultValue={values.city} error={err("city")} />
          <Field label="State / province" name="state" defaultValue={values.state} error={err("state")} />
          <Field label="Postal code" name="postalCode" defaultValue={values.postalCode} error={err("postalCode")} />
          <Field label="Country" name="country" defaultValue={values.country} error={err("country")} />
          <Field label="Phone" name="phone" type="tel" defaultValue={values.phone} error={err("phone")} />
          <Field label="Email" name="email" type="email" defaultValue={values.email} error={err("email")} />
          <div className="sm:col-span-2"><Field label="Website" name="website" defaultValue={values.website} placeholder="e.g. www.yourshop.com" error={err("website")} /></div>
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Shop preferences</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <SelectField label="Time zone" name="timeZone" defaultValue={values.timeZone} options={timeZones} error={err("timeZone")} />
          <Field label="Default markup on new quotes (%)" name="defaultMarkupPercent" inputMode="decimal" defaultValue={values.defaultMarkupPercent} error={err("defaultMarkupPercent")} />
        </div>
        <p className="text-sm text-steel">The time zone decides when a job counts as late and what “this month” means on the dashboard.</p>
      </section>

      <section className="space-y-2 rounded-lg border-2 border-safety bg-white p-4">
        <h2 className="text-lg font-semibold">WorkingMan Shop footer</h2>
        <label className="flex items-start gap-3">
          <input type="checkbox" name="showWorkingManFooter" defaultChecked={values.showWorkingManFooter} className="mt-1 h-5 w-5" />
          <span>
            <span className="font-medium">Show the WorkingMan Shop footer on printed forms</span>
            <span className="block text-sm text-steel">
              Adds “{footerPreview}” to the bottom of quotes, travelers and packing slips. Shops that keep this footer
              on will qualify for a discount on their subscription.
            </span>
          </span>
        </label>
      </section>

      <div className="w-40"><SubmitButton pending={pending}>Save settings</SubmitButton></div>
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
        <p className="text-sm text-steel">No logo yet.</p>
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
