import { expect, test } from "@playwright/test";
import { formWith, goMenu, setUpShop, signUpCompany } from "./helpers";

test("miscellaneous charges: set up, two on a quote line, printed on the quote and the order acknowledgment", async ({ browser }) => {
  const { page } = await signUpCompany(browser);
  await setUpShop(page);

  // Company list
  await goMenu(page, "Setup", "Miscellaneous charges");
  for (const [name, amount] of [["One-time tooling", "250"], ["Handling fee", "35"]]) {
    const add = page.getByTestId("add-misc-charge");
    await add.getByLabel("New charge").fill(name);
    await add.getByLabel("Usual amount ($)").fill(amount);
    await add.getByRole("button", { name: "Add charge" }).click();
    await expect(add.getByRole("status")).toHaveText(`${name} added.`);
  }
  await expect(page.getByTestId("misc-charge-row")).toHaveCount(2);

  // A quote with one line, priced at 10 pieces, and two charges
  await page.goto("/quotes/new");
  await formWith(page, "Start quote").getByLabel("Customer").selectOption({ label: "Dayton Hydraulics" });
  await formWith(page, "Start quote").getByRole("button", { name: "Start quote" }).click();
  await expect(page.getByRole("heading", { name: /Q-1001/ })).toBeVisible();
  const addLine = formWith(page, "Add part");
  await addLine.getByLabel("Part", { exact: true }).selectOption({ label: "VB-1 Rev A — Valve body" });
  await addLine.getByRole("button", { name: "Add part" }).click();
  const line = page.getByTestId("quote-line");
  const op = formWith(page, "Add step");
  await op.getByLabel("Work center").selectOption({ label: "Mill ($95.00/h)" });
  await op.getByLabel("Setup hours").fill("1");
  await op.getByLabel("Run min/pc").fill("6");
  await op.getByRole("button", { name: "Add step" }).click();
  await expect(line.getByTestId("operation-row")).toHaveCount(1);
  const qty = formWith(page, "Add quantity");
  await qty.getByLabel("Add quantity").fill("10");
  await qty.getByRole("button", { name: "Add quantity" }).click();
  await expect(line.getByTestId("price-row")).toContainText("$23.75");

  const charges = line.getByTestId("line-charges");
  await charges.getByLabel("Add a charge").selectOption({ label: "One-time tooling ($250.00)" });
  await charges.getByRole("button", { name: "Add charge" }).click();
  await expect(charges.getByTestId("charge-row")).toHaveCount(1);
  await charges.getByLabel("Add a charge").selectOption({ label: "Handling fee ($35.00)" });
  await charges.getByLabel("Amount ($)").fill("40");
  await charges.getByRole("button", { name: "Add charge" }).click();
  await expect(charges.getByTestId("charge-row")).toHaveCount(2);
  await expect(charges.getByTestId("charges-total")).toContainText("$290.00");

  // Printed under the part
  const [print] = await Promise.all([page.waitForEvent("popup"), page.getByRole("link", { name: "Print / PDF" }).click()]);
  await expect(print.getByTestId("print-charge-row")).toHaveCount(2);
  await expect(print.getByTestId("print-charge-row").first()).toContainText("One-time tooling");
  await expect(print.getByTestId("print-charge-row").first()).toContainText("$250.00");
  await print.close();

  // Won → sales order: the charges come along and print on the acknowledgment
  await page.getByRole("button", { name: "Mark as sent" }).click();
  await expect(page.getByText(/is sent and locked/)).toBeVisible();
  await page.getByRole("button", { name: "Mark won" }).click();
  const convert = formWith(page, "Create sales order");
  await convert.getByLabel("Order quantity for VB-1 Rev A").fill("10");
  await convert.getByLabel("Promise date for VB-1 Rev A").fill("2099-01-15");
  await convert.getByRole("button", { name: "Create sales order" }).click();
  await expect(page.getByRole("heading", { name: /SO-1001/ })).toBeVisible();
  await expect(page.getByTestId("so-line-total")).toContainText("$527.50");
  await expect(page.getByTestId("so-line-total")).toContainText("$237.50 + charges $290.00");
  await expect(page.getByTestId("so-total")).toContainText("$527.50");
  const [ack] = await Promise.all([page.waitForEvent("popup"), page.getByRole("link", { name: "Print acknowledgment" }).click()]);
  await expect(ack.getByTestId("print-charge-row")).toHaveCount(2);
  await expect(ack.getByTestId("print-charge-row").nth(1)).toContainText("Handling fee");
  await expect(ack.getByTestId("print-charge-row").nth(1)).toContainText("$40.00");
  await ack.close();

  // Change a charge on the order
  await page.getByTestId("so-line").getByRole("button", { name: "Jobs & charges" }).click();
  const soCharges = page.getByTestId("so-line").getByTestId("line-charges");
  const handling = soCharges.getByTestId("charge-row").nth(1);
  await handling.getByLabel("Amount for Handling fee").fill("45");
  await handling.getByRole("button", { name: "Save" }).click();
  await expect(page.getByTestId("so-total")).toContainText("$532.50");
});
