import { beforeEach, describe, expect, it } from "vitest";
import { addContact, createCustomer, deleteContact, getCustomer, updateContact, updateCustomer } from "@/server/services/customers";
import {
  addLocation, defaultShipTo, listLocations, removeLocation, setDefaultLocation, updateLocation,
} from "@/server/services/customer-locations";
import {
  addFreeformLine, addQuantity, createQuote, getQuote, setQuoteContact, setQuoteStatus, updateLineCosts, updateQuoteAddress,
} from "@/server/services/quotes";
import { createSalesOrder, createSalesOrderFromQuote, getSalesOrder } from "@/server/services/sales-orders";
import { shippingCandidates } from "@/server/services/shipping";
import { tenantDb } from "@/server/db/tenant";
import { makeCompany, resetDb } from "./helpers";

beforeEach(resetDb);

async function shop() {
  const ctx = await makeCompany();
  const customer = await createCustomer(ctx, {
    name: "Dayton Hydraulics", paymentTerms: "NET_30",
    billingLine1: "1 Office Rd", billingCity: "Dayton", billingState: "OH",
    shippingLine1: "9 Dock St", shippingCity: "Kettering", shippingState: "OH", shippingPostalCode: "45429",
  });
  return { ctx, customer };
}

describe("customer locations", () => {
  it("a new customer's shipping address becomes its default location, Main (billing when there's none)", async () => {
    const { ctx, customer } = await shop();
    const locs = await listLocations(ctx, customer.id);
    expect(locs).toHaveLength(1);
    expect(locs[0]).toMatchObject({ name: "Main", isDefault: true, line1: "9 Dock St", city: "Kettering" });

    const billOnly = await createCustomer(ctx, { name: "Bill Only", paymentTerms: "NET_30", billingLine1: "2 Bill Rd", billingCity: "Troy", shippingSameAsBilling: "on" });
    expect((await listLocations(ctx, billOnly.id))[0]).toMatchObject({ name: "Main", line1: "2 Bill Rd", city: "Troy" });

    // Editing the customer leaves its ship-to locations alone
    await updateCustomer(ctx, customer.id, { name: "Dayton Hydraulics", paymentTerms: "NET_15", billingCity: "Dayton" });
    expect((await listLocations(ctx, customer.id))[0]).toMatchObject({ line1: "9 Dock St" });
  });

  it("adds, edits, changes the default and removes locations; orders and shipments ship to the default", async () => {
    const { ctx, customer } = await shop();
    const plant2 = await addLocation(ctx, customer.id, { name: "Plant 2", line1: "50 River Rd", city: "Miamisburg", state: "OH" });
    expect(plant2.isDefault).toBe(false);
    await updateLocation(ctx, plant2.id, { name: "Plant 2 (receiving)", line1: "52 River Rd", city: "Miamisburg", state: "OH" });
    await setDefaultLocation(ctx, plant2.id);
    const locs = await listLocations(ctx, customer.id);
    expect(locs.map((l) => [l.name, l.isDefault])).toEqual([["Plant 2 (receiving)", true], ["Main", false]]);

    expect(await defaultShipTo(tenantDb(ctx.companyId), customer.id)).toMatchObject({ line1: "52 River Rd", city: "Miamisburg" });
    const order = await createSalesOrder(ctx, { customerId: customer.id });
    expect(await getSalesOrder(ctx, order.id)).toMatchObject({ shipTo: { line1: "52 River Rd", city: "Miamisburg" } });
    expect((await shippingCandidates(ctx, customer.id)).shipTo).toMatchObject({ shipToLine1: "52 River Rd" });

    // The default can't go; a location with people at it can't go either
    await expect(removeLocation(ctx, plant2.id)).rejects.toThrow("default location");
    const main = locs.find((l) => l.name === "Main")!;
    const pat = await addContact(ctx, customer.id, { name: "Pat Buyer", locationId: main.id });
    await expect(removeLocation(ctx, main.id)).rejects.toThrow("1 contact works at Main");
    await updateContact(ctx, pat.id, { name: "Pat Buyer", locationId: plant2.id });
    await removeLocation(ctx, main.id);
    expect(await listLocations(ctx, customer.id)).toHaveLength(1);
  });

  it("new contacts start at the default location; a contact can be moved to another", async () => {
    const { ctx, customer } = await shop();
    const [main] = await listLocations(ctx, customer.id);
    const plant2 = await addLocation(ctx, customer.id, { name: "Plant 2", city: "Troy" });
    await addContact(ctx, customer.id, { name: "Pat" });
    await addContact(ctx, customer.id, { name: "Sam", locationId: plant2.id });
    const c = await getCustomer(ctx, customer.id);
    expect(c.contacts.map((x) => [x.name, x.location?.name])).toEqual([["Pat", main.name], ["Sam", "Plant 2"]]);
    expect(c.locations).toHaveLength(2);
  });
});

