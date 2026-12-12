"use client";

import { ActionButton } from "@/components/action-button";
import { AddInput, AddRow, AddSelect, CellHidden, CellInput, CellSelect, EditableRow, LineGrid } from "@/components/line-grid";
import { addContactAction, deleteContactAction, setPrimaryContactAction, updateContactAction } from "../actions";

type Contact = {
  id: string;
  name: string;
  title: string | null;
  email: string | null;
  phone: string | null;
  isPrimary: boolean;
  locationId: string | null;
};

export type LocationOption = { value: string; label: string };

const COLUMNS = [
  { label: "Name" }, { label: "Title" }, { label: "Email" }, { label: "Phone" }, { label: "Location" }, { label: "" },
];

/**
 * The customer's people, edited in place like every other record grid. The primary contact is the one a new
 * quote starts with; each contact works at a location, whose address their quotes use.
 */
export function ContactsGrid({ customerId, contacts, locations }: { customerId: string; contacts: Contact[]; locations: LocationOption[] }) {
  const locationOptions = [{ value: "", label: "Not set (default location)" }, ...locations];
  return (
    <LineGrid columns={COLUMNS} testId="contacts">
      {contacts.map((c) => (
        <EditableRow
          key={c.id}
          testId="contact-row"
          values={{
            Name: c.name, Title: c.title, Email: c.email, Phone: c.phone,
            Location: locations.find((l) => l.value === c.locationId)?.label ?? "Default location",
          }}
          colSpan={COLUMNS.length}
          action={updateContactAction.bind(null, customerId, c.id)}
          actions={
            <>
              {c.isPrimary ? (
                <span className="rounded bg-blue-100 px-2 py-0.5 text-xs text-blue-900">Primary</span>
              ) : (
                <ActionButton action={setPrimaryContactAction.bind(null, customerId, c.id)}>Make primary</ActionButton>
              )}
              <ActionButton action={deleteContactAction.bind(null, customerId, c.id)} tone="danger" confirmText={`Delete contact ${c.name}?`}>
                Delete
              </ActionButton>
            </>
          }
          cells={
            <>
              <td className="px-2 py-1.5">
                <CellInput label={`Name of ${c.name}`} name="name" defaultValue={c.name} />
                <CellHidden name="isPrimary" value={c.isPrimary ? "on" : ""} />
              </td>
              <td className="px-2 py-1.5"><CellInput label={`Title of ${c.name}`} name="title" defaultValue={c.title ?? ""} /></td>
              <td className="px-2 py-1.5"><CellInput label={`Email of ${c.name}`} name="email" type="email" defaultValue={c.email ?? ""} /></td>
              <td className="px-2 py-1.5"><CellInput label={`Phone of ${c.name}`} name="phone" type="tel" defaultValue={c.phone ?? ""} className="w-36" /></td>
              <td className="px-2 py-1.5" data-testid="contact-location">
                <CellSelect label={`Location of ${c.name}`} name="locationId" defaultValue={c.locationId ?? ""} options={locationOptions} className="min-w-40" />
              </td>
            </>
          }
        />
      ))}
      {contacts.length === 0 && (
        <tbody><tr><td colSpan={COLUMNS.length} className="px-3 py-2 text-sm text-slate-600">No contacts yet.</td></tr></tbody>
      )}
      <AddRow
        action={addContactAction.bind(null, customerId)}
        button="Add contact"
        testId="add-contact"
        note={contacts.length === 0 ? "The first contact becomes the primary one." : undefined}
        cells={() => (
          <>
            <td className="px-2 py-1.5">
              <AddInput label="New contact name" name="name" placeholder="Name" />
            </td>
            <td className="px-2 py-1.5"><AddInput label="New contact title" name="title" placeholder="e.g. Buyer" /></td>
            <td className="px-2 py-1.5"><AddInput label="New contact email" name="email" type="email" /></td>
            <td className="px-2 py-1.5"><AddInput label="New contact phone" name="phone" type="tel" className="w-36" /></td>
            <td className="px-2 py-1.5">
              <AddSelect label="New contact location" name="locationId" defaultValue={locations[0]?.value ?? ""} options={locationOptions} className="min-w-40" />
            </td>
          </>
        )}
      />
    </LineGrid>
  );
}
