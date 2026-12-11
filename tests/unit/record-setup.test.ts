import { beforeEach, describe, expect, it } from "vitest";
import {
  addSupplierContact, attentionOf, createSupplier, deleteSupplierContact, getSupplier, listSuppliers, setPrimarySupplierContact,
  updateSupplier, updateSupplierContact,
} from "@/server/services/suppliers";
import {
  addWorkCenterAlternate, alternatesFor, createWorkCenter, getWorkCenter, removeWorkCenterAlternate, setWorkCenterActive,
  setWorkCenterRate, updateWorkCenter,
} from "@/server/services/work-centers";
import { createBillingRate, workCenterRates } from "@/server/services/billing-rates";
import { getCompanySettings, updateCompanyDetails, updatePricingDefaults, updateShopPreferences } from "@/server/services/company";
import { ForbiddenError } from "@/server/auth/permissions";
import { UserFacingError } from "@/server/services/errors";
import { makeCompany, resetDb } from "./helpers";

beforeEach(resetDb);

describe("supplier contacts", () => {
  it("the new-supplier contact becomes the primary contact; more can be added, changed, made primary and deleted", async () => {
    const ctx = await makeCompany("A");
    const s = await createSupplier(ctx, { name: "Midwest Steel", contactName: "Lee" });
    let got = await getSupplier(ctx, s.id);
    expect(got.contacts.map((c) => [c.name, c.isPrimary])).toEqual([["Lee", true]]);
    expect(got.contactName).toBeNull(); // people are kept as contacts now

    const pat = await addSupplierContact(ctx, s.id, { name: "Pat", title: "Accounts", email: "AP@Steel.com" });
    expect(pat.isPrimary).toBe(false);
    await updateSupplierContact(ctx, pat.id, { name: "Pat Jones", title: "Accounts", phone: "555-0101" });
    await setPrimarySupplierContact(ctx, pat.id);
    got = await getSupplier(ctx, s.id);
    expect(got.contacts.map((c) => [c.name, c.isPrimary])).toEqual([["Pat Jones", true], ["Lee", false]]);
    expect(attentionOf(got)).toBe("Pat Jones");
    expect((await listSuppliers(ctx))[0].contacts[0].name).toBe("Pat Jones");

    // Saving the primary contact's row keeps it primary; deleting it makes the next one primary
    await updateSupplierContact(ctx, pat.id, { name: "Pat Jones" });
    expect((await getSupplier(ctx, s.id)).contacts[0].isPrimary).toBe(true);
    await deleteSupplierContact(ctx, pat.id);
    got = await getSupplier(ctx, s.id);
    expect(got.contacts.map((c) => [c.name, c.isPrimary])).toEqual([["Lee", true]]);

    // Editing the supplier doesn't touch its contacts
    await updateSupplier(ctx, s.id, { name: "Midwest Steel Co", contactName: "ignored" });
    expect((await getSupplier(ctx, s.id)).contacts.map((c) => c.name)).toEqual(["Lee"]);
  });

  it("the first contact added by hand is primary; a name is required", async () => {
    const ctx = await makeCompany("A");
    const s = await createSupplier(ctx, { name: "Heat Treat Co" });
    expect((await getSupplier(ctx, s.id)).contacts).toEqual([]);
    expect((await addSupplierContact(ctx, s.id, { name: "Ann" })).isPrimary).toBe(true);
    await expect(addSupplierContact(ctx, s.id, { name: " " })).rejects.toThrow();
    await expect(addSupplierContact(ctx, s.id, { name: "Bo", email: "not-an-email" })).rejects.toThrow();
  });

  it("old single contacts still print until contacts are added", () => {
    expect(attentionOf({ contactName: "Old Lee", contacts: [] })).toBe("Old Lee");
    expect(attentionOf({ contactName: null, contacts: [] })).toBeNull();
  });

  it("another company can't see or change them; Shop Floor can't use them", async () => {
    const a = await makeCompany("A");
    const b = await makeCompany("B");
    const s = await createSupplier(a, { name: "Midwest Steel", contactName: "Lee" });
    const lee = (await getSupplier(a, s.id)).contacts[0];
    await expect(addSupplierContact(b, s.id, { name: "Spy" })).rejects.toThrow(UserFacingError);
    await expect(updateSupplierContact(b, lee.id, { name: "Changed" })).rejects.toThrow(UserFacingError);
    await expect(setPrimarySupplierContact(b, lee.id)).rejects.toThrow(UserFacingError);
    await expect(deleteSupplierContact(b, lee.id)).rejects.toThrow(UserFacingError);
    expect((await getSupplier(a, s.id)).contacts.map((c) => c.name)).toEqual(["Lee"]);
    await expect(addSupplierContact({ ...a, role: "SHOP_FLOOR" }, s.id, { name: "X" })).rejects.toThrow(ForbiddenError);
  });
});

