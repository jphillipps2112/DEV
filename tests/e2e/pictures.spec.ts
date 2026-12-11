import { expect, test } from "@playwright/test";
import { formWith, signUpCompany, goMenu } from "./helpers";

// A real 40×20 PNG (yellow), so the server's resize step has something to read.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAACgAAAAUCAIAAABwJOjsAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAMElEQVRIiWP4f1xnQBDDqMXHR4P6/2ji0hnNTsdHC5D/o0WmzmglcXy0WtQZ/tUiAAKUFJvq66FYAAAAAElFTkSuQmCC",
  "base64",
);

test("add a part picture, see it small, click to enlarge and again to shrink, then remove it", async ({ browser }) => {
  const { page } = await signUpCompany(browser);
  await page.goto("/parts/new");
  const form = formWith(page, "Create part");
  await form.getByLabel("Part number").fill("PIC-1");
  await form.getByLabel("Description").fill("Bracket");
  await form.getByRole("button", { name: "Create part" }).click();
  await expect(page.getByRole("heading", { name: "PIC-1" })).toBeVisible();

  await page.locator('input[type="file"]').setInputFiles({ name: "bracket.png", mimeType: "image/png", buffer: PNG });
  const thumb = page.getByRole("button", { name: /^Show larger picture/ });
  await expect(thumb).toBeVisible();
  await expect(page.getByText("Change picture")).toBeVisible();

  await thumb.click();
  const large = page.getByTestId("picture-large");
  await expect(large).toBeVisible();
  await large.click();
  await expect(large).toBeHidden();
  await thumb.click();
  await page.keyboard.press("Escape");
  await expect(large).toBeHidden();

  // The picture shows small in the parts list too
  await goMenu(page, "Engineering", "Parts");
  await expect(page.getByTestId("part-row").first().getByRole("button", { name: /^Show larger picture/ })).toBeVisible();

  await page.getByRole("link", { name: "PIC-1" }).first().click();
  await page.getByRole("button", { name: "Remove picture" }).click();
  await expect(page.getByText("Add picture")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Show larger picture/ })).toHaveCount(0);
});
