import { expect, test, type Page } from "@playwright/test";
import { formWith, setUpShop, signUpCompany } from "./helpers";

const visible = (page: Page, testId: string) => page.getByTestId(testId).filter({ visible: true });

async function newPart(page: Page, p: { number: string; desc: string; purchased?: { stock: string; cost: string } }) {
  await page.goto("/parts/new");
  const form = formWith(page, "Create part");
  if (p.purchased) {
    await form.getByLabel(/^Purchased/).check();
    await form.getByLabel("Stock unit").selectOption(p.purchased.stock);
    await form.getByLabel(/^Cost per/).fill(p.purchased.cost);
  } else {
    await form.getByLabel("Customer", { exact: true }).selectOption({ label: "No customer (shop's own part)" });
  }
  await form.getByLabel("Part number").fill(p.number);
  await form.getByLabel("Description").fill(p.desc);
  await form.getByRole("button", { name: "Create part" }).click();
  await expect(page.getByRole("heading", { name: p.number })).toBeVisible();
}

async function addComponent(page: Page, number: string, qty: string) {
  const f = formWith(page, "Add component");
  const select = f.getByLabel("Component");
  const value = await select.locator("option", { hasText: new RegExp(`^${number} —`) }).getAttribute("value");
  await select.selectOption(value!);
  await f.getByLabel(/^Qty per/).fill(qty);
  await f.getByRole("button", { name: "Add component" }).click();
  await expect(visible(page, "bom-row").filter({ hasText: number })).toHaveCount(1);
}

async function addStep(page: Page, workCenter: string) {
  const before = await visible(page, "routing-row").count();
  const step = formWith(page, "Add step");
  await step.getByLabel("Work center", { exact: true }).selectOption({ label: workCenter });
  await step.getByLabel("Setup hours").fill("1");
  await step.getByLabel("Run min/pc").fill("6");
  await step.getByRole("button", { name: "Add step" }).click();
  await expect(visible(page, "routing-row")).toHaveCount(before + 1);
}

async function startJob(page: Page, mode: "One job for everything" | "Main job + sub-jobs") {
  await page.goto("/jobs/new");
  const f = formWith(page, "Create job");
  await f.getByLabel("Customer", { exact: true }).selectOption({ label: "Dayton Hydraulics" });
  const part = f.getByLabel("Part", { exact: true });
  const value = await part.locator("option", { hasText: /^PART-A/ }).getAttribute("value");
  await part.selectOption(value!);
  await expect(f.getByText("This part is an assembly")).toBeVisible();
  await f.getByLabel(new RegExp(`^${mode.replace("+", "\\+")}`)).check();
  await f.getByLabel("Quantity").fill("10");
  await f.getByLabel("Unit price ($)").fill("150");
  await f.getByLabel("Due date").fill("2099-03-01");
  await f.getByRole("button", { name: "Create job" }).click();
}

test("assembly jobs: main job with sub-jobs, or one job for everything", async ({ browser }) => {
  const { page } = await signUpCompany(browser);
  await setUpShop(page); // work centers Mill ($95) and Deburr ($40); customer Dayton Hydraulics

  await newPart(page, { number: "SH-10", desc: "10 ga sheet", purchased: { stock: "sheet", cost: "120" } });
  await newPart(page, { number: "PART-B", desc: "Shaft" });
  await addStep(page, "Mill");
  await newPart(page, { number: "PART-C", desc: "Bracket" });
  await addComponent(page, "SH-10", "0.25");
  await addStep(page, "Mill");
  await newPart(page, { number: "PART-A", desc: "Assembly" });
  await addComponent(page, "PART-B", "1");
  await addComponent(page, "PART-C", "2");
  await addStep(page, "Deburr");

  // Main job + sub-jobs
  await startJob(page, "Main job + sub-jobs");
  await expect(page.getByRole("heading", { name: /J-1001/ })).toBeVisible();
  await expect(visible(page, "sub-job-row")).toHaveCount(2);
  await expect(visible(page, "sub-job-row").first()).toContainText("J-1001-01");
  await expect(visible(page, "sub-job-row").nth(1)).toContainText("PART-C");
  await expect(visible(page, "job-material-row").first()).toContainText("Made on J-1001-01");
  await expect(visible(page, "planned-cost")).toBeVisible();
  await expect(visible(page, "planned-rollup")).toContainText("With sub-jobs");

  await visible(page, "sub-job-row").nth(1).getByRole("link", { name: "J-1001-02" }).click();
  await expect(page.getByRole("heading", { name: /J-1001-02/ })).toBeVisible();
  await expect(visible(page, "parent-job")).toHaveText("J-1001");
  await expect(page.getByText("This sub-job ships as part of J-1001.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Ship", exact: true })).toHaveCount(0);
  await expect(visible(page, "job-material-row")).toContainText("SH-10");

  // Jobs list shows the sub-jobs by their numbers
  await page.goto("/jobs");
  await expect(page.getByRole("link", { name: "J-1001-02" })).toBeVisible();

  // One job for everything
  await startJob(page, "One job for everything");
  await expect(page.getByRole("heading", { name: /J-1002/ })).toBeVisible();
  await expect(visible(page, "sub-jobs")).toHaveCount(0);
  await expect(visible(page, "job-step-row")).toHaveCount(3); // B on the mill, C on the mill, then deburr A
  await expect(visible(page, "job-step-row").nth(1)).toContainText("for PART-C ×2 per piece");
  await expect(visible(page, "job-material-row")).toHaveCount(1); // the sheet, for PART-C

  // Add a typed-in material, then remove it
  const m = formWith(page, "Add material");
  await m.getByLabel("Part", { exact: true }).selectOption({ label: "Something else (type it in)" });
  await m.getByLabel("Material", { exact: true }).fill("Loctite 242");
  await m.getByLabel("Qty per piece").fill("0.01");
  await m.getByLabel("Unit", { exact: true }).fill("bottle");
  await m.getByLabel("Unit cost ($)").fill("18");
  await m.getByRole("button", { name: "Add material" }).click();
  await expect(visible(page, "job-material-row")).toHaveCount(2);
  await expect(visible(page, "job-material-row").nth(1)).toContainText("0.1 bottle");
  // Change it in the grid: 0.02 per piece → 0.2 for the job
  const loc = visible(page, "job-material-row").nth(1);
  await loc.getByLabel("Quantity per piece (bottle)").fill("0.02");
  await loc.getByLabel("Quantity per piece (bottle)").press("Enter");
  await expect(loc).toContainText("0.2 bottle");
  await visible(page, "job-material-row").nth(1).getByRole("button", { name: "Remove" }).click();
  await expect(visible(page, "job-material-row")).toHaveCount(1);

  // Traveler lists the materials
  await page.goto(page.url() + "/print");
  await expect(page.getByTestId("traveler-materials")).toContainText("SH-10");
});