describe("quote contact and address", () => {
  it("a new quote takes the primary contact and their location's address; changing contact refills it; it can be typed over", async () => {
    const { ctx, customer } = await shop();
    const plant2 = await addLocation(ctx, customer.id, { name: "Plant 2", line1: "50 River Rd", city: "Miamisburg", state: "OH" });
    await addContact(ctx, customer.id, { name: "Pat Primary", isPrimary: "on" });
    const sam = await addContact(ctx, customer.id, { name: "Sam at Plant 2", locationId: plant2.id });

    const quote = await createQuote(ctx, customer.id);
    let q = await getQuote(ctx, quote.id);
    expect(q).toMatchObject({ contactName: "Pat Primary", addressName: "Dayton Hydraulics", addressLine1: "9 Dock St", addressCity: "Kettering" });
    expect(q.customer.contacts.map((c) => c.name)).toEqual(["Pat Primary", "Sam at Plant 2"]);

    await setQuoteContact(ctx, quote.id, sam.id);
    q = await getQuote(ctx, quote.id);
    expect(q).toMatchObject({ contactId: sam.id, contactName: "Sam at Plant 2", addressLine1: "50 River Rd", addressCity: "Miamisburg" });

    // Typed over on this quote only
    await updateQuoteAddress(ctx, quote.id, { addressName: "Dayton Hydraulics — Receiving", addressLine1: "50 River Rd, Door 3", addressCity: "Miamisburg", addressState: "OH" });
    q = await getQuote(ctx, quote.id);
    expect(q).toMatchObject({ addressName: "Dayton Hydraulics — Receiving", addressLine1: "50 River Rd, Door 3", contactName: "Sam at Plant 2" });
    expect((await listLocations(ctx, customer.id)).find((l) => l.id === plant2.id)).toMatchObject({ line1: "50 River Rd" });

    // No contact keeps the address
    await setQuoteContact(ctx, quote.id, null);
    expect(await getQuote(ctx, quote.id)).toMatchObject({ contactId: null, contactName: null, addressLine1: "50 River Rd, Door 3" });

    // Deleting a contact keeps the name on quotes that used it
    await setQuoteContact(ctx, quote.id, sam.id);
    await deleteContact(ctx, sam.id);
    expect(await getQuote(ctx, quote.id)).toMatchObject({ contactId: null, contactName: "Sam at Plant 2" });

    // Locked once sent
    await addQuantity(ctx, (await addFreeformLine(ctx, quote.id, { freeformDescription: "Bracket" })).id, { quantity: "5" });
    await setQuoteStatus(ctx, quote.id, "SENT");
    await expect(updateQuoteAddress(ctx, quote.id, { addressCity: "Elsewhere" })).rejects.toThrow("Only draft quotes");
  });

  it("a won quote's sales order ships to the quote's address", async () => {
    const { ctx, customer } = await shop();
    const quote = await createQuote(ctx, customer.id);
    await updateQuoteAddress(ctx, quote.id, { addressName: "Dayton Hydraulics", addressLine1: "77 Job Site Ln", addressCity: "Xenia", addressState: "OH" });
    const line = await addFreeformLine(ctx, quote.id, { freeformDescription: "Bracket" });
    await updateLineCosts(ctx, line.id, { materialCostPerPiece: "10", markupPercent: "0" });
    await addQuantity(ctx, line.id, { quantity: "5" });
    await setQuoteStatus(ctx, quote.id, "SENT");
    await setQuoteStatus(ctx, quote.id, "WON");
    const { order } = await createSalesOrderFromQuote(ctx, quote.id, { makeJobs: false, lines: [{ lineId: line.id, quantity: "5", dueDate: "2099-01-10" }] });
    expect(await getSalesOrder(ctx, order.id)).toMatchObject({ shipTo: { line1: "77 Job Site Ln", city: "Xenia" } });
  });
});

describe("isolation", () => {
  it("one company can't see, change or use another's locations and contacts", async () => {
    const { ctx: a, customer } = await shop();
    const b = await makeCompany("Other Shop");
    const bCustomer = await createCustomer(b, { name: "B Customer", paymentTerms: "NET_30" });
    const [aMain] = await listLocations(a, customer.id);
    const aContact = await addContact(a, customer.id, { name: "Pat" });

    expect(await listLocations(b, customer.id)).toEqual([]);
    await expect(updateLocation(b, aMain.id, { name: "Hijacked" })).rejects.toThrow("Location not found");
    await expect(setDefaultLocation(b, aMain.id)).rejects.toThrow("Location not found");
    await expect(removeLocation(b, aMain.id)).rejects.toThrow("Location not found");
    await expect(addLocation(b, customer.id, { name: "Sneaky" })).rejects.toThrow("Customer not found");
    // B can't put its contact at A's location, or A's contact on B's quote
    await expect(addContact(b, bCustomer.id, { name: "Lee", locationId: aMain.id })).rejects.toThrow("different customer");
    const bQuote = await createQuote(b, bCustomer.id);
    await expect(setQuoteContact(b, bQuote.id, aContact.id)).rejects.toThrow("isn't one of this customer's");
    // Another of A's own customers' locations is refused too
    const other = await createCustomer(a, { name: "Second", paymentTerms: "NET_30" });
    await expect(addContact(a, other.id, { name: "Kim", locationId: aMain.id })).rejects.toThrow("different customer");
    expect((await listLocations(a, customer.id))[0].name).toBe("Main");
  });
});
