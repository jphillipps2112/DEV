"use client";

import { ActionButton } from "@/components/action-button";
import { AddInput, AddRow, CellHidden, CellInput, EditableRow, LineGrid } from "@/components/line-grid";
import {
  addSupplierContactAction, deleteSupplierContactAction, setPrimarySupplierContactAction, updateSupplierContactAction,
} from "../actions";

type Contact = { id: string; name: string; title: string | null; email: string | null; phone: string | null; isPrimary: boolean };

const COLUMNS = [{ label: "Name" }, { label: "Title" }, { label: "Email" }, { label: "Phone" }, { label: "" }];

/**
 * The supplier's people (salesperson, accounts, shipping…), edited in place like the customer contacts grid.
 * The primary contact is printed as "Attn:" on purchase orders.
 */
export function SupplierContactsGrid({ supplierId, contacts }: { supplierId: string; contacts: Contact[] }) {
  return (
    <LineGrid columns={COLUMNS} testId="supplier-contacts">
      {contacts.map((c) => (
        <EditableRow
          key={c.id}
          testId="supplier-contact-row"
          values={{ Name: c.name, Title: c.title, Email: c.email, Phone: c.phone }}
          colSpan={COLUMNS.length}
          action={updateSupplierContactAction.bind(null, supplierId, c.id)}
          actions={
            <>
              {c.isPrimary ? (
                <span className="rounded bg-blue-100 px-2 py-0.5 text-xs text-blue-900">Primary</span>
              ) : (
                <ActionButton action={setPrimarySupplierContactAction.bind(null, supplierId, c.id)}>Make primary</ActionButton>
              )}
              <ActionButton action={deleteSupplierContactAction.bind(null, supplierId, c.id)} tone="danger" confirmText={`Delete contact ${c.name}?`}>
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
            </>
          }
        />
      ))}
      {contacts.length === 0 && (
        <tbody><tr><td colSpan={COLUMNS.length} className="px-3 py-2 text-sm text-slate-600">No contacts yet.</td></tr></tbody>
      )}
      <AddRow
        action={addSupplierContactAction.bind(null, supplierId)}
        button="Add contact"
        testId="add-supplier-contact"
        note={contacts.length === 0 ? "The first contact becomes the primary one, printed on purchase orders." : "The primary contact is printed on purchase orders."}
        cells={() => (
          <>
            <td className="px-2 py-1.5"><AddInput label="New contact name" name="name" placeholder="Name" /></td>
            <td className="px-2 py-1.5"><AddInput label="New contact title" name="title" placeholder="e.g. Inside sales" /></td>
            <td className="px-2 py-1.5"><AddInput label="New contact email" name="email" type="email" /></td>
            <td className="px-2 py-1.5"><AddInput label="New contact phone" name="phone" type="tel" className="w-36" /></td>
          </>
        )}
      />
    </LineGrid>
  );
}
