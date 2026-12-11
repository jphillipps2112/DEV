import { expect, test } from "@playwright/test";
import { formWith, setUpShop, signUpCompany } from "./helpers";

test("start on a quote or job and add the customer there; or start on the customer page", async ({ browser }) => {
  const { page } = await signUpCompany(browser);
  await setUpShop(page); // has customer Dayton Hydraulics

  // From a new quote: add a customer, come back with it chosen
  await page.goto("/quotes/new");
  await page.getByRole("link", { name: "New customer" }).click();
  let c = formWith(page, "Create customer and start quote");
  await c.getByLabel("Customer name").fill("Springfield Pumps");
  await c.getByRole("button", { name: "Create customer and start quote" }).click();
  await expect(page).toHaveURL(/\/quotes\/new\?customer=/);
  const quoteForm = formWith(page, "Start quote");
  await expect(quoteForm.getByLabel("Customer")).toHaveValue(/.+/);
  await expect(quoteForm.getByLabel("Customer").locator("option:checked")).toHaveText("Springfield Pumps");
  await quoteForm.getByRole("button", { name: "Start quote" }).click();
  await expect(page.getByRole("heading", { name: /Q-1001/ })).toBeVisible();
  await expect(page.getByText("Springfield Pumps").first()).toBeVisible();

  // From a new job: the same round trip
  await page.goto("/jobs/new");
  await page.getByRole("link", { name: "New customer" }).click();
  c = formWith(page, "Create customer and start job");
  await c.getByLabel("Customer name").fill("Toledo Tool");
  await c.getByRole("button", { name: "Create customer and start job" }).click();
  await expect(page).toHaveURL(/\/jobs\/new\?customer=/);
  await expect(formWith(page, "Create job").getByLabel("Customer", { exact: true }).locator("option:checked")).toHaveText("Toledo Tool");

  // The new customers are in the customer list
  await page.goto("/customers");
  await expect(page.getByRole("link", { name: "Springfield Pumps" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Toledo Tool" })).toBeVisible();

  // From the customer page: start a job (quote was already there)
  await page.getByRole("link", { name: "Toledo Tool" }).click();
  await page.getByRole("link", { name: "New job", exact: true }).click();
  const f = formWith(page, "Create job");
  await expect(f.getByLabel("Customer", { exact: true }).locator("option:checked")).toHaveText("Toledo Tool");
  await f.getByLabel("Quick job (no part record)").check();
  await f.getByLabel("What is being made").fill("Fixture repair");
  await f.getByLabel("Quantity").fill("1");
  await f.getByLabel("Unit price ($)").fill("200");
  await f.getByLabel("Due date").fill("2099-03-01");
  await f.getByRole("button", { name: "Create job" }).click();
  await expect(page.getByRole("heading", { name: /J-1001/ })).toBeVisible();
  await expect(page.getByRole("link", { name: "Toledo Tool" })).toBeVisible();
});
