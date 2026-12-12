import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { addEmployee, addPartToQuote, addQuoteQuantity, clockOn, formWith, goMenu, signUpCompany, stopTime, searchAndAdd } from "./helpers";

/**
 * The owner's end-to-end story, run through the real screens for several made-up shops:
 * 5 customers, 5 suppliers, 10 work centers, 10 employees → a manufactured part made from bar steel →
 * quote → won → sales order → job → job requirement for the bar → PO → receiving → time on the shop
 * floor (setup + production, scrap, corrected to realistic times by the office) → ship → job cost
 * summary. The expected costs are worked out here independently (exact, in whole cents with BigInt)
 * and compared with the report.
 *
 * Results (numbers + screenshots) go to test-reports/full-cycle/<run>/ for the owner to read.
 */

test.describe.configure({ timeout: 600_000 });

const RUN = process.env.FULL_CYCLE_RUN ?? "latest";
const OUT = path.join(process.cwd(), "test-reports", "full-cycle", RUN);

// ---------- made-up shop data ----------

const WORK_CENTERS = [
  // name, all-in rate for quotes, machine + overhead rate for actual cost
  ["Saw", "55", "12"],
  ["CNC Lathe 1", "105", "48"],
  ["CNC Lathe 2", "95", "40"],
  ["Vertical Mill 1", "110", "52"],
  ["Vertical Mill 2", "100", "45"],
  ["Horizontal Mill", "135", "70"],
  ["Surface Grinder", "90", "35"],
  ["Deburr Bench", "48", "6"],
  ["CMM Inspection", "85", "30"],
  ["Wash & Pack", "45", "5"],
] as const;

const EMPLOYEES = [
  // badge, name, $/h, PIN, work centers
  ["101", "Rosa Martinez", "24.50", "1101", ["Saw", "Deburr Bench", "Wash & Pack"]],
  ["102", "Darnell Brooks", "31.00", "1102", ["CNC Lathe 1", "CNC Lathe 2"]],
  ["103", "Mei Chen", "33.25", "1103", ["CNC Lathe 1", "CNC Lathe 2", "Vertical Mill 1"]],
  ["104", "Tom Kowalski", "29.75", "1104", ["Vertical Mill 1", "Vertical Mill 2", "Horizontal Mill"]],
  ["105", "Aisha Johnson", "27.00", "1105", ["Surface Grinder", "Vertical Mill 2"]],
  ["106", "Luis Ortega", "22.00", "1106", ["Saw", "Deburr Bench"]],
  ["107", "Hannah Weiss", "35.50", "1107", ["CMM Inspection"]],
  ["108", "Jamal Carter", "26.25", "1108", ["Wash & Pack", "Deburr Bench", "CMM Inspection"]],
  ["109", "Priya Patel", "30.00", "1109", ["Horizontal Mill", "Vertical Mill 1"]],
  ["110", "Gus Lindqvist", "28.00", "1110", ["CNC Lathe 2", "Saw"]],
] as const;

const CUSTOMERS = [
  ["Dayton Hydraulic Systems", "1200 Webster St", "Dayton", "OH"],
  ["Great Lakes Pump Co.", "45 Harbor Dr", "Erie", "PA"],
  ["Prairie Ag Equipment", "8800 County Rd 9", "Lincoln", "NE"],
  ["Bluewater Marine Drives", "310 Dockside Ave", "Mobile", "AL"],
  ["Summit Robotics", "77 Innovation Way", "Boulder", "CO"],
] as const;

const SUPPLIERS = [
  ["Midwest Bar & Tube", "Karen Fisk"],
  ["Allied Steel Service", "Ron Price"],
  ["Precision Tooling Supply", "Ed Moreno"],
  ["Tri-State Black Oxide", "Lisa Grant"],
  ["Industrial Packaging Co.", "Sam Ito"],
] as const;

