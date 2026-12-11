import { expect, test } from "@playwright/test";
import { formWith, goMenu, signUpCompany } from "./helpers";

/** A date a few days ahead (inside the 14-day preview whatever the time zone), as typed and as shown. */
function daysAhead(n: number) {
  const d = new Date(Date.now() + n * 86_400_000);
  const typed = d.toISOString().slice(0, 10);
  const at = new Date(`${typed}T00:00:00Z`);
  const shown = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" }).format(at);
  return { typed, shown };
}

test("shop calendar with a holiday; a machine with its own week, its own date and infinite scheduling", async ({ browser }) => {
  const { page } = await signUpCompany(browser);
  const holiday = daysAhead(5);
  const rebuild = daysAhead(7);

  // Shop calendar: Friday is a short day; one holiday.
  await goMenu(page, "Setup", "Shop calendar");
  await expect(page.getByRole("heading", { name: "Shop calendar" })).toBeVisible();
  await expect(page.getByTestId("weekly-total")).toHaveText("40 hours a week.");
  const week = page.getByTestId("week-form");
  await week.getByLabel("Friday").fill("6");
  await week.getByRole("button", { name: "Save weekly hours" }).click();
  await expect(week.getByRole("status")).toHaveText("Weekly hours saved.");
  await expect(page.getByTestId("weekly-total")).toHaveText("38 hours a week.");

  const day = page.getByTestId("day-form");
  await day.getByLabel("Date").fill(holiday.typed);
  await day.getByLabel("Note").fill("Plant holiday");
  await day.getByRole("button", { name: "Add to the calendar" }).click();
  await expect(page.getByTestId("day-change-row")).toHaveCount(1);
  await expect(page.getByTestId("day-change-row")).toContainText("Plant holiday");
  const holidayRow = page.getByTestId("availability-row").filter({ hasText: holiday.shown });
  await expect(holidayRow).toContainText("Closed");
  await expect(holidayRow).toContainText("Shop holiday / special day · Plant holiday");

  // A machine: infinite, its own seven-day week, and a rebuild day.
  await page.goto("/work-centers");
  const add = formWith(page, "Add work center");
  await add.getByLabel("Work center name").fill("Mill");
  await add.getByLabel("Standard rate ($/h)").fill("95");
  await add.getByRole("button", { name: "Add work center" }).click();
  const row = page.getByTestId("work-center-row").filter({ hasText: "Mill" });
  await expect(row).toContainText("Finite");
  await row.getByRole("link", { name: "Edit" }).click();
  const edit = formWith(page, "Save changes");
  await edit.getByLabel(/^Infinite/).check();
  await edit.getByRole("button", { name: "Save changes" }).click();
  await expect(edit.getByRole("status")).toHaveText("Saved.");
  await page.goto("/work-centers");
  await expect(page.getByTestId("work-center-row").filter({ hasText: "Mill" })).toContainText("Infinite");
  await page.getByTestId("work-center-row").filter({ hasText: "Mill" }).getByRole("link", { name: "Edit" }).click();

  const cal = page.getByTestId("wc-calendar");
  await expect(cal.getByTestId("week-source")).toContainText("Uses the shop calendar");
  const own = cal.getByTestId("week-form");
  for (const d of ["Saturday", "Sunday"]) await own.getByLabel(d).fill("5");
  await own.getByRole("button", { name: "Give this machine its own week" }).click();
  await expect(cal.getByTestId("week-source")).toContainText("Uses its own weekly hours");
  // The shop holiday still wins over the machine's own week.
  await expect(cal.getByTestId("availability-row").filter({ hasText: holiday.shown })).toContainText("Closed");

  const wcDay = cal.getByTestId("day-form");
  await wcDay.getByLabel("Date").fill(rebuild.typed);
  await wcDay.getByLabel("Hours available").fill("4");
  await wcDay.getByLabel("Note").fill("Spindle rebuild");
  await wcDay.getByRole("button", { name: "Add to this machine" }).click();
  const rebuildRow = cal.getByTestId("availability-row").filter({ hasText: rebuild.shown });
  await expect(rebuildRow).toContainText("4");
  await expect(rebuildRow).toContainText("This machine's date · Spindle rebuild");

  await cal.getByRole("button", { name: "Use the shop calendar's week instead" }).click();
  await expect(cal.getByTestId("week-source")).toContainText("Uses the shop calendar");
});
