"use client";

import { useActionState, useState } from "react";
import { CheckboxField, Field, FormError, FormSuccess, SelectField, SubmitButton } from "@/components/form";
import { addContactAction, deleteContactAction, updateContactAction } from "../actions";

type Contact = {
  id: string;
  name: string;
  title: string | null;
  email: string | null;
  phone: string | null;
  isPrimary: boolean;
  locationId: string | null;
  location: { id: string; name: string } | null;
};

export type LocationOption = { value: string; label: string };

function ContactFields({ c, errors, locations }: { c?: Partial<Contact>; errors?: Record<string, string>; locations: LocationOption[] }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label="Contact name" name="name" required defaultValue={c?.name ?? ""} error={errors?.name} />
      <Field label="Title" name="title" defaultValue={c?.title ?? ""} error={errors?.title} />
      <Field label="Contact email" name="email" type="email" defaultValue={c?.email ?? ""} error={errors?.email} />
      <Field label="Contact phone" name="phone" type="tel" defaultValue={c?.phone ?? ""} error={errors?.phone} />
      <SelectField label="Location" name="locationId" options={[{ value: "", label: "Not set (default location)" }, ...locations]}
        defaultValue={c ? (c.locationId ?? "") : (locations[0]?.value ?? "")} error={errors?.locationId} />
      <CheckboxField label="Primary contact" name="isPrimary" defaultChecked={c?.isPrimary ?? false} />
    </div>
  );
}

export function AddContactForm({ customerId, locations }: { customerId: string; locations: LocationOption[] }) {
  const [state, action, pending] = useActionState(addContactAction.bind(null, customerId), undefined);
  const [open, setOpen] = useState(false);
  if (!open) {
    return (
      <button onClick={() => setOpen(true)} className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm hover:bg-slate-100">
        Add contact
      </button>
    );
  }
  return (
    <form action={action} className="space-y-3 rounded-lg border border-slate-200 bg-white p-4" key={state?.ok}>
      <FormError message={state?.error} />
      <FormSuccess message={state?.ok} />
      <ContactFields errors={state?.fields} locations={locations} />
      <div className="flex max-w-xs gap-2">
        <SubmitButton pending={pending}>Save contact</SubmitButton>
      </div>
    </form>
  );
}

export function ContactRow({ customerId, contact, locations }: { customerId: string; contact: Contact; locations: LocationOption[] }) {
  const [editing, setEditing] = useState(false);
  const [state, action, pending] = useActionState(updateContactAction.bind(null, customerId, contact.id), undefined);

  if (editing && !state?.ok) {
    return (
      <li className="rounded-lg border border-slate-200 bg-white p-4">
        <form action={action} className="space-y-3">
          <FormError message={state?.error} />
          <ContactFields c={contact} errors={state?.fields} locations={locations} />
          <div className="flex items-center gap-2">
            <div className="w-40"><SubmitButton pending={pending}>Save</SubmitButton></div>
            <button type="button" onClick={() => setEditing(false)} className="px-3 py-2 text-sm">Cancel</button>
          </div>
        </form>
      </li>
    );
  }
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-4 py-3" data-testid="contact-row">
      <div className="text-sm">
        <span className="font-medium">{contact.name}</span>
        {contact.isPrimary && <span className="ml-2 rounded bg-blue-100 px-2 py-0.5 text-xs text-blue-900">Primary</span>}
        <div className="text-slate-600">
          {[contact.title, contact.email, contact.phone].filter(Boolean).join(" · ") || "No details"}
          <span className="ml-2 text-steel" data-testid="contact-location">· {contact.location ? `at ${contact.location.name}` : "no location"}</span>
        </div>
      </div>
      <div className="flex gap-2 text-sm">
        <button onClick={() => setEditing(true)} className="rounded-md px-2 py-1 text-charcoal underline decoration-steel/50 underline-offset-2 hover:bg-safety/20">Edit</button>
        <form
          action={deleteContactAction.bind(null, customerId, contact.id)}
          onSubmit={(e) => { if (!confirm(`Delete contact ${contact.name}?`)) e.preventDefault(); }}
        >
          <button className="rounded-md px-2 py-1 text-red-700 hover:bg-red-50">Delete</button>
        </form>
      </div>
    </li>
  );
}