/** One routing step on the part, and what happens to it on the shop floor. */
type Step = {
  wc: string;
  setupH: string; // planned setup hours (2 places)
  runMin: string; // planned run minutes per piece (2 places)
  entries: Entry[];
};
type Entry = {
  who: string; // badge
  kind: "Setup" | "Production";
  minutes: number; // actual time, set by the office's correction
  good?: number;
  scrap?: number;
  reason?: string;
  setupComplete?: boolean;
  finish?: boolean;
  over?: boolean;
};

type Scenario = {
  key: string;
  customer: number; // index into CUSTOMERS
  supplier: number;
  part: { number: string; desc: string };
  bar: { number: string; desc: string; perBar: string; costPerBar: string; inchesPerPiece: string };
  qty: number;
  burden: string;
  steps: Step[];
  outside: { service: string; vendor: string; costPc: string; lot: string };
  shipQty: number;
  final: boolean;
};

const SCENARIOS: Scenario[] = [
  {
    key: "A-shaft-50",
    customer: 0,
    supplier: 0,
    part: { number: "HS-2201", desc: "Hydraulic cylinder shaft" },
    bar: { number: "1018-CRS-125", desc: "1018 cold rolled steel, 1.25 in round, 12 ft bar", perBar: "144", costPerBar: "86.40", inchesPerPiece: "7.5" },
    qty: 50,
    burden: "28",
    steps: [
      { wc: "Saw", setupH: "0.25", runMin: "1.2", entries: [
        { who: "106", kind: "Setup", minutes: 20, setupComplete: true },
        { who: "106", kind: "Production", minutes: 70, good: 52, finish: true, over: true }, // 2 extra blanks
      ] },
      { wc: "CNC Lathe 1", setupH: "1.5", runMin: "6", entries: [
        { who: "102", kind: "Setup", minutes: 105, scrap: 1, reason: "Setup piece", setupComplete: true },
        { who: "102", kind: "Production", minutes: 300, good: 50, scrap: 1, reason: "Machining error", finish: true },
      ] },
      { wc: "Vertical Mill 1", setupH: "1", runMin: "4", entries: [
        { who: "104", kind: "Setup", minutes: 50, setupComplete: true },
        { who: "104", kind: "Production", minutes: 225, good: 49, scrap: 1, reason: "Material defect", finish: true },
      ] },
      { wc: "Deburr Bench", setupH: "0", runMin: "1.5", entries: [
        { who: "101", kind: "Production", minutes: 80, good: 49, finish: true },
      ] },
      { wc: "CMM Inspection", setupH: "0.5", runMin: "2", entries: [
        { who: "107", kind: "Setup", minutes: 30, setupComplete: true },
        { who: "107", kind: "Production", minutes: 95, good: 49, finish: true },
      ] },
    ],
    outside: { service: "Black oxide", vendor: "Tri-State Black Oxide", costPc: "0.85", lot: "45" },
    shipQty: 49,
    final: true, // one short: customer accepts 49
  },
  {
    key: "B-pin-25",
    customer: 2,
    supplier: 1,
    part: { number: "PA-7740", desc: "Hitch pivot pin" },
    bar: { number: "4140-HT-100", desc: "4140 pre-hard, 1.00 in round, 12 ft bar", perBar: "144", costPerBar: "118.08", inchesPerPiece: "4.25" },
    qty: 25,
    burden: "32.5",
    steps: [
      { wc: "Saw", setupH: "0.25", runMin: "1", entries: [
        { who: "110", kind: "Setup", minutes: 15, setupComplete: true },
        { who: "110", kind: "Production", minutes: 30, good: 25, finish: true },
      ] },
      { wc: "CNC Lathe 2", setupH: "1.25", runMin: "5.5", entries: [
        { who: "103", kind: "Setup", minutes: 90, setupComplete: true },
        { who: "103", kind: "Production", minutes: 150, good: 25, finish: true },
      ] },
      { wc: "Surface Grinder", setupH: "0.75", runMin: "3", entries: [
        { who: "105", kind: "Setup", minutes: 40, setupComplete: true },
        { who: "105", kind: "Production", minutes: 70, good: 25, finish: true },
      ] },
      { wc: "Wash & Pack", setupH: "0", runMin: "0.5", entries: [
        { who: "108", kind: "Production", minutes: 15, good: 25, finish: true },
      ] },
    ],
    outside: { service: "Heat treat to 40 HRC", vendor: "Allied Steel Service", costPc: "1.10", lot: "65" },
    shipQty: 25,
    final: false,
  },
  {
    key: "C-hub-100",
    customer: 4,
    supplier: 0,
    part: { number: "SR-3105", desc: "Actuator hub" },
    bar: { number: "6061-T6-200", desc: "6061-T6 aluminum, 2.00 in round, 12 ft bar", perBar: "144", costPerBar: "64.80", inchesPerPiece: "1.4" },
    qty: 100,
    burden: "25",
    steps: [
      { wc: "Saw", setupH: "0.25", runMin: "0.8", entries: [
        { who: "101", kind: "Setup", minutes: 15, setupComplete: true },
        { who: "101", kind: "Production", minutes: 85, good: 100, finish: true },
      ] },
      { wc: "CNC Lathe 1", setupH: "2", runMin: "3.5", entries: [
        { who: "103", kind: "Setup", minutes: 150, setupComplete: true },
        // Two operators share production across shifts (60 + 40)
        { who: "103", kind: "Production", minutes: 210, good: 60 },
        { who: "102", kind: "Production", minutes: 150, good: 40, finish: true },
      ] },
      { wc: "Horizontal Mill", setupH: "1.5", runMin: "2.75", entries: [
        { who: "109", kind: "Setup", minutes: 75, setupComplete: true },
        { who: "109", kind: "Production", minutes: 290, good: 100, finish: true },
      ] },
      { wc: "CMM Inspection", setupH: "0.25", runMin: "1", entries: [
        { who: "107", kind: "Setup", minutes: 20, setupComplete: true },
        { who: "107", kind: "Production", minutes: 110, good: 100, finish: true },
      ] },
    ],
    outside: { service: "Clear anodize", vendor: "Tri-State Black Oxide", costPc: "0.65", lot: "85" },
    shipQty: 100,
    final: false,
  },
];

