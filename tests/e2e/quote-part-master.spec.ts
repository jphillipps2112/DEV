import { expect, test } from "@playwright/test";
import { buildWonQuote, setUpShop, signUpCompany } from "./helpers";

test("a won quote's changed routing goes back to the part master as a draft revision", async ({ browser }) => {
  const { page } = await signUpCompany(browser);
  await setUpShop(page);
  // VB-1 Rev A has no routing; the quote adds Mill, Deburr and Anodize.
  await buildWonQuote(page);
  const quoteUrl = page.url();
  const note = page.getByTestId("differs-from-part-master");
  await expect(note).toContainText("Differs from part master (3 changes)");
  await note.locator("summary").click();
  await expect(note).toContainText("Step 10 added: Mill");
  await expect(note).toContainText("Step 30 added: outside: Anodize");
  const form = note.getByTestId("update-part-master");
  await expect(form.getByLabel("New revision")).toHaveValue("B");
  await expect(form.getByLabel("What changed")).toHaveValue("From quote Q-1001");
  await form.getByRole("button", { name: "Update part master from this quote" }).click();

  // The new draft revision opens with the quote's routing; Rev A is untouched.
  await expect(page.getByRole("heading", { name: "VB-1 Rev B" })).toBeVisible();
  await expect(page.getByText(/draft/i).first()).toBeVisible();
  await expect(page.locator('input[value="Anodize"]')).toHaveCount(1);

  await page.goto(quoteUrl);
  await expect(page.getByTestId("sent-to-part-master")).toContainText("Sent to the part master as VB-1 Rev B (draft)");
  await expect(page.getByTestId("update-part-master")).toHaveCount(0);
});
