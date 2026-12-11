import { expect, test } from "@playwright/test";
import { addUserAndLogIn, buildWonQuote, formWith, setUpShop, signUpCompany, goMenu } from "./helpers";

test("turn a won quote into a job, adjust its routing and print the traveler", async ({ browser }) => {
  const { page } = await signUpCompany(browser);
  await setUpShop(page);
  await buildWonQuote(page);

  // Create the job from the quote
  const convert = formWith(page, "Create sales order");
  await convert.getByLabel("Customer PO").fill("PO-778");
  await convert.getByLabel("Order quantity for VB-1 Rev A").fill("10");
  await convert.getByLabel("Promise date for VB-1 Rev A").fill("2099-01-15");
  await convert.getByRole("button", { name: "Create sales order" }).click();
  // Lands on the new sales order; its job is listed under the line
  await expect(page.getByRole("heading", { name: /SO-1001/ })).toBeVisible();
  await page.getByTestId("so-line-jobs").getByRole("link", { name: "J-1001" }).click();
  await expect(page.getByRole("heading", { name: /J-1001/ })).toBeVisible();
  await expect(page.getByText("$58.56 each · $585.60")).toBeVisible();

  const steps = page.getByTestId("job-step-row");
  await expect(steps).toHaveCount(3);
  await expect(steps.nth(0)).toContainText("Mill");
  await expect(steps.nth(2)).toContainText("Outside");
  await expect(steps.nth(2).getByLabel("Vendor")).toHaveValue("Plating Co");

  // Add an inspection step, then a heat-treat outside step, then remove the latter
  const add = formWith(page, "Add step");
  await add.getByLabel("Work center", { exact: true }).selectOption({ label: "Deburr" });
  await add.getByLabel("Step description").fill("Final inspect");
  await add.getByRole("button", { name: "Add step" }).click();
  await expect(steps).toHaveCount(4);
  await expect(steps.nth(3).getByLabel("Step description")).toHaveValue("Final inspect");
  const add2 = formWith(page, "Add step");
  await add2.getByLabel("Outside service").check();
  await add2.getByLabel("Service", { exact: true }).fill("Heat treat");
  await add2.getByRole("button", { name: "Add step" }).click();
  await expect(steps).toHaveCount(5);
  await expect(formWith(page, "Add step").getByLabel("In-house work center")).toBeChecked();
  await steps.nth(4).getByRole("button", { name: "Remove" }).click();
  await expect(steps).toHaveCount(4);

  // Change the due date
  const details = page.getByTestId("job-header").filter({ visible: true });
  await details.getByLabel("Due date").fill("2099-02-01");
  await details.getByLabel("Due date").press("Enter");
  await expect(details.getByRole("status")).toHaveText("Saved.");

  // Edit a step in the grid: run time 6 → 7 on the mill step
  await steps.nth(0).getByLabel("Run min/pc").fill("7");
  await steps.nth(0).getByLabel("Run min/pc").press("Enter");
  await expect(steps.nth(0).getByRole("status")).toHaveText("Saved.");
  await expect(steps.nth(0).getByLabel("Run min/pc")).toHaveValue("7");
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/job.png`, fullPage: true });

  // Traveler: job number, steps, no prices
  const [traveler] = await Promise.all([
    page.context().waitForEvent("page"),
    page.getByRole("link", { name: "Print traveler" }).click(),
  ]);
  await expect(traveler.getByTestId("traveler-job")).toHaveText("J-1001");
  await expect(traveler.getByTestId("traveler-step")).toHaveCount(4);
  await expect(traveler.getByText("PO-778")).toBeVisible();
  await expect(traveler.getByText("$")).toHaveCount(0);

  // The quote links to its job; the job list shows it
  await page.getByRole("link", { name: "Q-1001" }).click();
  await expect(page.getByTestId("quote-jobs")).toContainText("J-1001 (VB-1 Rev A × 10)");
  await goMenu(page, "Production", "Jobs");
  await expect(page.getByTestId("job-row")).toHaveCount(1);
  await expect(page.getByTestId("job-row")).toContainText("Feb 1, 2099");
});

test("repeat-order job without a quote; late and cancelled jobs", async ({ browser }) => {
  const { page } = await signUpCompany(browser);
  await setUpShop(page);
  await page.goto("/jobs/new");
  const f = formWith(page, "Create job");
  await f.getByLabel("Customer", { exact: true }).selectOption({ label: "Dayton Hydraulics" });
  await f.getByLabel("Part", { exact: true }).selectOption({ label: "VB-1 Rev A — Valve body" });
  await f.getByLabel("Quantity").fill("25");
  await f.getByLabel("Unit price ($)").fill("40");
  await f.getByLabel("Due date").fill("2020-06-01");
  await f.getByRole("button", { name: "Create job" }).click();
  await expect(page.getByRole("heading", { name: /J-1001/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: /J-1001/ }).getByText("Late")).toBeVisible();

  await page.getByRole("link", { name: "← Jobs" }).click();
  await page.getByRole("link", { name: "Late" }).click();
  await expect(page.getByTestId("job-row")).toHaveCount(1);

  await page.getByRole("link", { name: "J-1001" }).click();
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Cancel job" }).click();
  await expect(page.getByRole("button", { name: "Reopen job" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Add step" })).toHaveCount(0);
});

test("shop floor sees jobs and travelers without prices, and can't change them", async ({ browser }) => {
  const { page: admin } = await signUpCompany(browser);
  await setUpShop(admin);
  await admin.goto("/jobs/new");
  const f = formWith(admin, "Create job");
  await f.getByLabel("Customer", { exact: true }).selectOption({ index: 1 });
  await f.getByLabel("Part", { exact: true }).selectOption({ index: 1 });
  await f.getByLabel("Quantity").fill("25");
  await f.getByLabel("Unit price ($)").fill("40");
  await f.getByLabel("Due date").fill("2099-06-01");
  await f.getByRole("button", { name: "Create job" }).click();
  await expect(admin.getByRole("heading", { name: /J-1001/ })).toBeVisible();

  const floor = await addUserAndLogIn(browser, admin, "SHOP_FLOOR");
  await goMenu(floor, "Production", "Jobs");
  await expect(floor.getByTestId("job-row")).toHaveCount(1);
  await expect(floor.getByTestId("job-row")).not.toContainText("$");
  await expect(floor.getByRole("link", { name: "New job" })).toHaveCount(0);
  await floor.getByRole("link", { name: "J-1001" }).click();
  await expect(floor.getByText("$")).toHaveCount(0);
  await expect(floor.getByRole("button", { name: "Cancel job" })).toHaveCount(0);
  await expect(floor.getByRole("button", { name: "Add step" })).toHaveCount(0);
  await expect(floor.getByRole("link", { name: "Print traveler" })).toBeVisible();
});

test("one company cannot open another company's job or traveler", async ({ browser }) => {
  const a = await signUpCompany(browser, "Alpha");
  const b = await signUpCompany(browser, "Bravo");
  await setUpShop(b.page);
  await b.page.goto("/jobs/new");
  const f = formWith(b.page, "Create job");
  await f.getByLabel("Customer", { exact: true }).selectOption({ index: 1 });
  await f.getByLabel("Part", { exact: true }).selectOption({ index: 1 });
  await f.getByLabel("Quantity").fill("5");
  await f.getByLabel("Unit price ($)").fill("10");
  await f.getByLabel("Due date").fill("2099-06-01");
  await f.getByRole("button", { name: "Create job" }).click();
  await expect(b.page.getByRole("heading", { name: /J-1001/ })).toBeVisible();
  const url = b.page.url();

  await a.page.goto(url);
  await expect(a.page.getByText("Job not found.")).toBeVisible();
  await a.page.goto(`${url}/print`);
  await expect(a.page.getByText("Job not found.")).toBeVisible();
  await expect(a.page.getByText("Dayton Hydraulics")).toHaveCount(0);
});
