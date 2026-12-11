import { expect, test, type Page } from "@playwright/test";
import { addEmployee, addUserAndLogIn, buildWonQuote, clockOn, formWith, setUpShop, signUpCompany, goMenu, stopTime } from "./helpers";

/** Admin: a won quote turned into J-1001 for 10 pieces (Mill → Deburr → outside plating). */
async function makeJob(page: Page) {
  await setUpShop(page);
  await buildWonQuote(page);
  const convert = formWith(page, "Create sales order");
  await convert.getByLabel("Order quantity for VB-1 Rev A").fill("10");
  await convert.getByLabel("Promise date for VB-1 Rev A").fill("2099-01-15");
  await convert.getByRole("button", { name: "Create sales order" }).click();
  // Lands on the new sales order; its job is listed under the line
  await expect(page.getByRole("heading", { name: /SO-1001/ })).toBeVisible();
  await page.getByTestId("so-line-jobs").getByRole("link", { name: "J-1001" }).click();
  await expect(page.getByRole("heading", { name: /J-1001/ })).toBeVisible();
}

test("operators clock setup and production with badge + PIN; scrap, short counts and undo follow the shop rules", async ({ browser }) => {
  const { page: admin } = await signUpCompany(browser);
  await makeJob(admin); // J-1001 for 10: Mill (1.5 h setup) → Deburr (no setup) → outside Anodize
  const jobUrl = admin.url();
  await addEmployee(admin, { badge: "7", name: "Pat Diaz", pay: "20", pin: "4321", workCenters: ["Mill", "Deburr"] });
  const floor = await addUserAndLogIn(browser, admin, "SHOP_FLOOR");
  const queue = floor.getByTestId("queue-item").filter({ visible: true });

  await goMenu(floor, "Production", "Shop floor");
  await expect(queue).toHaveCount(3);
  await expect(queue.nth(1)).toContainText("Waiting on step 10 (Mill)");

  // Mill: production can't start before setup (rule 1)
  await floor.getByRole("link", { name: "Mill (1)" }).click();
  const mill = queue.first();
  await expect(mill.getByLabel(/^Production/)).toBeDisabled();
  await clockOn(mill, "7", "4321", "Setup");
  await expect(mill.getByTestId("running-entry")).toContainText("Pat Diaz · Setup · since");
  // Wrong PIN is refused when stopping
  await stopTime(mill, { pin: "1111", expectError: /Enter Pat Diaz's PIN/ });
  // One setup piece scrapped (rule 2: a reason is needed), setup complete
  await stopTime(mill, { pin: "4321", scrap: "1", expectError: /why the pieces were scrapped/ });
  await stopTime(mill, { pin: "4321", scrap: "1", reason: "Setup piece", setupComplete: true });
  await expect(mill).toContainText("Setup complete");
  await expect(mill).toContainText("1 scrap");

  // Production: 8 good, 2 scrapped (machining error), step finished short (rule 4)
  await clockOn(mill, "7", "4321", "Production");
  await stopTime(mill, { pin: "4321", good: "8", scrap: "2", reason: "Machining error", finish: true });
  await expect(floor.getByText("Nothing to work on here.")).toBeVisible();

  // Deburr expects 8 and can't report more (rule 3); the job shows it is short 2
  await floor.getByRole("link", { name: "Deburr (1)" }).click();
  const deburr = queue.first();
  await expect(deburr.getByTestId("short-badge")).toHaveText("Short 2 pcs");
  await expect(deburr.getByLabel(/^Setup/)).toHaveCount(0); // no planned setup
  await clockOn(deburr, "7", "4321", "Production");
  await stopTime(deburr, { pin: "4321", good: "9", expectError: /Step 10 has passed on 8 good pieces/ });
  await stopTime(deburr, { pin: "4321", good: "8", finish: true });
  await expect(floor.getByText("Nothing to work on here.")).toBeVisible();

  // Outside plating: count suggested from the 8 good pieces
  await floor.getByRole("link", { name: "Outside services (1)" }).click();
  await expect(queue.first().getByLabel("Good pieces")).toHaveValue("8");
  await queue.first().getByRole("button", { name: "Complete" }).click();
  await expect(floor.getByText("Nothing to work on here.")).toBeVisible();

  // Job page: progress and time, read-only for Shop Floor (no Undo, no Start/Complete)
  await floor.goto(jobUrl);
  await expect(floor.getByRole("heading", { name: /J-1001/ }).getByText("Complete")).toBeVisible();
  await expect(floor.getByTestId("short-badge").filter({ visible: true })).toHaveText("Short 2 pcs");
  const steps = floor.getByTestId("job-step-row").filter({ visible: true });
  await expect(steps.nth(0)).toContainText("Done · 8 good · 3 scrap · setup ✓ · Pat Diaz");
  await expect(floor.getByRole("button", { name: "Undo" })).toHaveCount(0);
  await expect(floor.getByRole("button", { name: "Complete" })).toHaveCount(0);
  const time = floor.getByTestId("time-entry-row").filter({ visible: true });
  await expect(time).toHaveCount(3);
  await expect(time.nth(0)).toContainText("1 · Setup piece");
  await expect(floor.getByRole("button", { name: "Correct" })).toHaveCount(0);

  // Admin can undo the last step (rule 5) and correct a time entry
  await admin.goto(jobUrl);
  const adminSteps = admin.getByTestId("job-step-row").filter({ visible: true });
  await adminSteps.nth(2).getByRole("button", { name: "Undo" }).click();
  await expect(admin.getByRole("heading", { name: /J-1001/ }).getByText("In progress")).toBeVisible();
  const row = admin.getByTestId("time-entry-row").filter({ visible: true }).nth(1);
  await row.getByRole("button", { name: "Correct" }).click();
  const fix = row.getByTestId("correct-entry");
  await fix.getByLabel("Started").fill("2099-01-02T07:00");
  await fix.getByLabel("Stopped").fill("2099-01-02T08:30");
  await fix.getByRole("button", { name: "Save correction" }).click();
  // The corrected entry now sorts last (it starts in 2099)
  const fixed = admin.getByTestId("time-entry-row").filter({ visible: true }).filter({ hasText: "corrected by" });
  await expect(fixed).toContainText("1.50");
  await expect(fixed).toContainText("Jan 2, 7:00 AM");
  await expect(fixed).toContainText("rate missing"); // Mill has no machine rate in this shop
});

test("clock-on mistakes are explained, and nothing changes", async ({ browser }) => {
  const { page } = await signUpCompany(browser);
  await makeJob(page);
  await addEmployee(page, { badge: "7", name: "Pat Diaz", pin: "4321", workCenters: ["Deburr"] });
  await goMenu(page, "Production", "Shop floor");
  await page.getByRole("link", { name: "Mill (1)" }).click();
  const card = page.getByTestId("queue-item").filter({ visible: true }).first();
  const f = card.getByTestId("clock-on-form");
  await f.getByLabel("Badge number").fill("7");
  await f.getByLabel("PIN").fill("9999");
  await f.getByRole("button", { name: "Clock on" }).click();
  await expect(f.getByRole("alert")).toContainText("don't match");
  await f.getByLabel("Badge number").fill("7");
  await f.getByLabel("PIN").fill("4321");
  await f.getByRole("button", { name: "Clock on" }).click();
  await expect(card.getByTestId("clock-on-form").getByRole("alert")).toContainText("isn't on the list of people who run Mill");
  await expect(card).toContainText("Not started");
  await expect(card.getByTestId("running-entry")).toHaveCount(0);
});
