import { beforeEach, describe, expect, it } from "vitest";
import { addMember, changeRole, listMembers, removeMember } from "@/server/services/members";
import { ForbiddenError } from "@/server/auth/permissions";
import { UserFacingError } from "@/server/services/errors";
import { makeCompany, resetDb } from "./helpers";

const pw = "starting password 1";
beforeEach(resetDb);

describe("members", () => {
  it("admin can add, re-role and remove users", async () => {
    const a = await makeCompany();
    const m = await addMember(a, {
      name: "Olga", email: " Olga@Shop.com ", role: "SHOP_FLOOR", password: pw,
    });
    let list = await listMembers(a);
    expect(list.find((x) => x.id === m.id)).toMatchObject({ email: "olga@shop.com", role: "SHOP_FLOOR" });
    await changeRole(a, m.id, "OFFICE");
    list = await listMembers(a);
    expect(list.find((x) => x.id === m.id)?.role).toBe("OFFICE");
    await removeMember(a, m.id);
    expect(await listMembers(a)).toHaveLength(1);
  });

  it("non-admins cannot manage users", async () => {
    const a = await makeCompany();
    const office = { ...a, role: "OFFICE" as const };
    const floor = { ...a, role: "SHOP_FLOOR" as const };
    await expect(listMembers(office)).rejects.toThrow(ForbiddenError);
    await expect(
      addMember(floor, { name: "X", email: "x@x.com", role: "ADMIN", password: pw }),
    ).rejects.toThrow(ForbiddenError);
  });

  it("keeps at least one admin and stops admins removing themselves", async () => {
    const a = await makeCompany();
    const [me] = await listMembers(a);
    await expect(changeRole(a, me.id, "OFFICE")).rejects.toThrow(UserFacingError);
    await expect(removeMember(a, me.id)).rejects.toThrow(UserFacingError);
  });

  it("rejects duplicate emails and weak passwords", async () => {
    const a = await makeCompany();
    await addMember(a, { name: "Olga", email: "olga@shop.com", role: "OFFICE", password: pw });
    await expect(
      addMember(a, { name: "Olga 2", email: "OLGA@shop.com", role: "OFFICE", password: pw }),
    ).rejects.toThrow(UserFacingError);
    await expect(
      addMember(a, { name: "Short", email: "s@shop.com", role: "OFFICE", password: "short" }),
    ).rejects.toThrow();
  });
});