// ---------- exact maths (whole cents, BigInt) ----------

const scaled = (v: string, places: number) => {
  const [i, f = ""] = v.split(".");
  return BigInt(i + f.padEnd(places, "0").slice(0, places));
};
/** a ÷ b rounded half up, for non-negative BigInts. */
const divRound = (a: bigint, b: bigint) => (a * BigInt(2) + b) / (BigInt(2) * b);
const money = (cents: bigint) => {
  const neg = cents < BigInt(0);
  const c = neg ? -cents : cents;
  const s = `${c / BigInt(100)}.${String(c % BigInt(100)).padStart(2, "0")}`;
  return `${neg ? "-" : ""}$${s.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}`;
};

function expectedCosts(s: Scenario) {
  const pay = new Map(EMPLOYEES.map((e) => [e[0] as string, e[2] as string]));
  const wc = new Map(WORK_CENTERS.map((w) => [w[0] as string, { rate: w[1] as string, machine: w[2] as string }]));
  const qty = BigInt(s.qty);
  // Estimate per step: (setup h + run min × qty ÷ 60) × all-in rate; summed exactly, rounded once.
  // In units of 1/600000 of a cent: setupH(×100) × 60 × rate(¢) × 100 + runMin(×100) × qty × rate(¢) × 100
  let estNum = BigInt(0);
  const D = BigInt(100 * 60 * 100); // setup ×100, minutes→hours ×60, run ×100
  for (const st of s.steps) {
    const rate = scaled(wc.get(st.wc)!.rate, 2);
    estNum += (scaled(st.setupH, 2) * BigInt(60) + scaled(st.runMin, 2) * qty) * rate * BigInt(100);
  }
  const inHouseEstimate = divRound(estNum, D);
  // Actual per entry, each rounded to the cent (as stored): labor = h × pay × (1 + burden%), machine = h × rate
  let labor = BigInt(0);
  let machine = BigInt(0);
  let minutes = 0;
  const burden = scaled(s.burden, 2); // e.g. 28.00 → 2800
  for (const st of s.steps)
    for (const e of st.entries) {
      minutes += e.minutes;
      const m = BigInt(e.minutes);
      // hours = minutes ÷ 60, stored to 4 places: round(m × 10000 ÷ 60)
      const h4 = divRound(m * BigInt(10000), BigInt(60));
      labor += divRound(h4 * scaled(pay.get(e.who)!, 2) * (BigInt(10000) + burden), BigInt(10000) * BigInt(10000));
      machine += divRound(h4 * scaled(wc.get(st.wc)!.machine, 2), BigInt(10000));
    }
  const outside = scaled(s.outside.costPc, 2) * qty + scaled(s.outside.lot, 2);
  // Outside actual = what was received on its PO line: the PO price per piece is cost/pc + lot ÷ qty (4 places).
  const outsidePrice4 = divRound(scaled(s.outside.costPc, 4) * qty + scaled(s.outside.lot, 4), qty);
  const outsideActual = divRound(outsidePrice4 * qty, BigInt(100));
  // Material: inches per piece × qty × (cost per bar ÷ inches per bar); actual = what was received for the job
  const material = divRound(scaled(s.bar.inchesPerPiece, 4) * qty * scaled(s.bar.costPerBar, 2), scaled(s.bar.perBar, 0) * BigInt(10000));
  return { inHouseEstimate, labor, machine, actualInHouse: labor + machine, outside, outsideActual, material, hours: minutes / 60 };
}

