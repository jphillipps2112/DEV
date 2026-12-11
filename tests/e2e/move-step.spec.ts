import { expect, test } from "@playwright/test";
import { formWith, signUpCompany } from "./helpers";

test("a turning step moves from Lathe 1 to Lathe 2; only its listed alternates are offered", async ({ browser }) => {
  const { page } = await signUpCompany(browser);
  await page.goto("/work-centers");
  // Lathe 2 can take Lathe 1's work; the mill has no alternates.
  for (const [name, rate, alternate] of [["Lathe 2", "90", ""], ["Lathe 1", "80", "Lathe 2"], ["Vertical Mill", "95", ""]]) {
    const f = formWith(page, "Add work center");
    await f.getByLabel("Work center name").fill(name);
    await f.getByLabel("Standard rate ($/h)").fill(rate);
    if (alternate) await f.getByTestId("wc-alternates").getByLabel(alternate, { exact: true }).check();
    await f.getByRole("button", { name: "Add work center" }).click();
    await expect(page.getByTestId("work-center-row").filter({ hasText: name })).toHaveCount(1);
  }
  await page.goto("/customers/new");
  const c = formWith(page, "Create customer");
  await c.getByLabel("Customer name").fill("Dayton Hydraulics");
  await c.getByRole("button", { name: "Create customer" }).click();
  await expect(page.getByRole("heading", { name: "Dayton Hydraulics" })).toBeVisible();

  // A quick job with a turning step and a milling step
  await page.goto("/jobs/new");
  const j = formWith(page, "Create job");
  await j.getByLabel("Customer", { exact: true }).selectOption({ label: "Dayton Hydraulics" });
  await page.getByLabel("Quick job (no part record)").check();
  await j.getByLabel("What is being made").fill("Shaft");
  await j.getByLabel("Quantity").fill("10");
  await j.getByLabel("Unit price ($)").fill("5");
  await j.getByLabel("Due date").fill("2099-03-01");
  await j.getByRole("button", { name: "Create job" }).click();
  await expect(page.getByRole("heading", { name: /J-1001/ })).toBeVisible();
  for (const wc of ["Lathe 1", "Vertical Mill"]) {
    const add = formWith(page, "Add step");
    await add.getByLabel("Work center", { exact: true }).selectOption({ label: wc });
    await add.getByRole("button", { name: "Add step" }).click();
    await expect(page.getByTestId("job-step-row").filter({ hasText: wc })).toHaveCount(1);
  }
  const rows = page.getByTestId("job-step-row");

  // Lathe 1 offers only Lathe 2; the mill (no alternates) offers nothing
  const move = rows.nth(0).getByTestId("move-step");
  await expect(move.getByLabel("Move to alternate").locator("option:not([disabled])")).toHaveText(["Lathe 2"]);
  await expect(rows.nth(1).getByTestId("move-step")).toHaveCount(0);
  await move.getByLabel("Move to alternate").selectOption({ label: "Lathe 2" });
  await move.getByRole("button", { name: "Move" }).click();
  await expect(rows.nth(0)).toContainText("Lathe 2");
  // One direction: Lathe 1 isn't listed on Lathe 2, so nothing is offered back.
  await expect(rows.nth(0).getByTestId("move-step")).toHaveCount(0);
});
