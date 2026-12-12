"use client";

import { ActionButton } from "@/components/action-button";
import { AddInput, AddRow, CellInput, EditableRow, LineGrid } from "@/components/line-grid";
import { addLocationAction, removeLocationAction, setDefaultLocationAction, updateLocationAction } from "../actions";

type Location = {
  id: string;
  name: string;
  line1: string | null;
  line2: string | null;
  city: string | null;
  state: string | null;
  postalCode: string | null;
  country: string | null;
  isDefault: boolean;
  contacts: number;
};

const COLUMNS = [
  { label: "Location" },
  { label: "Address line 1" },
  { label: "Address line 2" },
  { label: "City" },
  { label: "State" },
  { label: "ZIP" },
  { label: "Country" },
  { label: "Contacts", right: true },
  { label: "" },
];

const FIELDS = [
  ["line1", "Address line 1", ""],
  ["line2", "Address line 2", ""],
  ["city", "City", ""],
  ["state", "State", "w-20"],
  ["postalCode", "ZIP", "w-24"],
  ["country", "Country", "w-24"],
] as const;

/**
 * The customer's locations (ship-to addresses), edited in place. The default one is where new sales
 * orders and shipments go; each contact belongs to a location, and a quote's contact brings its address.
 */
export function LocationsGrid({ customerId, locations }: { customerId: string; locations: Location[] }) {
  return (
    <LineGrid columns={COLUMNS} testId="locations">
      {locations.map((l) => (
        <EditableRow
          key={l.id}
          testId="location-row"
          values={{
            Location: l.name, "Address line 1": l.line1, "Address line 2": l.line2, City: l.city, State: l.state, ZIP: l.postalCode,
            Country: l.country, Contacts: l.contacts,
          }}
          colSpan={COLUMNS.length}
          action={updateLocationAction.bind(null, customerId, l.id)}
          actions={
            <>
              {l.isDefault ? (
                <span className="rounded bg-blue-100 px-2 py-0.5 text-xs text-blue-900">Default</span>
              ) : (
                <ActionButton action={setDefaultLocationAction.bind(null, customerId, l.id)}>Make default</ActionButton>
              )}
              {!l.isDefault && (
                <ActionButton action={removeLocationAction.bind(null, customerId, l.id)} tone="danger" confirmText={`Remove location ${l.name}?`}>
                  Remove
                </ActionButton>
              )}
            </>
          }
          cells={
            <>
              <td className="px-2 py-1.5"><CellInput label={`Location name for ${l.name}`} name="name" defaultValue={l.name} /></td>
              {FIELDS.map(([f, label, w]) => (
                <td key={f} className="px-2 py-1.5">
                  <CellInput label={`${label} for ${l.name}`} name={f} defaultValue={l[f] ?? ""} className={w || undefined} />
                </td>
              ))}
              <td className="px-2 py-1.5 text-right tabular-nums">{l.contacts}</td>
            </>
          }
        />
      ))}
      <AddRow
        action={addLocationAction.bind(null, customerId)}
        button="Add location"
        testId="add-location"
        note="A plant, warehouse or dock the customer ships to. Contacts are then put at a location."
        cells={() => (
          <>
            <td className="px-2 py-1.5"><AddInput label="New location name" name="name" placeholder="e.g. Plant 2" /></td>
            {FIELDS.map(([f, label, w]) => (
              <td key={f} className="px-2 py-1.5"><AddInput label={`New ${label.toLowerCase()}`} name={f} className={w || undefined} /></td>
            ))}
            <td />
          </>
        )}
      />
    </LineGrid>
  );
}
