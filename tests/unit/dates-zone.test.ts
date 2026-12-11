import { expect, it } from "vitest";
import { dateToZonedInput, zonedInputToDate } from "@/lib/dates";
it("tz", () => {
  expect(zonedInputToDate("2026-12-11T08:00", "America/New_York")!.toISOString()).toBe("2026-12-11T13:00:00.000Z");
  expect(zonedInputToDate("2026-07-01T08:00", "America/New_York")!.toISOString()).toBe("2026-07-01T12:00:00.000Z");
  expect(dateToZonedInput(new Date("2026-12-11T13:00:00Z"), "America/New_York")).toBe("2026-12-11T08:00");
  expect(zonedInputToDate("bad", "UTC")).toBeNull();
});