// ---------- helpers ----------

async function addWorkCenters(page: Page) {
  await page.goto("/work-centers");
  for (const [name, rate, machine] of WORK_CENTERS) {
    const f = formWith(page, "Add work center");
    await f.getByLabel("Work center name").fill(name);
    await f.getByLabel("Standard rate ($/h)").fill(rate);
    await f.getByLabel("Machine and overhead rate ($/h)").fill(machine);
    await f.getByRole("button", { name: "Add work center" }).click();
    await expect(page.getByRole("status")).toContainText(`${name} added`);
  }
  await expect(page.getByTestId("work-center-row")).toHaveCount(10);
}

async function addCustomers(page: Page) {
  for (const [name, line1, city, state] of CUSTOMERS) {
    await page.goto("/customers/new");
    const c = formWith(page, "Create customer");
    await c.getByLabel("Customer name").fill(name);
    await c.getByLabel("Address line 1").first().fill(line1);
    await c.getByLabel("City").first().fill(city);
    await c.getByLabel("State / province").first().fill(state);
    await c.getByRole("button", { name: "Create customer" }).click();
    await expect(page.getByRole("heading", { name })).toBeVisible();
  }
}

async function addSuppliers(page: Page) {
  for (const [name, contact] of SUPPLIERS) {
    await page.goto("/suppliers/new");
    const s = formWith(page, "Create supplier");
    await s.getByLabel("Supplier name").fill(name);
    await s.getByLabel("Contact").fill(contact);
    await s.getByRole("button", { name: "Create supplier" }).click();
    await expect(page.getByRole("heading", { name })).toBeVisible();
  }
}

const shot = async (page: Page, dir: string, name: string) => {
  await page.screenshot({ path: path.join(dir, `${name}.png`), fullPage: true });
};

