import Link from "next/link";
import { Suspense } from "react";
import { requireAuth } from "@/server/auth/current";
import { ROLE_LABELS } from "@/server/auth/permissions";
import { logOutAction } from "../(auth)/actions";
import { Wordmark } from "@/components/brand";
import { AppMenu, type MenuGroup } from "@/components/app-menu";

/** Quote to cash: Sales → Engineering → Purchasing → Production → Inventory → Shipping, then Setup. */
function menuFor(role: "ADMIN" | "OFFICE" | "SHOP_FLOOR"): MenuGroup[] {
  const office = role === "ADMIN" || role === "OFFICE";
  const groups: MenuGroup[] = [{ label: "Dashboard", items: [{ href: "/dashboard", label: "Dashboard" }] }];
  if (office) {
    groups.push(
      {
        label: "Sales",
        items: [
          { href: "/customers", label: "Customers", hint: "Who you sell to" },
          { href: "/quotes", label: "Quotes", hint: "Price the work" },
          { href: "/sales-orders", label: "Sales orders", hint: "Customer POs you've won" },
        ],
      },
      {
        label: "Engineering",
        items: [
          { href: "/parts", label: "Parts", hint: "Routings and bills of material" },
          { href: "/work-centers", label: "Work centers", hint: "Machines, rates and alternates" },
        ],
      },
      {
        label: "Purchasing",
        items: [
          { href: "/purchasing/requirements", label: "Job requirements", hint: "What jobs still need bought" },
          { href: "/purchasing", label: "Purchase orders", hint: "Order from suppliers" },
          { href: "/receiving", label: "Receiving", hint: "Book deliveries on receivers" },
          { href: "/rfqs", label: "RFQs", hint: "Ask suppliers for prices" },
          { href: "/suppliers", label: "Suppliers" },
        ],
      },
    );
  }
  groups.push(
    {
      label: "Production",
      items: [
        { href: "/jobs", label: "Jobs", hint: "Work orders on the floor" },
        { href: "/shop-floor", label: "Shop floor", hint: "Each station's queue" },
      ],
    },
    { label: "Inventory", items: [{ href: "/inventory", label: "Inventory" }] },
    { label: "Shipping", items: [{ href: "/shipments", label: "Shipping" }] },
  );
  const setup: MenuGroup = { label: "Setup", items: [] };
  if (office) {
    setup.items.push(
      { href: "/employees", label: "Employees", hint: "Badges, PINs, qualifications" },
      { href: "/settings/calendar", label: "Shop calendar", hint: "Hours per day, holidays" },
      { href: "/settings/billing-rates", label: "Billing rates", hint: "Standard, Rush, Best customer…" },
      { href: "/settings/charges", label: "Miscellaneous charges", hint: "Tooling, handling fees…" },
      { href: "/settings/product-classes", label: "Product classes", hint: "Groups of parts" },
    );
  }
  if (role === "ADMIN") {
    setup.items.push(
      { href: "/employees/pay", label: "Pay classes & burden" },
      { href: "/settings/users", label: "Users", hint: "Logins and roles" },
      { href: "/settings/company", label: "Company", hint: "Letterhead, time zone, inventory" },
    );
  }
  if (setup.items.length) groups.push(setup);
  return groups;
}

// Every page in this group belongs to a signed-in company. The session is read
// inside <Suspense> so the page frame can show immediately.
export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex flex-1 flex-col">
      <header className="border-b-4 border-safety bg-charcoal text-offwhite print:hidden">
        <div className="mx-auto flex max-w-7xl items-center gap-4 px-4 py-3">
          <Link href="/dashboard"><Wordmark tone="dark" /></Link>
          <Suspense fallback={<div className="flex-1" />}>
            <AppNav />
          </Suspense>
        </div>
      </header>
      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6">
        <Suspense fallback={<p className="text-slate-500">Loading…</p>}>{children}</Suspense>
      </main>
    </div>
  );
}

async function AppNav() {
  const auth = await requireAuth();
  return (
    <>
      <AppMenu groups={menuFor(auth.role)} />
      <div className="flex items-center gap-3 text-sm">
        <span className="text-right leading-tight">
          <span className="block max-w-48 truncate font-medium" data-testid="company-name" title={auth.companyName}>{auth.companyName}</span>
          <span className="block text-steel-light">{auth.userName} · {ROLE_LABELS[auth.role]}</span>
        </span>
        <form action={logOutAction}>
          <button className="rounded-md border border-steel px-3 py-1.5 hover:bg-charcoal-light">Log out</button>
        </form>
      </div>
    </>
  );
}
