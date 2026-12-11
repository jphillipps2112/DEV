import { expect, test, type Page } from "@playwright/test";
import { formWith, setUpShop, signUpCompany } from "./helpers";

const visible = (page: Page, id: string) => page.getByTestId(id).filter({ visible: true });

async function startQuote(page: Page) {
  // setUpShop ends on the customer page
  await page.getByRole("link", { name: "New quote" }).click();
  await formWith(page, "Start quote").getByRole("button", { name: "Start quote" }).click();
  await expect(page.getByRole("heading", { name: /Q-1001/ })).toBeVisible();
}

test("quick quote line → won → quick job with steps → saved as a part", async ({ browser }) => {
  const { page } = await signUpCompany(browser);
  await setUpShop(page);
  await startQuote(page);

  // A quick line: no part record, just a number, a description and a typed price
  await page.getByLabel("Quick line (no part record)").check();
  const quick = formWith(page, "Add line");
  await quick.getByLabel("Customer part number").fill("CUST-77");
  await quick.getByLabel("What is being made").fill("Bracket per sketch");
  await quick.getByRole("button", { name: "Add line" }).click();
  const line = page.getByTestId("quote-line");
  await expect(line).toHaveCount(1);
  await expect(line.getByRole("heading", { level: 3 })).toContainText("CUST-77");
  await expect(line.getByText("Quick line")).toBeVisible();
  const qty = formWith(page, "Add quantity");
  await qty.getByLabel("Add quantity").fill("50");
  await qty.getByLabel("Unit price ($)").fill("12.50");
  await qty.getByRole("button", { name: "Add quantity" }).click();
  await expect(line.getByTestId("price-row")).toHaveCount(1);
  await expect(line.getByTestId("price-row")).toContainText("$625.00");

  await page.getByRole("button", { name: "Mark as sent" }).click();
  await page.getByRole("button", { name: "Mark won" }).click();
  const convert = formWith(page, "Create sales order");
  await convert.getByLabel("Order quantity for CUST-77").fill("50");
  await convert.getByLabel("Promise date for CUST-77").fill("2099-01-15");
  await convert.getByRole("button", { name: "Create sales order" }).click();
  // Lands on the new sales order; its job is listed under the line
  await expect(page.getByRole("heading", { name: /SO-1001/ })).toBeVisible();
  await page.getByTestId("so-line-jobs").getByRole("link", { name: "J-1001" }).click();
  await expect(page.getByRole("heading", { name: /J-1001/ })).toBeVisible();
  await expect(page.getByText("Quick job")).toBeVisible();

  // Won: add the work centers on the job
  const add = formWith(page, "Add step");
  await add.getByLabel("Work center", { exact: true }).selectOption({ label: "Mill" });
  await add.getByLabel("Setup hours").fill("2");
  await add.getByLabel("Run min/pc").fill("4");
  await add.getByRole("button", { name: "Add step" }).click();
  await expect(page.getByTestId("job-step-row")).toHaveCount(1);

  // Save it as a part for repeat orders: lands on the part with the job's step as its routing
  await page.getByText("Save as a part").click();
  const save = formWith(page, "Save as part");
  await expect(save.getByLabel("Part number")).toHaveValue("CUST-77");
  await save.getByLabel("Revision").fill("A");
  await save.getByRole("button", { name: "Save as part" }).click();
  await expect(page.getByRole("heading", { name: "CUST-77 Rev A" })).toBeVisible();
  await expect(visible(page, "routing-row")).toHaveCount(1);
  await expect(visible(page, "routing-row")).toContainText("Mill");
});