for (const s of SCENARIOS) {
  test(`full cycle ${s.key}: quote → order → job → buy bar → receive → shop floor time → ship → job cost`, async ({ browser }) => {
    const dir = path.join(OUT, s.key);
    mkdirSync(dir, { recursive: true });
    const log: string[] = [];
    const note = (m: string) => log.push(`${new Date().toISOString().slice(11, 19)} ${m}`);
    const { page } = await signUpCompany(browser, `Overnight ${s.key}`);
    const customer = CUSTOMERS[s.customer][0];
    const supplier = SUPPLIERS[s.supplier][0];

    // --- Setup: work centers, customers, suppliers, burden, employees ---
    await addWorkCenters(page);
    note("10 work centers added");
    await addCustomers(page);
    note("5 customers added");
    await addSuppliers(page);
    note("5 suppliers added");
    await goMenu(page, "Setup", "Pay classes & burden");
    const b = page.getByTestId("burden-form");
    await b.getByLabel("Labor burden %").fill(s.burden);
    await b.getByRole("button", { name: "Save" }).click();
    await expect(b.getByText("Saved.")).toBeVisible();
    for (const [badge, name, pay, pin, wcs] of EMPLOYEES) {
      await addEmployee(page, { badge, name, pay, pin, workCenters: [...wcs] });
    }
    await expect(page.getByTestId("employee-row")).toHaveCount(10);
    note(`10 employees added; labor burden ${s.burden}%`);

    // --- Bar stock (purchased, bought by the bar, stocked in inches) ---
    await page.goto("/parts/new");
    const bf = formWith(page, "Create part");
    await bf.getByLabel(/^Purchased/).check();
    await bf.getByLabel("Stock unit").selectOption("in");
    await bf.getByLabel("Buy unit").selectOption("bar");
    await bf.getByLabel("in per bar").fill(s.bar.perBar);
    await bf.getByLabel(/^Cost per/).fill(s.bar.costPerBar);
    await bf.getByLabel("Part number").fill(s.bar.number);
    await bf.getByLabel("Description").fill(s.bar.desc);
    await bf.getByRole("button", { name: "Create part" }).click();
    await expect(page.getByRole("heading", { name: s.bar.number })).toBeVisible();
    note(`bar stock ${s.bar.number} created at $${s.bar.costPerBar} per ${s.bar.perBar} in bar`);

    // --- The manufactured part for the customer, with routing and BOM ---
    await page.goto("/customers");
    await page.getByRole("link", { name: customer }).click();
    await page.getByRole("link", { name: "Add part" }).click();
    const pf = formWith(page, "Create part");
    await pf.getByLabel("Part number").fill(s.part.number);
    await pf.getByLabel("Revision").fill("A");
    await pf.getByLabel("Description").fill(s.part.desc);
    await pf.getByRole("button", { name: "Create part" }).click();
    await expect(page.getByRole("heading", { name: `${s.part.number} Rev A` })).toBeVisible();
    for (const st of s.steps) {
      const f = formWith(page, "Add step");
      await f.getByLabel("Work center", { exact: true }).selectOption({ label: st.wc });
      await f.getByLabel("Setup hours").fill(st.setupH);
      await f.getByLabel("Run min/pc").fill(st.runMin);
      await f.getByRole("button", { name: "Add step" }).click();
    }
    const out = formWith(page, "Add step");
    await out.getByLabel("Outside service").check();
    await out.getByLabel("Service", { exact: true }).fill(s.outside.service);
    await out.getByLabel("Vendor").fill(s.outside.vendor);
    await out.getByLabel("Cost/pc ($)").fill(s.outside.costPc);
    await out.getByLabel("Lot charge ($)").fill(s.outside.lot);
    await out.getByRole("button", { name: "Add step" }).click();
    await expect(page.getByTestId("routing-row").filter({ visible: true })).toHaveCount(s.steps.length + 1);
    await searchAndAdd(page, s.bar.number, { button: "Add material", qty: s.bar.inchesPerPiece });
    const bomRow = page.getByTestId("bom-row").filter({ visible: true });
    await expect(bomRow).toHaveCount(1);
    await bomRow.getByLabel("Used at step").selectOption({ label: "Step 10 · Saw" });
    await expect(bomRow.getByText("Saved.")).toBeVisible();
    await shot(page, dir, "01-part");
    note(`part ${s.part.number} Rev A: ${s.steps.length} in-house steps + ${s.outside.service}; BOM ${s.bar.inchesPerPiece} in of ${s.bar.number} at the saw`);

    // --- Quote → sent → won ---
    await page.goto("/customers");
    await page.getByRole("link", { name: customer }).click();
    await page.getByRole("link", { name: "New quote" }).click();
    await formWith(page, "Start quote").getByRole("button", { name: "Start quote" }).click();
    await expect(page.getByRole("heading", { name: /Q-1001/ })).toBeVisible();
    const line = await addPartToQuote(page, `${s.part.number} Rev A — ${s.part.desc}`);
    await expect(line.getByTestId("operation-row")).toHaveCount(s.steps.length);
    await addQuoteQuantity(line, String(s.qty));
    await expect(line.getByTestId("price-row").filter({ hasText: new RegExp(`^${s.qty}`) })).toBeVisible();
    const priceRow = (await line.getByTestId("price-row").filter({ hasText: new RegExp(`^${s.qty}`) }).innerText()).replace(/\s+/g, " ");
    await shot(page, dir, "02-quote");
    await page.getByRole("button", { name: "Mark as sent" }).click();
    await expect(page.getByText(/is sent and locked/)).toBeVisible();
    await page.getByRole("button", { name: "Mark won" }).click();
    await expect(page.getByText(/is won and locked/)).toBeVisible();
    note(`quote Q-1001 for ${s.qty} pcs sent and won (${priceRow})`);

    // --- Sales order with the job made at the same time ---
    const conv = formWith(page, "Create sales order");
    await conv.getByLabel("Customer PO").fill(`PO-${s.key}`);
    await conv.getByLabel(`Order quantity for ${s.part.number} Rev A`).fill(String(s.qty));
    await conv.getByLabel(`Promise date for ${s.part.number} Rev A`).fill("2099-02-15");
    await conv.getByRole("button", { name: "Create sales order" }).click();
    await expect(page.getByRole("heading", { name: /SO-1001/ })).toBeVisible();
    await shot(page, dir, "03-sales-order");
    await page.getByTestId("so-line-jobs").getByRole("link", { name: "J-1001" }).click();
    await expect(page.getByRole("heading", { name: /J-1001/ })).toBeVisible();
    const jobUrl = page.url();
    note("sales order SO-1001 created; job J-1001 released");

    // --- Buy the bar for the job: requirement → PO → ordered → received to the job ---
    const mat = page.getByTestId("job-material-row").filter({ visible: true }).first();
    // None in stock: making the job already asked Purchasing for the bar.
    await expect(mat.getByTestId("material-supply")).toContainText("To buy");
    await page.goto("/purchasing/requirements");
    await page.getByLabel(new RegExp(`^Buy ${s.bar.number} .* for J-1001$`)).check();
    // The outside service went to Purchasing when the job was made; it goes on the same PO here.
    await page.getByLabel(new RegExp(`^Buy Step \\d+: ${s.outside.service}.* for J-1001$`)).check();
    const buy = formWith(page, "Put on purchase order");
    await buy.getByLabel("Supplier").selectOption({ label: supplier });
    await buy.getByRole("button", { name: "Put on purchase order" }).click();
    await expect(page.getByRole("heading", { name: /PO-1001/ })).toBeVisible();
    const poLine = page.getByTestId("po-line").filter({ visible: true }).filter({ hasText: s.bar.number });
    const outLine = page.getByTestId("po-line").filter({ visible: true }).filter({ has: page.locator(`input[value*="${s.outside.service}"]`) });
    await expect(poLine.getByTestId("po-line-jobs")).toContainText("For J-1001");
    await expect(outLine.getByTestId("po-line-jobs")).toContainText("For J-1001");
    await page.getByRole("button", { name: "Mark as ordered" }).click();
    const rec = poLine.getByTestId("receive-form");
    await rec.getByLabel("Lot / heat number").fill(`HEAT ${s.key.slice(0, 1)}-88412`);
    await rec.getByLabel("Bin / location").fill("Bar rack 2");
    await rec.getByRole("button", { name: "Receive" }).click();
    await expect(poLine.getByTestId("po-line-jobs")).toContainText("received");
    await shot(page, dir, "04-purchase-order");
    note(`job requirement → PO-1001 to ${supplier}; ordered; received with heat number into the job`);

    // --- Shop floor: each step clocked by its operators ---
    await page.goto("/shop-floor");
    for (const [i, st] of s.steps.entries()) {
      await page.getByRole("link", { name: new RegExp(`^${st.wc.replace(/[&]/g, "\\$&")} \\(1\\)$`) }).click();
      const card = page.getByTestId("queue-item").filter({ visible: true }).first();
      await expect(card).toContainText(`Step ${(i + 1) * 10}:`);
      for (const e of st.entries) {
        const pin = EMPLOYEES.find((x) => x[0] === e.who)![3];
        await clockOn(card, e.who, pin, e.kind);
        if (i === 1 && e === st.entries[0]) await shot(page, dir, "05a-shop-floor-clocked-on");
        await stopTime(card, {
          pin,
          good: String(e.good ?? 0),
          scrap: String(e.scrap ?? 0),
          reason: e.reason,
          setupComplete: e.setupComplete,
          finish: e.finish,
          over: e.over,
        });
        await expect(card.getByTestId("running-entry")).toHaveCount(0);
      }
      await expect(page.getByText("Nothing to work on here.")).toBeVisible();
    }
    // Outside service comes back
    await page.getByRole("link", { name: "Outside services (1)" }).click();
    const outCard = page.getByTestId("queue-item").filter({ visible: true }).first();
    await outCard.getByRole("button", { name: "Complete" }).click();
    await expect(page.getByText("Nothing to work on here.")).toBeVisible();
    note(`shop floor: ${s.steps.reduce((n, st) => n + st.entries.length, 0)} time entries clocked; outside service completed`);

    // The service comes back with the vendor's paperwork: received on its PO line, which is when it costs the job.
    await page.goto("/purchasing");
    await page.getByRole("link", { name: "PO-1001" }).first().click();
    await expect(page.getByRole("heading", { name: /PO-1001/ })).toBeVisible();
    const outRec = page.getByTestId("po-line").filter({ visible: true }).filter({ has: page.locator(`input[value*="${s.outside.service}"]`) }).getByTestId("receive-form");
    await outRec.getByRole("button", { name: "Receive" }).click();
    await expect(page.getByTestId("po-line").filter({ visible: true }).filter({ has: page.locator(`input[value*="${s.outside.service}"]`) }).getByTestId("po-line-jobs")).toContainText("received");
    note("outside service received on PO-1001: its cost goes on the job now");

    // --- The office corrects each entry to the real clock times (the test runs in seconds) ---
    await page.goto(jobUrl);
    let clock = Date.UTC(2026, 11, 1, 7, 0); // Dec 1, 7:00 on the shop clock
    const local = (ms: number) => new Date(ms).toISOString().slice(0, 16);
    let n = 0;
    for (const [i, st] of s.steps.entries())
      for (const e of st.entries) {
        const row = page.getByTestId("time-entry-row").filter({ visible: true }).nth(n);
        const name = EMPLOYEES.find((x) => x[0] === e.who)![1];
        await expect(row).toContainText(`${(i + 1) * 10}${name}${e.kind}`);
        await row.getByRole("button", { name: "Correct" }).click();
        const fix = row.getByTestId("correct-entry");
        await fix.getByLabel("Started").fill(local(clock));
        await fix.getByLabel("Stopped").fill(local(clock + e.minutes * 60_000));
        await fix.getByRole("button", { name: "Save correction" }).click();
        await expect(page.getByTestId("time-entry-row").filter({ visible: true }).nth(n)).toContainText("corrected by");
        await expect(row.getByTestId("correct-entry")).toHaveCount(0); // the form closes once saved
        clock += e.minutes * 60_000;
        n++;
      }
    await shot(page, dir, "05-job-before-shipping");
    note(`office corrected ${n} entries to real times (${(s.steps.reduce((m, st) => m + st.entries.reduce((x, e) => x + e.minutes, 0), 0) / 60).toFixed(2)} h in all)`);

    // --- Ship and close ---
    await page.getByTestId("job-shipping").filter({ visible: true }).getByRole("link", { name: "Ship" }).click();
    const sf = formWith(page, "Ship");
    await sf.getByLabel("Ship now for J-1001").fill(String(s.shipQty));
    if (s.final) await sf.getByLabel("Final shipment for J-1001").check();
    await sf.getByLabel("Carrier").fill("UPS Freight");
    await sf.getByRole("button", { name: "Ship" }).click();
    await expect(page.getByRole("heading", { name: /S-1001/ })).toBeVisible();
    await page.goto(jobUrl);
    await expect(page.getByRole("heading", { name: /J-1001/ }).getByText("Shipped")).toBeVisible();
    note(`shipped ${s.shipQty} on S-1001${s.final ? " (final, closing the job short)" : ""}; job is Shipped`);

    // --- Job cost summary, checked against the independent maths ---
    await page.goto(`${jobUrl}/cost`);
    await expect(page.getByTestId("cost-job")).toBeVisible();
    await expect(page.getByTestId("cost-job")).toHaveText("J-1001");
    const exp = expectedCosts(s);
    const cell = (key: string, col: number) => page.getByTestId(`cost-row-${key}`).locator("td").nth(col);
    await expect(cell("inHouse", 1)).toHaveText(money(exp.inHouseEstimate));
    await expect(cell("inHouse", 2)).toHaveText(money(exp.actualInHouse));
    await expect(cell("outside", 1)).toHaveText(money(exp.outside));
    await expect(cell("outside", 2)).toHaveText(money(exp.outsideActual));
    await expect(cell("material", 1)).toHaveText(money(exp.material));
    await expect(cell("material", 2)).toHaveText(money(exp.material));
    await expect(page.getByTestId("cost-row-inHouse")).toContainText(`labor ${money(exp.labor)} + machine ${money(exp.machine)}`);
    const estTotal = exp.inHouseEstimate + exp.outside + exp.material;
    const actTotal = exp.actualInHouse + exp.outsideActual + exp.material;
    await expect(page.getByTestId("cost-actual-total")).toHaveText(money(actTotal));
    await expect(page.getByTestId("cost-actual-hours")).toHaveText(`${exp.hours.toFixed(2)} actual`);
    // Revenue = shipped × unit price (read from the report header), profit = revenue − actual
    const header = await page.locator("header").innerText();
    const unit = header.match(/\$([\d,]+\.\d{2}) each/)![1].replace(/,/g, "");
    const revenue = scaled(unit, 2) * BigInt(s.shipQty);
    await expect(page.getByTestId("cost-revenue")).toHaveText(money(revenue));
    await expect(page.getByTestId("cost-actual-profit")).toContainText(money(revenue - actTotal));
    await shot(page, dir, "06-job-cost-summary");

    const summary = {
      scenario: s.key,
      customer,
      supplier,
      part: `${s.part.number} Rev A — ${s.part.desc}`,
      quantity: s.qty,
      shipped: s.shipQty,
      unitPrice: `$${unit}`,
      estimate: { inHouse: money(exp.inHouseEstimate), outside: money(exp.outside), material: money(exp.material), total: money(estTotal) },
      actual: { labor: money(exp.labor), machine: money(exp.machine), outside: money(exp.outsideActual), material: money(exp.material), total: money(actTotal), hours: exp.hours.toFixed(2) },
      revenue: money(revenue),
      actualProfit: money(revenue - actTotal),
      reportText: (await page.getByTestId("cost-headline").innerText()).replace(/\n+/g, " | "),
      steps: await page.getByTestId("cost-step").evaluateAll((rows) => rows.map((r) => (r as HTMLElement).innerText.replace(/\t/g, " | "))),
      warnings: (await page.getByTestId("cost-warnings").count()) ? await page.getByTestId("cost-warnings").innerText() : "",
      log,
    };
    writeFileSync(path.join(dir, "summary.json"), JSON.stringify(summary, null, 2));
  });
}
