import { expect, test } from "@playwright/test";
import { formWith, goMenu, signUpCompany } from "./helpers";

test("product classes: a Setup list, picked on the part, shown and filtered on the parts list", async ({ browser }) => {
  const { page } = await signUpCompany(browser);

  // Setup → Product classes: add two, rename one in place
  await goMenu(page, "Setup", "Product classes");
  await expect(page.getByRole("heading", { name: "Product classes" })).toBeVisible();
  const add = page.getByTestId("add-product-class");
  for (const name of ["Brackets", "Fitings"]) {
    await add.getByLabel("New product class").fill(name);
    await add.getByRole("button", { name: "Add class" }).click();
    await expect(page.getByTestId("product-class-row").filter({ has: page.locator(`input[value="${name}"]`) })).toHaveCount(1);
  }
  const fittings = page.getByLabel("Name of Fitings");
  await fittings.fill("Fittings");
  await fittings.press("Enter");
  await expect(page.getByTestId("product-class-row").nth(1).getByRole("status")).toHaveText("Saved.");

  // A new part picks one; the part page and the parts list show it
  await page.goto("/parts/new");
  const form = formWith(page, "Create part");
  await expect(form.getByLabel("Material")).toHaveCount(0); // replaced by product class
  await form.getByLabel("Part number").fill("BRK-100");
  await form.getByLabel("Description").fill("Mounting bracket");
  await form.getByLabel("Product class").selectOption({ label: "Brackets" });
  await form.getByRole("button", { name: "Create part" }).click();
  await expect(page.getByRole("heading", { name: "BRK-100" })).toBeVisible();
  await expect(page.getByTestId("part-class")).toHaveText("Brackets");

  await page.goto("/parts/new");
  const f2 = formWith(page, "Create part");
  await f2.getByLabel("Part number").fill("FT-200");
  await f2.getByLabel("Description").fill("Elbow fitting");
  await f2.getByLabel("Product class").selectOption({ label: "Fittings" });
  await f2.getByRole("button", { name: "Create part" }).click();
  await expect(page.getByRole("heading", { name: "FT-200" })).toBeVisible();

  await goMenu(page, "Engineering", "Parts");
  await expect(page.getByTestId("part-row")).toHaveCount(2);
  await expect(page.getByTestId("part-row").filter({ hasText: "BRK-100" })).toContainText("Brackets");
  await page.getByRole("search").getByLabel("Product class").selectOption({ label: "Fittings" });
  await page.getByRole("button", { name: "Search" }).click();
  await expect(page.getByTestId("part-row")).toHaveCount(1);
  await expect(page.getByTestId("part-row")).toContainText("FT-200");
  if (process.env.SHOT) {
    await page.waitForLoadState("networkidle");
    await page.screenshot({ path: `${process.env.SHOT}/parts-by-class.png`, fullPage: true });
  }

  // Switching a class off: it stays on its parts but isn't offered for new ones
  await goMenu(page, "Setup", "Product classes");
  const row = page.getByTestId("product-class-row").filter({ has: page.locator('input[value="Brackets"]') });
  await expect(row).toContainText("1"); // one part
  await row.getByRole("button", { name: "Stop using" }).click();
  await expect(row).toContainText("Not offered");
  await page.goto("/parts/new");
  await expect(formWith(page, "Create part").getByLabel("Product class").locator("option")).toHaveText(["No class", "Fittings"]);
});
