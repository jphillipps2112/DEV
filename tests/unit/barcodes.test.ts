import { beforeEach, describe, expect, it } from "vitest";
import { barcodeText, canEncode, codeFromName, parseScan } from "@/lib/barcodes";
import { createWorkCenter, getWorkCenter, listWorkCenters, updateWorkCenter } from "@/server/services/work-centers";
import { makeCompany, resetDb } from "./helpers";

describe("barcode text", () => {
  it("writes and reads back every kind of code", () => {
    const codes = [
      barcodeText.job("J-1001-01"),
      barcodeText.step("J-1001-01", 20, "VF2"),
      barcodeText.workCenter("VF2"),
      barcodeText.badge("1234"),
      barcodeText.part("BRK-100", "B"),
      barcodeText.part("ODD*PART", ""),
      barcodeText.lot("HEAT 5"),
      barcodeText.bin("Rack 1"),
    ];
    expect(codes).toEqual(["J-1001-01", "J-1001-01*20*VF2", "WC*VF2", "EMP*1234", "P*BRK-100*B", "P*ODD*PART*", "LOT*HEAT 5", "BIN*Rack 1"]);
    expect(codes.map(parseScan)).toEqual([
      { kind: "job", job: "J-1001-01" },
      { kind: "step", job: "J-1001-01", sequence: 20, workCenter: "VF2" },
      { kind: "workCenter", code: "VF2" },
      { kind: "badge", number: "1234" },
      { kind: "part", partNumber: "BRK-100", revision: "B" },
      { kind: "part", partNumber: "ODD*PART", revision: "" },
      { kind: "lot", lotNumber: "HEAT 5" },
      { kind: "bin", bin: "Rack 1" },
    ]);
  });

  it("accepts typing: lower case, spaces around, plain text", () => {
    expect(parseScan("  j-1001 ")).toEqual({ kind: "job", job: "J-1001" });
    expect(parseScan("wc*vf2")).toEqual({ kind: "workCenter", code: "vf2" });
    expect(parseScan("1234")).toEqual({ kind: "text", text: "1234" });
    expect(parseScan("J-1001*x*VF2")).toEqual({ kind: "text", text: "J-1001*x*VF2" });
  });

  it("only plain ASCII goes into a barcode; work center codes come from names", () => {
    expect(canEncode("J-1001*20*VF2")).toBe(true);
    expect(canEncode("Größe")).toBe(false);
    expect(canEncode("")).toBe(false);
    expect(codeFromName("Haas VF-2")).toBe("HAASVF2");
    expect(codeFromName("Okuma LB3000 Lathe number 1")).toBe("OKUMALB300");
    expect(codeFromName("***")).toBe("WC");
  });
});

describe("work center codes", () => {
  beforeEach(resetDb);

  it("a new work center gets a code from its name, made unique; codes can be typed or reset", async () => {
    const ctx = await makeCompany("A");
    const a = await createWorkCenter(ctx, { name: "Haas VF-2", hourlyRate: "95" });
    const b = await createWorkCenter(ctx, { name: "Haas VF2", hourlyRate: "95" });
    const c = await createWorkCenter(ctx, { name: "Lathe", hourlyRate: "80", code: "lt1" });
    expect([a.code, b.code, c.code]).toEqual(["HAASVF2", "HAASVF2-2", "LT1"]);
    await expect(updateWorkCenter(ctx, b.id, { name: "Haas VF2", hourlyRate: "95", code: "LT1" })).rejects.toThrow("already has that barcode code");
    await expect(updateWorkCenter(ctx, b.id, { name: "Haas VF2", hourlyRate: "95", code: "VF 2" })).rejects.toThrow();
    await updateWorkCenter(ctx, b.id, { name: "Haas VF2", hourlyRate: "95", code: "VF2" });
    expect((await getWorkCenter(ctx, b.id)).code).toBe("VF2");
    await updateWorkCenter(ctx, b.id, { name: "Haas VF2", hourlyRate: "95" }); // left out = keep
    expect((await getWorkCenter(ctx, b.id)).code).toBe("VF2");
    await updateWorkCenter(ctx, b.id, { name: "Haas VF2", hourlyRate: "95", code: "" }); // blank = from the name
    expect((await getWorkCenter(ctx, b.id)).code).toBe("HAASVF2-2");
    // Another company may use the same codes.
    const other = await makeCompany("B");
    expect((await createWorkCenter(other, { name: "Haas VF-2", hourlyRate: "95" })).code).toBe("HAASVF2");
    expect((await listWorkCenters(other)).map((w) => w.code)).toEqual(["HAASVF2"]);
  });
});
