import sharp from "sharp";
import { beforeEach, describe, expect, it } from "vitest";
import { createCustomer } from "@/server/services/customers";
import { createPart, createRevision } from "@/server/services/parts";
import { getRecordImage, imageFor, imagesFor, removeRecordImage, setRecordImage } from "@/server/services/images";
import { createEmployee } from "@/server/services/employees";
import { ForbiddenError } from "@/server/auth/permissions";
import { UserFacingError } from "@/server/services/errors";
import { makeCompany, resetDb } from "./helpers";

beforeEach(resetDb);

const png = (w: number, h: number) =>
  sharp({ create: { width: w, height: h, channels: 3, background: "#ffc72c" } }).png().toBuffer().then((b) => new Uint8Array(b));

describe("record pictures", () => {
  it("resizes uploads to a thumbnail and a view; replacing and removing work", async () => {
    const ctx = await makeCompany();
    const part = await createPart(ctx, { partNumber: "P-1", description: "Pin" });
    await setRecordImage(ctx, "PART", part.id, await png(3000, 1500));
    const ref = await imageFor(ctx, "PART", part.id);
    expect(ref).toMatchObject({ width: 1600, height: 800 });
    expect(ref!.thumbUrl).toMatch(new RegExp(`^/api/images/parts/${part.id}\\?v=\\d+&size=thumb$`));
    const thumb = await sharp(Buffer.from((await getRecordImage(ctx, "PART", part.id, "thumb"))!)).metadata();
    expect([thumb.format, thumb.width, thumb.height]).toEqual(["webp", 240, 120]);

    await setRecordImage(ctx, "PART", part.id, await png(100, 200)); // small pictures aren't enlarged
    expect(await imageFor(ctx, "PART", part.id)).toMatchObject({ width: 100, height: 200 });
    await removeRecordImage(ctx, "PART", part.id);
    expect(await imageFor(ctx, "PART", part.id)).toBeNull();
  });

  it("refuses files that aren't pictures, and oversized ones", async () => {
    const ctx = await makeCompany();
    const c = await createCustomer(ctx, { name: "Dayton", paymentTerms: "NET_30" });
    await expect(setRecordImage(ctx, "CUSTOMER", c.id, new TextEncoder().encode("<svg></svg>"))).rejects.toThrow("PNG, JPEG or WebP");
    const fake = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]); // PNG header, junk body
    await expect(setRecordImage(ctx, "CUSTOMER", c.id, fake)).rejects.toThrow("couldn't be read");
    await expect(setRecordImage(ctx, "CUSTOMER", c.id, new Uint8Array(11 * 1024 * 1024))).rejects.toThrow("under 10 MB");
  });

  it("a new part revision starts with the old revision's picture", async () => {
    const ctx = await makeCompany();
    const a = await createPart(ctx, { partNumber: "P-1", revision: "A", description: "Pin" });
    await setRecordImage(ctx, "PART", a.id, await png(50, 50));
    const b = await createRevision(ctx, a.id, "B");
    expect(await imageFor(ctx, "PART", b.id)).toMatchObject({ width: 50 });
  });

  it("who can change them: Office for customers and parts, Admin for employees; Shop Floor only looks", async () => {
    const ctx = await makeCompany();
    const office = { ...ctx, role: "OFFICE" as const };
    const floor = { ...ctx, role: "SHOP_FLOOR" as const };
    const part = await createPart(ctx, { partNumber: "P-1", description: "Pin" });
    const emp = await createEmployee(ctx, { number: "7", name: "Pat" });
    await setRecordImage(office, "PART", part.id, await png(20, 20));
    await expect(setRecordImage(office, "EMPLOYEE", emp.id, await png(20, 20))).rejects.toThrow(ForbiddenError);
    await expect(setRecordImage(floor, "PART", part.id, await png(20, 20))).rejects.toThrow(ForbiddenError);
    await expect(removeRecordImage(floor, "PART", part.id)).rejects.toThrow(ForbiddenError);
    expect(await getRecordImage(floor, "PART", part.id, "full")).not.toBeNull();
  });

  it("another company can't see, add or remove a company's pictures", async () => {
    const a = await makeCompany("A");
    const b = await makeCompany("B");
    const part = await createPart(a, { partNumber: "P-1", description: "Pin" });
    await setRecordImage(a, "PART", part.id, await png(20, 20));
    expect(await getRecordImage(b, "PART", part.id, "full")).toBeNull();
    expect((await imagesFor(b, "PART", [part.id])).size).toBe(0);
    await expect(setRecordImage(b, "PART", part.id, await png(20, 20))).rejects.toThrow(UserFacingError);
    await expect(removeRecordImage(b, "PART", part.id)).rejects.toThrow("Record not found");
    expect(await imageFor(a, "PART", part.id)).not.toBeNull();
  });
});
