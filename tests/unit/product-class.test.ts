import { beforeEach, describe, expect, it } from "vitest";
import {
  createProductClass, listProductClasses, setProductClassActive, updateProductClass,
} from "@/server/services/product-classes";
import { createPart, createRevision, getPart, listParts, updatePart } from "@/server/services/parts";
import { ForbiddenError } from "@/server/auth/permissions";
import { UserFacingError } from "@/server/services/errors";
import { makeCompany, resetDb } from "./helpers";
import { tenantDb } from "@/server/db/tenant";

beforeEach(resetDb);

describe("product classes", () => {
  it("are a company list: added, renamed, switched off and on; names unique ignoring case", async () => {
    const ctx = await makeCompany("A");
    const office = { ...ctx, role: "OFFICE" as const };
    const fittings = await createProductClass(office, { name: " Fittings ", description: "Hydraulic fittings" });
    await createProductClass(ctx, { name: "Brackets" });
    await expect(createProductClass(ctx, { name: "brackets" })).rejects.toThrow(UserFacingError);
    await expect(createProductClass(ctx, { name: "" })).rejects.toThrow();
    await updateProductClass(ctx, fittings.id, { name: "Hydraulic fittings" });
    await expect(updateProductClass(ctx, fittings.id, { name: "BRACKETS" })).rejects.toThrow(UserFacingError);
    expect((await listProductClasses(ctx)).map((c) => c.name)).toEqual(["Brackets", "Hydraulic fittings"]);

    await setProductClassActive(ctx, fittings.id, false);
    expect((await listProductClasses(ctx)).map((c) => c.name)).toEqual(["Brackets"]);
    expect((await listProductClasses(ctx, { includeInactive: true })).map((c) => [c.name, c.active])).toEqual([
      ["Brackets", true], ["Hydraulic fittings", false],
    ]);
    await expect(listProductClasses({ ...ctx, role: "SHOP_FLOOR" })).rejects.toThrow(ForbiddenError);
  });

  it("parts pick one; the parts list filters by it; a switched-off class stays on its parts but isn't offered", async () => {
    const ctx = await makeCompany("A");
    const brackets = await createProductClass(ctx, { name: "Brackets" });
    const shafts = await createProductClass(ctx, { name: "Shafts" });
    const p = await createPart(ctx, { partNumber: "BRK-1", description: "Bracket", productClassId: brackets.id });
    await createPart(ctx, { partNumber: "SH-1", description: "Shaft", productClassId: shafts.id });
    await createPart(ctx, { partNumber: "X-1", description: "No class" });
    expect((await getPart(ctx, p.id)).productClass?.name).toBe("Brackets");
    expect((await listParts(ctx, { productClassId: brackets.id })).map((x) => x.partNumber)).toEqual(["BRK-1"]);
    expect((await listProductClasses(ctx)).find((c) => c.id === brackets.id)?.partCount).toBe(1);

    await setProductClassActive(ctx, brackets.id, false);
    // Saving the part keeps its (switched-off) class; a new part can't take it
    await updatePart(ctx, p.id, { partNumber: "BRK-1", description: "Bracket, welded", productClassId: brackets.id });
    expect((await getPart(ctx, p.id)).productClassId).toBe(brackets.id);
    await expect(createPart(ctx, { partNumber: "BRK-2", description: "B", productClassId: brackets.id })).rejects.toThrow(
      "Brackets is no longer in use",
    );
    // A new revision keeps its class, even a switched-off one
    const revB = await createRevision(ctx, p.id, "B");
    expect(revB.productClassId).toBe(brackets.id);
    // Clearing it
    await updatePart(ctx, p.id, { partNumber: "BRK-1", description: "Bracket" });
    expect((await getPart(ctx, p.id)).productClassId).toBeNull();
  });

  it("another company can't see, change or use them", async () => {
    const a = await makeCompany("A");
    const b = await makeCompany("B");
    const mine = await createProductClass(a, { name: "Brackets" });
    expect(await listProductClasses(b)).toEqual([]);
    await expect(updateProductClass(b, mine.id, { name: "Stolen" })).rejects.toThrow(UserFacingError);
    await expect(setProductClassActive(b, mine.id, false)).rejects.toThrow(UserFacingError);
    await expect(createPart(b, { partNumber: "P", description: "P", productClassId: mine.id })).rejects.toThrow("Product class not found");
    // The database itself refuses a part pointing at another company's class
    await expect(
      tenantDb(b.companyId).part.create({ data: { companyId: b.companyId, partNumber: "Q", description: "Q", productClassId: mine.id } }),
    ).rejects.toThrow();
    expect((await listProductClasses(a))[0].name).toBe("Brackets");
  });
});
