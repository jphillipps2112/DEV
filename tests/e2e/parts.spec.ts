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
  await expect(form.getByLabel("Customer")).toHaveValue(/.+/); // pre-selected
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
  await expect(page.getByText("This customer already has that part number and revision.")).toBeVisible();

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