test("new part from a quote: set up its routing, add it, and the routing comes along", async ({ browser }) => {
  const { page } = await signUpCompany(browser);
  await setUpShop(page);
  await startQuote(page);

  await page.getByLabel("New part", { exact: true }).check();
  await page.getByRole("link", { name: "Create a new part" }).click();
  const form = formWith(page, "Create part");
  await expect(form.getByLabel("Customer", { exact: true })).toHaveValue(/.+/); // the quote's customer
  await form.getByLabel("Part number").fill("NEW-5");
  await form.getByLabel("Description").fill("Spacer");
  await form.getByRole("button", { name: "Create part" }).click();
  await expect(page.getByRole("heading", { name: "NEW-5" })).toBeVisible();
  await expect(visible(page, "next-step")).toContainText("Q-1001");

  const step = formWith(page, "Add step");
  await step.getByLabel("Work center", { exact: true }).selectOption({ label: "Mill" });
  await step.getByLabel("Setup hours").fill("0.5");
  await step.getByLabel("Run min/pc").fill("3");
  await step.getByRole("button", { name: "Add step" }).click();
  await expect(visible(page, "routing-row")).toHaveCount(1);

  await visible(page, "next-step").getByRole("button", { name: "Add to Q-1001" }).click();
  await expect(page.getByRole("heading", { name: /Q-1001/ })).toBeVisible();
  const line = page.getByTestId("quote-line");
  await expect(line).toHaveCount(1);
  await expect(line.getByRole("heading", { level: 3 })).toContainText("NEW-5");
  await expect(line.getByTestId("operation-row")).toHaveCount(1);
  await expect(line.getByTestId("operation-row")).toContainText("Mill");
});

test("new job: quick job, and a new part started from the job screen", async ({ browser }) => {
  const { page } = await signUpCompany(browser);
  await setUpShop(page);

  // Quick job
  await page.goto("/jobs/new");
  let f = formWith(page, "Create job");
  await f.getByLabel("Customer", { exact: true }).selectOption({ label: "Dayton Hydraulics" });
  await f.getByLabel("Quick job (no part record)").check();
  await f.getByLabel("What is being made").fill("Repair: weld crack in housing");
  await f.getByLabel("Quantity").fill("1");
  await f.getByLabel("Unit price ($)").fill("350");
  await f.getByLabel("Due date").fill("2099-03-01");
  await f.getByRole("button", { name: "Create job" }).click();
  await expect(page.getByRole("heading", { name: /J-1001/ })).toBeVisible();
  await expect(page.getByText("Repair: weld crack in housing")).toBeVisible();

  // New part from the job screen, with a routing, then start the job
  await page.goto("/jobs/new");
  f = formWith(page, "Create job");
  await f.getByLabel("Customer", { exact: true }).selectOption({ label: "Dayton Hydraulics" });
  await f.getByLabel("New part", { exact: true }).check();
  await page.getByRole("link", { name: "Create a new part" }).click();
  const form = formWith(page, "Create part");
  await form.getByLabel("Part number").fill("PIN-2");
  await form.getByLabel("Description").fill("Pin");
  await form.getByRole("button", { name: "Create part" }).click();
  await expect(page.getByRole("heading", { name: "PIN-2" })).toBeVisible();
  const step = formWith(page, "Add step");
  await step.getByLabel("Work center", { exact: true }).selectOption({ label: "Deburr" });
  await step.getByRole("button", { name: "Add step" }).click();
  await expect(visible(page, "routing-row")).toHaveCount(1);
  await visible(page, "next-step").getByRole("link", { name: "Start a job for this part" }).click();

  f = formWith(page, "Create job");
  await expect(f.getByLabel("Customer", { exact: true })).toHaveValue(/.+/);
  await expect(f.getByLabel("Part", { exact: true })).toHaveValue(/.+/);
  await expect(f.getByText("The part’s routing will be copied in")).toBeVisible();
  await f.getByLabel("Quantity").fill("100");
  await f.getByLabel("Unit price ($)").fill("2");
  await f.getByLabel("Due date").fill("2099-03-01");
  await f.getByRole("button", { name: "Create job" }).click();
  await expect(page.getByRole("heading", { name: /J-1002/ })).toBeVisible();
  await expect(page.getByTestId("job-step-row")).toHaveCount(1);
  await expect(page.getByTestId("job-step-row")).toContainText("Deburr");
});
