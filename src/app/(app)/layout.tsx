import Link from "next/link";
import { Suspense } from "react";
import { requireAuth } from "@/server/auth/current";
import { ROLE_LABELS } from "@/server/auth/permissions";
import { logOutAction } from "../(auth)/actions";
import { Wordmark } from "@/components/brand";

// Every page in this group belongs to a signed-in company. The session is read
// inside <Suspense> so the page frame can show immediately.
export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex flex-1 flex-col">
      <header className="border-b-4 border-safety bg-charcoal text-offwhite print:hidden">
        <div className="mx-auto flex max-w-6xl items-center gap-6 px-4 py-3">
          <Link href="/dashboard"><Wordmark tone="dark" /></Link>
          <Suspense fallback={<div className="flex-1" />}>
            <AppNav />
          </Suspense>
        </div>
      </header>
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6">
        <Suspense fallback={<p className="text-slate-500">Loading…</p>}>{children}</Suspense>
      </main>
    </div>
  );
}

async function AppNav() {
  const auth = await requireAuth();
  return (
    <>
      <nav className="flex flex-1 flex-wrap gap-x-4 gap-y-1 whitespace-nowrap text-sm font-medium text-offwhite/85">
        <Link href="/dashboard" className="hover:text-safety">Dashboard</Link>
        <Link href="/jobs" className="hover:text-safety">Jobs</Link>
        <Link href="/shop-floor" className="hover:text-safety">Shop floor</Link>
        <Link href="/shipments" className="hover:text-safety">Shipping</Link>
        <Link href="/inventory" className="hover:text-safety">Inventory</Link>
        {(auth.role === "ADMIN" || auth.role === "OFFICE") && (
          <>
            <Link href="/quotes" className="hover:text-safety">Quotes</Link>
            <Link href="/sales-orders" className="hover:text-safety">Sales orders</Link>
            <Link href="/customers" className="hover:text-safety">Customers</Link>
            <Link href="/parts" className="hover:text-safety">Parts</Link>
            <Link href="/purchasing" className="hover:text-safety">Purchasing</Link>
            <Link href="/suppliers" className="hover:text-safety">Suppliers</Link>
            <Link href="/work-centers" className="hover:text-safety">Work centers</Link>
            <Link href="/employees" className="hover:text-safety">Employees</Link>
          </>
        )}
        {auth.role === "ADMIN" && (
          <>
            <Link href="/settings/users" className="hover:text-safety">Users</Link>
            <Link href="/settings/company" className="hover:text-safety">Company</Link>
          </>
        )}
      </nav>
      <div className="flex items-center gap-3 text-sm">
        <span className="text-right leading-tight">
          <span className="block font-medium" data-testid="company-name">{auth.companyName}</span>
          <span className="block text-steel-light">{auth.userName} · {ROLE_LABELS[auth.role]}</span>
        </span>
        <form action={logOutAction}>
          <button className="rounded-md border border-steel px-3 py-1.5 hover:bg-charcoal-light">Log out</button>
        </form>
      </div>
    </>
  );
}
