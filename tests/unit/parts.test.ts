import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db/client";
import { createCustomer, setCustomerActive } from "@/server/services/customers";
import {
  createPart, createRevision, getPart, listParts, partLabel, setPartActive, updatePart,
} from "@/server/services/parts";
import { ForbiddenError } from "@/server/auth/permissions";
import { UserFacingError } from "@/server/services/errors";
import { makeCompany, resetDb } from "./helpers";

beforeEach(resetDb);

async function setup() {
  const a = await makeCompany();
  const cust = await createCustomer(a, { name: "Dayton Hydraulics", paymentTerms: "NET_30" });
  return { a, cust };
}

describe("parts", () => {
  it("creates, searches and edits parts", async () => {
    const { a, cust } = await setup();
    const p = await createPart(a, {
      customerId: cust.id, partNumber: " 1001-A ", revision: "B",
      description: "Valve body", material: "6061-T6 Aluminum",
    });
    expect(p).toMatchObject({ partNumber: "1001-A", revision: "B", material: "6061-T6 Aluminum" });
    expect(partLabel(p)).toBe("1001-A Rev B");
    await createPart(a, { customerId: cust.id, partNumber: "2002", description: "Shaft" });

    expect((await listParts(a, { search: "valve" })).map((x) => x.partNumber)).toEqual(["1001-A"]);
    expect((await listParts(a, { search: "dayton" }))).toHaveLength(2);
    expect((await listParts(a, { customerId: cust.id }))).toHaveLength(2);

    await updatePart(a, p.id, { customerId: cust.id, partNumber: "1001-A", revision: "B", description: "Valve body, machined" });
    expect((await getPart(a, p.id)).description).toBe("Valve body, machined");
    expect((await getPart(a, p.id)).material).toBeNull();
  });

  it("treats part number + revision as unique per customer, ignoring case", async () => {
    const { a, cust } = await setup();
    const other = await createCustomer(a, { name: "Other Co", paymentTerms: "NET_30" });
    await createPart(a, { customerId: cust.id, partNumber: "AB-1", revision: "a", description: "X" });
    await expect(
      createPart(a, { customerId: cust.id, partNumber: "ab-1", revision: "A", description: "Y" }),
    ).rejects.toThrow(UserFacingError);
    // Same number for a different customer is fine, and so is another revision
    await expect(createPart(a, { customerId: other.id, partNumber: "AB-1", revision: "A", description: "Z" })).resolves.toBeTruthy();
    await expect(createPart(a, { customerId: cust.id, partNumber: "AB-1", revision: "B", description: "X" })).resolves.toBeTruthy();
  });

  it("creates a new revision that copies details and links the revisions", async () => {
    const { a, cust } = await setup();
    const revA = await createPart(a, { customerId: cust.id, partNumber: "300", revision: "A", description: "Bracket", material: "Steel" });
    const revB = await createRevision(a, revA.id, "B");
    expect(revB).toMatchObject({ partNumber: "300", revision: "B", description: "Bracket", material: "Steel" });
    expect((await getPart(a, revA.id)).otherRevisions.map((r) => r.revision)).toEqual(["B"]);
    await expect(createRevision(a, revA.id, "B")).rejects.toThrow(UserFacingError);
  });

  it("archives parts and refuses new parts for archived customers", async () => {
    const { a, cust } = await setup();
    const p = await createPart(a, { customerId: cust.id, partNumber: "1", description: "X" });
    await setPartActive(a, p.id, false);
    expect(await listParts(a)).toHaveLength(0);
    expect(await listParts(a, { includeArchived: true })).toHaveLength(1);
    await setCustomerActive(a, cust.id, false);
    await expect(createPart(a, { customerId: cust.id, partNumber: "2", description: "Y" })).rejects.toThrow(UserFacingError);
  });

  it("validates required fields and is off limits to Shop Floor", async () => {
    const { a, cust } = await setup();
    await expect(createPart(a, { customerId: cust.id, partNumber: "", description: "X" })).rejects.toThrow();
    await expect(createPart(a, { customerId: cust.id, partNumber: "1", description: " " })).rejects.toThrow();
    await expect(createPart(a, { customerId: "", partNumber: "1", description: "X" })).rejects.toThrow();
    await expect(listParts({ ...a, role: "SHOP_FLOOR" })).rejects.toThrow(ForbiddenError);
  });
});

describe("parts data isolation", () => {
  it("a company cannot see, edit, revise or attach parts to another company's records", async () => {
    const { a } = await setup();
    const b = await makeCompany("B");
    const custB = await createCustomer(b, { name: "B Customer", paymentTerms: "NET_30" });
    const partB = await createPart(b, { customerId: custB.id, partNumber: "SECRET-1", description: "B only" });

    expect(await listParts(a, { includeArchived: true })).toHaveLength(0);
    expect(await listParts(a, { search: "SECRET" })).toHaveLength(0);
    await expect(getPart(a, partB.id)).rejects.toThrow(UserFacingError);
    await expect(updatePart(a, partB.id, { customerId: custB.id, partNumber: "X", description: "X" })).rejects.toThrow(UserFacingError);
    await expect(createRevision(a, partB.id, "Z")).rejects.toThrow(UserFacingError);
    await expect(setPartActive(a, partB.id, false)).rejects.toThrow(UserFacingError);
    // A's part cannot be attached to B's customer
    await expect(createPart(a, { customerId: custB.id, partNumber: "X", description: "X" })).rejects.toThrow(UserFacingError);
    expect(await getPart(b, partB.id)).toMatchObject({ partNumber: "SECRET-1", active: true });
  });

  it("the database refuses a part linked to another company's customer", async () => {
    const { a } = await setup();
    const b = await makeCompany("B");
    const custB = await createCustomer(b, { name: "B Customer", paymentTerms: "NET_30" });
    await expect(
      db.part.create({ data: { companyId: a.companyId, customerId: custB.id, partNumber: "X", description: "X" } }),
    ).rejects.toThrow(/foreign key/i);
  });
});