describe("work center page grids", () => {
  it("prices one billing rate at a time and lists alternates one at a time", async () => {
    const ctx = await makeCompany("A");
    const mill = await createWorkCenter(ctx, { name: "Mill", hourlyRate: "95" });
    const mill2 = await createWorkCenter(ctx, { name: "Mill 2", hourlyRate: "105" });
    const old = await createWorkCenter(ctx, { name: "Old mill", hourlyRate: "80" });
    await setWorkCenterActive(ctx, old.id, false);
    const rush = await createBillingRate(ctx, { name: "Rush" });

    await setWorkCenterRate(ctx, mill.id, rush.id, "140");
    expect((await workCenterRates(ctx, mill.id)).find((r) => r.id === rush.id)?.rate).toBe("140.00");
    await setWorkCenterRate(ctx, mill.id, rush.id, "");
    expect((await workCenterRates(ctx, mill.id)).find((r) => r.id === rush.id)?.rate).toBeNull();
    await expect(setWorkCenterRate(ctx, mill.id, rush.id, "lots")).rejects.toThrow(UserFacingError);

    await addWorkCenterAlternate(ctx, mill.id, mill2.id);
    await addWorkCenterAlternate(ctx, mill.id, mill2.id); // twice is fine
    expect((await alternatesFor(ctx, mill.id)).map((a) => a.name)).toEqual(["Mill 2"]);
    expect(await alternatesFor(ctx, mill2.id)).toEqual([]); // one direction
    await expect(addWorkCenterAlternate(ctx, mill.id, mill.id)).rejects.toThrow("its own alternate");
    await expect(addWorkCenterAlternate(ctx, mill.id, old.id)).rejects.toThrow("inactive");
    await expect(addWorkCenterAlternate(ctx, mill.id, "")).rejects.toThrow("Choose a machine");

    // Saving the header without alternates keeps them
    await updateWorkCenter(ctx, mill.id, { name: "Mill", hourlyRate: "96" });
    expect((await getWorkCenter(ctx, mill.id)).alternates.map((a) => a.name)).toEqual(["Mill 2"]);

    await removeWorkCenterAlternate(ctx, mill.id, mill2.id);
    expect(await alternatesFor(ctx, mill.id)).toEqual([]);
  });

  it("another company can't change them; only Admins can", async () => {
    const a = await makeCompany("A");
    const b = await makeCompany("B");
    const mill = await createWorkCenter(a, { name: "Mill", hourlyRate: "95" });
    const other = await createWorkCenter(b, { name: "B mill", hourlyRate: "95" });
    const rush = await createBillingRate(a, { name: "Rush" });
    await expect(setWorkCenterRate(b, mill.id, rush.id, "1")).rejects.toThrow(UserFacingError);
    await expect(addWorkCenterAlternate(b, mill.id, other.id)).rejects.toThrow(UserFacingError);
    await expect(addWorkCenterAlternate(a, mill.id, other.id)).rejects.toThrow(UserFacingError); // B's machine
    await expect(setWorkCenterRate({ ...a, role: "OFFICE" }, mill.id, rush.id, "1")).rejects.toThrow(ForbiddenError);
  });
});

describe("company settings sections", () => {
  it("details, preferences and pricing defaults save separately without touching each other", async () => {
    const ctx = await makeCompany("Acme");
    await updatePricingDefaults(ctx, {
      defaultPricingMethod: "COST_PLUS", defaultMarkupInHouse: "0", defaultMarkupLabor: "40", defaultMarkupBurden: "10",
      defaultMarkupMachine: "30", defaultMarkupMaterial: "15", defaultMarkupOutside: "12.5",
    });
    await updateCompanyDetails(ctx, { name: "Acme Machining", city: "Dayton" });
    await updateShopPreferences(ctx, { timeZone: "America/Chicago" }); // unticked footer box sends nothing
    expect(await getCompanySettings(ctx)).toMatchObject({
      name: "Acme Machining", city: "Dayton", timeZone: "America/Chicago", showWorkingManFooter: false,
      defaultPricingMethod: "COST_PLUS", defaultMarkupLabor: "40", defaultMarkupOutside: "12.5", defaultMarkupInHouse: "0",
    });
    await expect(updateCompanyDetails(ctx, { name: "" })).rejects.toThrow();
    await expect(updateShopPreferences({ ...ctx, role: "OFFICE" }, { timeZone: "America/Chicago" })).rejects.toThrow(ForbiddenError);
  });
});
