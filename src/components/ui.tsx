import Link from "next/link";
import type { ReactNode } from "react";

export function PageHeader({ title, actions, picture }: { title: string; actions?: ReactNode; picture?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      {picture ? (
        <div className="flex items-start gap-4">
          {picture}
          <h1 className="pt-1 text-2xl font-semibold">{title}</h1>
        </div>
      ) : (
        <h1 className="text-2xl font-semibold">{title}</h1>
      )}
      {actions && <div className="flex gap-2">{actions}</div>}
    </div>
  );
}

export function ButtonLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="rounded-md bg-safety px-3 py-1.5 text-sm font-medium text-charcoal hover:bg-safety-dark">
      {children}
    </Link>
  );
}

export function NoAccess() {
  return <p className="text-slate-700">You don&apos;t have access to this page. Ask an Admin if you need it.</p>;
}

export function Badge({ children, tone = "slate" }: { children: ReactNode; tone?: "slate" | "amber" | "green" }) {
  const cls = tone === "amber" ? "bg-amber-100 text-amber-900" : tone === "green" ? "bg-green-100 text-green-900" : "bg-slate-100 text-slate-700";
  return <span className={`rounded px-2 py-0.5 text-xs font-medium ${cls}`}>{children}</span>;
}
