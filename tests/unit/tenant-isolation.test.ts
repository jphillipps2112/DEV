import { beforeEach, describe, expect, it } from "vitest";
import { tenantDb, TenantViolationError } from "@/server/db/tenant";
import { addMember, changeRole, listMembers, removeMember } from "@/server/services/members";
import { UserFacingError } from "@/server/services/errors";
import { makeCompany, resetDb } from "./helpers";

const pw = "starting password 1";

beforeEach(resetDb);

describe("tenantDb", () => {
  it("only returns the scoped company's rows", async () => {
    const a = await makeCompany("A");
    const b = await makeCompany("B");
    const rowsA = await tenantDb(a.companyId).membership.findMany();
    expect(rowsA).toHaveLength(1);
    expect(rowsA.every((r) => r.companyId === a.companyId)).toBe(true);
    expect(await tenantDb(b.companyId).membership.count()).toBe(1);
  });

  it("cannot read another company's row even by its id", async () => {
    const a = await makeCompany("A");
    const b = await makeCompany("B");
    const [rowB] = await tenantDb(b.companyId).membership.findMany();
    const scoped = tenantDb(a.companyId);
    expect(await scoped.membership.findUnique({ where: { id: rowB.id } })).toBeNull();
    await expect(
      scoped.membership.findFirst({ where: { companyId: b.companyId } }),
    ).rejects.toThrow(TenantViolationError);
  });

  it("cannot update or delete another company's row", async () => {
    const a = await makeCompany("A");
    const b = await makeCompany("B");
    const [rowB] = await tenantDb(b.companyId).membership.findMany();
    const scoped = tenantDb(a.companyId);
    await expect(
      scoped.membership.update({ where: { id: rowB.id }, data: { role: "OFFICE" } }),
    ).rejects.toThrow();
    await expect(scoped.membership.delete({ where: { id: rowB.id } })).rejects.toThrow();
    const { count } = await scoped.membership.deleteMany({ where: { id: rowB.id } });
    expect(count).toBe(0);
    const still = await tenantDb(b.companyId).membership.findUnique({ where: { id: rowB.id } });
    expect(still?.role).toBe("ADMIN");
  });

  it("refuses to write rows for another company or move rows between companies", async () => {
    const a = await makeCompany("A");
    const b = await makeCompany("B");
    const scoped = tenantDb(a.companyId);
    await expect(
      scoped.membership.create({
        data: { companyId: b.companyId, userId: b.userId, role: "OFFICE" },
      }),
    ).rejects.toThrow(TenantViolationError);
    const [rowA] = await scoped.membership.findMany();
    await expect(
      scoped.membership.update({ where: { id: rowA.id }, data: { companyId: b.companyId } }),
    ).rejects.toThrow(TenantViolationError);
  });

  it("refuses non-tenant models", async () => {
    const a = await makeCompany("A");
    const scoped = tenantDb(a.companyId) as unknown as {
      user: { findMany: () => Promise<unknown> };
    };
    await expect(scoped.user.findMany()).rejects.toThrow(TenantViolationError);
  });
});

describe("user management across companies", () => {
  it("lists only your own company's users", async () => {
    const a = await makeCompany("A");
    const b = await makeCompany("B");
    await addMember(b, { name: "Bob", email: "bob@b.com", role: "OFFICE", password: pw });
    const list = await listMembers(a);
    expect(list).toHaveLength(1);
    expect(list.map((m) => m.email)).not.toContain("bob@b.com");
  });

  it("an admin cannot change or remove another company's users", async () => {
    const a = await makeCompany("A");
    const b = await makeCompany("B");
    const bob = await addMember(b, { name: "Bob", email: "bob@b.com", role: "OFFICE", password: pw });
    await expect(changeRole(a, bob.id, "ADMIN")).rejects.toThrow(UserFacingError);
    await expect(removeMember(a, bob.id)).rejects.toThrow(UserFacingError);
    const listB = await listMembers(b);
    expect(listB.find((m) => m.email === "bob@b.com")?.role).toBe("OFFICE");
  });
});
