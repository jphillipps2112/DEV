import Link from "next/link";
import { Suspense } from "react";
import { requireAuth } from "@/server/auth/current";
import { ROLE_LABELS } from "@/server/auth/permissions";
import { logOutAction } from "../(auth)/actions";

// Every page in this group belongs to a signed-in company. The session is read
// inside <Suspense> so the page frame can show immediately.
export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex flex-1 flex-col">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center gap-6 px-4 py-3">
          <Link href="/dashboard" className="font-bold">Job Shop ERP</Link>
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
      <nav className="flex flex-1 flex-wrap gap-x-4 gap-y-1 whitespace-nowrap text-sm font-medium text-slate-700">
        <Link href="/dashboard" className="hover:text-blue-700">Dashboard</Link>
        <Link href="/jobs" className="hover:text-blue-700">Jobs</Link>
        <Link href="/shop-floor" className="hover:text-blue-700">Shop floor</Link>
        <Link href="/shipments" className="hover:text-blue-700">Shipping</Link>
        {(auth.role === "ADMIN" || auth.role === "OFFICE") && (
          <>
            <Link href="/quotes" className="hover:text-blue-700">Quotes</Link>
            <Link href="/customers" className="hover:text-blue-700">Customers</Link>
            <Link href="/parts" className="hover:text-blue-700">Parts</Link>
            <Link href="/work-centers" className="hover:text-blue-700">Work centers</Link>
          </>
        )}
        {auth.role === "ADMIN" && (
          <Link href="/settings/users" className="hover:text-blue-700">Users</Link>
        )}
      </nav>
      <div className="flex items-center gap-3 text-sm">
        <span className="text-right leading-tight">
          <span className="block font-medium" data-testid="company-name">{auth.companyName}</span>
          <span className="block text-slate-500">{auth.userName} · {ROLE_LABELS[auth.role]}</span>
        </span>
        <form action={logOutAction}>
          <button className="rounded-md border border-slate-300 px-3 py-1.5 hover:bg-slate-100">Log out</button>
        </form>
      </div>
    </>
  );
}
