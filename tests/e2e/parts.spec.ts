import { expect, test, type Page } from "@playwright/test";
import { formWith, signUpCompany } from "./helpers";

async function addCustomer(page: Page, name: string) {
  await page.goto("/customers/new");
  const form = formWith(page, "Create customer");
  await form.getByLabel("Customer name").fill(name);
  await form.getByRole("button", { name: "Create customer" }).click();
  await expect(page.getByRole("heading", { name })).toBeVisible();
}

test("add a part from the customer page, edit it, and start a new revision", async ({ browser }) => {
  const { page } = await signUpCompany(browser);
  await addCustomer(page, "Dayton Hydraulics");

  await page.getByRole("link", { name: "Add part" }).click();
  const form = formWith(page, "Create part");
  await expect(form.getByLabel("Customer", { exact: true })).toHaveValue(/.+/); // pre-selected
  await form.getByLabel("Part number").fill("VB-1001");
  await form.getByLabel("Revision").fill("A");
  await form.getByLabel("Description").fill("Valve body");
  await form.getByLabel("Material").fill("6061-T6 Aluminum");
  await form.getByRole("button", { name: "Create part" }).click();
  await expect(page.getByRole("heading", { name: "VB-1001 Rev A" })).toBeVisible();

  const edit = formWith(page, "Save changes");
  await edit.getByLabel("Description").fill("Valve body, anodized");
  await edit.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("status")).toHaveText("Saved.");

  const rev = formWith(page, "Create revision");
  await rev.getByLabel("New revision").fill("B");
  await rev.getByRole("button", { name: "Create revision" }).click();
  await expect(page.getByRole("heading", { name: "VB-1001 Rev B" })).toBeVisible();
  await expect(page.getByText("Other revisions: A")).toBeVisible();

  // Duplicate revision is refused with a clear message
  const rev2 = formWith(page, "Create revision");
  await rev2.getByLabel("New revision").fill("a");
  await rev2.getByRole("button", { name: "Create revision" }).click();
  await expect(page.getByText("That part number and revision already exists.")).toBeVisible();

  // Both revisions show in the parts list and on the customer page
  await page.getByRole("link", { name: "Parts", exact: true }).click();
  await page.getByLabel("Search parts").fill("dayton");
  await page.getByRole("button", { name: "Search" }).click();
  await expect(page.getByTestId("part-row")).toHaveCount(2);
  await expect(page.getByTestId("part-row").first()).toContainText("Valve body, anodized");
});

test("one company cannot open another company's part", async ({ browser }) => {
  const a = await signUpCompany(browser, "Alpha");
  const b = await signUpCompany(browser, "Bravo");
  await addCustomer(b.page, "Bravo Customer");
  await b.page.getByRole("link", { name: "Add part" }).click();
  const form = formWith(b.page, "Create part");
  await form.getByLabel("Part number").fill("SECRET-9");
  await form.getByLabel("Description").fill("Bravo only");
  await form.getByRole("button", { name: "Create part" }).click();
  await expect(b.page.getByRole("heading", { name: "SECRET-9" })).toBeVisible();

  await a.page.goto(b.page.url());
  await expect(a.page.getByText("Part not found.")).toBeVisible();
  await a.page.goto("/parts?q=SECRET");
  await expect(a.page.getByTestId("part-row")).toHaveCount(0);
});

test("purchased part with buy and stock units, and a shop part used on a job", async ({ browser }) => {
  const { page } = await signUpCompany(browser);
  await addCustomer(page, "Dayton Hydraulics");

  // Purchased bar stock: bought by the 12 ft bar, stocked in inches
  await page.goto("/parts/new");
  let form = formWith(page, "Create part");
  await form.getByLabel(/^Purchased/).check();
  await expect(form.getByLabel("Customer", { exact: true })).toHaveCount(0);
  await form.getByLabel("Part number").fill("6061-RB-1.0");
  await form.getByLabel("Description").fill("6061 round bar, 1.0 in");
  await form.getByLabel("Stock unit").selectOption("in");
  await form.getByLabel("Buy unit").selectOption("bar");
  await form.getByLabel("in per bar").fill("144");
  await form.getByLabel("Minimum order quantity").fill("2");
  await form.getByLabel("Cost per bar ($)").fill("86.50");
  await form.getByRole("button", { name: "Create part" }).click();
  await expect(page.getByRole("heading", { name: "6061-RB-1.0" })).toBeVisible();
  await expect(page.getByText("Purchased part · Bought in")).toBeVisible();
  const edit = formWith(page, "Save changes");
  await expect(edit.getByLabel("in per bar")).toHaveValue("144");
  await expect(edit.getByLabel("Cost per bar ($)")).toHaveValue("86.5");

  // A manufactured shop part with no customer
  await page.goto("/parts/new");
  form = formWith(page, "Create part");
  await form.getByLabel("Customer", { exact: true }).selectOption({ label: "No customer (shop's own part)" });
  await form.getByLabel("Part number").fill("PIN-1");
  await form.getByLabel("Description").fill("Dowel pin");
  await form.getByLabel("Standard make quantity").fill("500");
  await form.getByRole("button", { name: "Create part" }).click();
  await expect(page.getByText("Manufactured part · Shop part (no customer)")).toBeVisible();

  // Parts list filters by type
  await page.goto("/parts?type=PURCHASED");
  await expect(page.getByTestId("part-row")).toHaveCount(1);
  await expect(page.getByTestId("part-row")).toContainText("Purchased");

  // The shop part can go on a job for any customer; bought-in parts are not offered
  await page.goto("/jobs/new");
  const f = formWith(page, "Create job");
  await f.getByLabel("Customer", { exact: true }).selectOption({ label: "Dayton Hydraulics" });
  const partSelect = f.getByLabel("Part", { exact: true });
  await expect(partSelect.locator("option", { hasText: "6061-RB" })).toHaveCount(0);
  await partSelect.selectOption({ label: "PIN-1 — Dowel pin (shop part)" });
  await f.getByLabel("Quantity").fill("500");
  await f.getByLabel("Unit price ($)").fill("0.85");
  await f.getByLabel("Due date").fill("2099-06-01");
  await f.getByRole("button", { name: "Create job" }).click();
  await expect(page.getByRole("heading", { name: /J-1001/ })).toBeVisible();
});
