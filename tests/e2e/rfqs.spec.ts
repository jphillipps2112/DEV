import { expect, test, type Page } from "@playwright/test";
import { formWith, goMenu, searchAndAdd, setUpShop, signUpCompany } from "./helpers";

async function addSupplier(page: Page, name: string) {
  await page.goto("/suppliers/new");
  const s = formWith(page, "Create supplier");
  await s.getByLabel("Supplier name").fill(name);
  await s.getByLabel("Contact").fill("Lee");
  await s.getByRole("button", { name: "Create supplier" }).click();
  await expect(page.getByRole("heading", { name })).toBeVisible();
}

test("RFQ: an RFQ per supplier for a job's material; prices on the lines; compare; accept one into a PO", async ({ browser }) => {
  const { page } = await signUpCompany(browser);
  await setUpShop(page);
  await page.goto("/parts/new");
  const f = formWith(page, "Create part");
  await f.getByLabel(/^Purchased/).check();
  await f.getByLabel("Stock unit").selectOption("in");
  await f.getByLabel(/^Cost per/).fill("0.50");
  await f.getByLabel("Part number").fill("BAR-7");
  await f.getByLabel("Description").fill("Bar");
  await f.getByRole("button", { name: "Create part" }).click();
  await expect(page.getByRole("heading", { name: "BAR-7" })).toBeVisible();

  // A job needing 60 in of BAR-7 (none in stock: a job requirement).
  await page.goto("/jobs/new");
  const jf = formWith(page, "Create job");
  await jf.getByLabel("Customer", { exact: true }).selectOption({ label: "Dayton Hydraulics" });
  await jf.getByLabel("Quick job (no part record)").check();
  await jf.getByLabel("What is being made").fill("Spacer");
  await jf.getByLabel("Quantity").fill("10");
  await jf.getByLabel("Unit price ($)").fill("5");
  await jf.getByLabel("Due date").fill("2099-03-01");
  await jf.getByRole("button", { name: "Create job" }).click();
  await expect(page.getByRole("heading", { name: /J-100/ })).toBeVisible();
  await searchAndAdd(page, "BAR-7", { within: page.getByTestId("material-add"), qty: "6" });
  await expect(page.getByTestId("job-material-row").filter({ visible: true }).filter({ hasText: "BAR-7" })).toHaveCount(1);

  await addSupplier(page, "Valley Metals");
  await addSupplier(page, "Midwest Steel");
  // The supplier screen's Create RFQ starts one for that supplier.
  await page.getByRole("link", { name: "Create RFQ" }).click();
  const nf = formWith(page, "Start RFQ");
  await expect(nf.getByLabel("Supplier to ask")).toHaveValue(/.+/);
  await nf.getByLabel("Respond by").fill("2099-02-01");
  await nf.getByLabel("Notes (printed on the RFQ)").fill("Certs required");
  await nf.getByRole("button", { name: "Start RFQ" }).click();
  await expect(page.getByRole("heading", { name: /RFQ-1001/ })).toBeVisible();
  await expect(page.getByLabel("Supplier", { exact: true }).locator("option:checked")).toHaveText("Midwest Steel");

  await page.getByRole("button", { name: /^Search job requirements/ }).click();
  const dialog = page.getByTestId("requirement-search").filter({ visible: true });
  await expect(dialog.getByTestId("requirement-option")).toHaveCount(1);
  await dialog.getByLabel("Tick all shown").check();
  await dialog.getByRole("button", { name: "Add 1 to this RFQ" }).click();
  await expect(dialog).toHaveCount(0);
  const lines = page.getByTestId("rfq-line").filter({ visible: true });
  await expect(lines).toHaveCount(1);
  await expect(lines.first()).toContainText("BAR-7");
  await expect(lines.first().getByTestId("rfq-line-jobs")).toContainText("J-1001: 60 in");

  // Printable copy for the supplier.
  const href = await page.getByRole("link", { name: "Print RFQ" }).getAttribute("href");
  const print = await page.context().newPage();
  await print.goto(href!);
  await expect(print.getByTestId("print-rfq")).toHaveCount(1);
  await expect(print.getByTestId("print-rfq-to")).toHaveText("Midwest Steel");
  await expect(print.getByTestId("print-rfq-row")).toContainText("60 in");
  await expect(print.getByText("Certs required")).toBeVisible();
  await print.close();
  await page.getByRole("button", { name: "Mark as sent" }).click();
  await expect(page.getByRole("heading", { name: /RFQ-1001/ })).toContainText("Sent");

  // Ask another supplier: RFQ-1002 for Valley Metals, same line, linked.
  await page.getByRole("button", { name: "Ask another supplier" }).click();
  const ask = page.getByTestId("ask-another-supplier");
  await ask.getByLabel("Supplier to ask").selectOption({ label: "Valley Metals" });
  await ask.getByRole("button", { name: "Make RFQ" }).click();
  await expect(page.getByRole("heading", { name: /RFQ-1002/ })).toBeVisible();
  await expect(page.getByLabel("Supplier", { exact: true }).locator("option:checked")).toHaveText("Valley Metals");
  await expect(page.getByTestId("rfq-others").filter({ visible: true })).toContainText("RFQ-1001 Midwest Steel");
  await expect(lines.first().getByTestId("rfq-line-jobs")).toContainText("J-1001: 60 in");

  // Replies are typed on the lines (a draft takes them too).
  async function price(p: string, days: string, total: string) {
    const row = page.getByTestId("rfq-line").filter({ visible: true }).first();
    await row.getByLabel("Price per in ($), line 10").fill(p);
    await row.getByLabel("Price per in ($), line 10").press("Enter");
    await expect(row.getByTestId("rfq-line-total")).toHaveText(total);
    await row.getByLabel("Lead time (days), line 10").fill(days);
    await row.getByLabel("Lead time (days), line 10").press("Enter");
    await expect(page.getByTestId("rfq-header").filter({ visible: true })).toContainText(`longest lead ${days} days`);
  }
  await price("0.40", "10", "$24.00");
  await page.getByTestId("rfq-others").filter({ visible: true }).getByRole("link", { name: "RFQ-1001" }).click();
  await expect(page.getByRole("heading", { name: /RFQ-1001/ })).toBeVisible();
  await price("0.45", "5", "$27.00");

  // Compare: Valley is cheaper, Midwest faster. Accept Midwest.
  await page.getByRole("link", { name: "Compare 2 suppliers" }).click();
  await expect(page.getByRole("heading", { name: "Compare suppliers" })).toBeVisible();
  await expect(page.getByTestId("compare-column")).toHaveCount(2);
  await expect(page.getByTestId("compare-lowest")).toHaveText("$0.40/in");
  await expect(page.getByTestId("compare-fastest")).toHaveText("5 days");
  page.once("dialog", (d) => d.accept());
  await page.getByTestId("compare-accept").first().getByRole("button", { name: "Accept this RFQ" }).click();

  // The new PO opens, with the job's portion.
  await expect(page.getByRole("heading", { name: /PO-1001/ })).toBeVisible();
  await expect(page.getByTestId("po-header")).toContainText("Midwest Steel");
  const po = page.getByTestId("po-line").filter({ visible: true });
  await expect(po).toHaveCount(1);
  await expect(po.first().getByTestId("po-line-jobs")).toContainText("For J-1001: 60 in");

  await goMenu(page, "Purchasing", "RFQs");
  await expect(page.getByText("No RFQs here.")).toBeVisible(); // open ones only by default
  await page.getByLabel("Status", { exact: true }).selectOption("ALL");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await expect(page.getByTestId("rfq-row").filter({ hasText: "RFQ-1001" })).toContainText("Accepted");
  await expect(page.getByTestId("rfq-row").filter({ hasText: "RFQ-1002" })).toContainText("Not chosen");
  await page.getByRole("link", { name: "RFQ-1001" }).click();
  await expect(page.getByTestId("rfq-pos").filter({ visible: true })).toContainText("PO-1001");
});
