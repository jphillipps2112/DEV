import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db/client";
import {
  addContact, createCustomer, deleteContact, getCustomer, listCustomers,
  setCustomerActive, updateContact, updateCustomer,
} from "@/server/services/customers";
import { ForbiddenError } from "@/server/auth/permissions";
import { UserFacingError } from "@/server/services/errors";
import { makeCompany, resetDb } from "./helpers";

beforeEach(resetDb);

const base = { name: "Boeing Supplier Co", paymentTerms: "NET_30" as const };

describe("customers", () => {
  it("creates, lists, searches, edits and archives customers", async () => {
    const a = await makeCompany();
    const c = await createCustomer(a, {
      ...base,
      email: " Buyer@Example.com ",
      phone: "",
      billingLine1: "1 Main St",
      billingCity: "Dayton",
      billingState: "OH",
      shippingSameAsBilling: "on",
    });
    expect(c).toMatchObject({ email: "buyer@example.com", phone: null });
    // "Same as billing" puts the address on the first location, Main.
    expect(await db.customerLocation.findFirstOrThrow({ where: { customerId: c.id } })).toMatchObject({ name: "Main", isDefault: true, city: "Dayton" });

    await createCustomer(a, { name: "Acme Hydraulics", paymentTerms: "NET_15" });
    expect((await listCustomers(a)).map((x) => x.name)).toEqual(["Acme Hydraulics", "Boeing Supplier Co"]);
    expect((await listCustomers(a, { search: "hydr" })).map((x) => x.name)).toEqual(["Acme Hydraulics"]);

    await updateCustomer(a, c.id, { ...base, name: "Boeing Supplier Inc", paymentTerms: "NET_45" });
    expect(await getCustomer(a, c.id)).toMatchObject({ name: "Boeing Supplier Inc", paymentTerms: "NET_45" });

    await setCustomerActive(a, c.id, false);
    expect((await listCustomers(a)).map((x) => x.name)).toEqual(["Acme Hydraulics"]);
    expect(await listCustomers(a, { includeArchived: true })).toHaveLength(2);
  });

  it("rejects duplicate names within a company but allows them across companies", async () => {
    const a = await makeCompany("A");
    const b = await makeCompany("B");
    await createCustomer(a, base);
    await expect(createCustomer(a, base)).rejects.toThrow(UserFacingError);
    await expect(createCustomer(b, base)).resolves.toBeTruthy();
  });

  it("validates input", async () => {
    const a = await makeCompany();
    await expect(createCustomer(a, { ...base, name: " " })).rejects.toThrow();
    await expect(createCustomer(a, { ...base, email: "not-an-email" })).rejects.toThrow();
    await expect(createCustomer(a, { ...base, paymentTerms: "NET_999" as never })).rejects.toThrow();
  });

  it("is off limits to Shop Floor users", async () => {
    const a = await makeCompany();
    const floor = { ...a, role: "SHOP_FLOOR" as const };
    await expect(listCustomers(floor)).rejects.toThrow(ForbiddenError);
    await expect(createCustomer(floor, base)).rejects.toThrow(ForbiddenError);
    await expect(createCustomer({ ...a, role: "OFFICE" }, base)).resolves.toBeTruthy();
  });
});

describe("contacts", () => {
  it("keeps exactly one primary contact", async () => {
    const a = await makeCompany();
    const c = await createCustomer(a, base);
    const first = await addContact(a, c.id, { name: "Ann Buyer", isPrimary: "on" });
    const second = await addContact(a, c.id, { name: "Bill Engineer", isPrimary: "on" });
    let contacts = (await getCustomer(a, c.id)).contacts;
    expect(contacts.filter((x) => x.isPrimary).map((x) => x.id)).toEqual([second.id]);

    await updateContact(a, first.id, { name: "Ann Buyer", title: "Purchasing", isPrimary: "on" });
    contacts = (await getCustomer(a, c.id)).contacts;
    expect(contacts.filter((x) => x.isPrimary).map((x) => x.id)).toEqual([first.id]);

    await deleteContact(a, second.id);
    expect((await getCustomer(a, c.id)).contacts).toHaveLength(1);
  });
});

describe("customer data isolation", () => {
  it("a company cannot see, edit, archive or add contacts to another company's customer", async () => {
    const a = await makeCompany("A");
    const b = await makeCompany("B");
    const cb = await createCustomer(b, { ...base, name: "B's Secret Customer" });
    const contactB = await addContact(b, cb.id, { name: "B Contact" });

    expect(await listCustomers(a, { includeArchived: true })).toHaveLength(0);
    await expect(getCustomer(a, cb.id)).rejects.toThrow(UserFacingError);
    await expect(updateCustomer(a, cb.id, { ...base, name: "Hijacked" })).rejects.toThrow(UserFacingError);
    await expect(setCustomerActive(a, cb.id, false)).rejects.toThrow(UserFacingError);
    await expect(addContact(a, cb.id, { name: "Intruder" })).rejects.toThrow(UserFacingError);
    await expect(updateContact(a, contactB.id, { name: "Hijacked" })).rejects.toThrow(UserFacingError);
    await expect(deleteContact(a, contactB.id)).rejects.toThrow(UserFacingError);

    const still = await getCustomer(b, cb.id);
    expect(still).toMatchObject({ name: "B's Secret Customer", active: true });
    expect(still.contacts.map((x) => x.name)).toEqual(["B Contact"]);
  });

  it("the database itself refuses a contact linking company A to company B's customer", async () => {
    const a = await makeCompany("A");
    const b = await makeCompany("B");
    const cb = await createCustomer(b, base);
    await expect(
      db.contact.create({ data: { companyId: a.companyId, customerId: cb.id, name: "Bad link" } }),
    ).rejects.toThrow(/foreign key/i);
  });
});
