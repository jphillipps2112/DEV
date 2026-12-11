"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";

export type MenuItem = { href: string; label: string; hint?: string };
export type MenuGroup = { label: string; items: MenuItem[] };

const isActive = (path: string, href: string) => path === href || path.startsWith(`${href}/`);

/**
 * The top menu, in the order work flows through a shop: sell → plan → buy → make → stock → ship
 * (→ invoice, later), then setup. A group with one item is a plain link; others open a list.
 */
export function AppMenu({ groups }: { groups: MenuGroup[] }) {
  const path = usePathname();
  const [open, setOpen] = useState<string | null>(null);
  const ref = useRef<HTMLElement>(null);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- close the menu after navigating
  useEffect(() => setOpen(null), [path]);
  useEffect(() => {
    const away = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(null); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(null); };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, []);

  return (
    <nav ref={ref} aria-label="Main" className="flex flex-1 flex-wrap items-center gap-0.5 whitespace-nowrap text-sm font-medium">
      {groups.map((g, i) => {
        const active = g.items.some((it) => isActive(path, it.href));
        const base = `rounded-md px-2.5 py-1.5 ${active ? "bg-safety text-charcoal" : "text-offwhite/85 hover:bg-charcoal-light hover:text-safety"}`;
        const arrow = i > 0 && i < groups.length - 1 && g.label !== "Setup" ? <span aria-hidden className="hidden text-steel 2xl:inline">›</span> : null;
        if (g.items.length === 1) {
          return (
            <span key={g.label} className="flex items-center gap-1">
              <Link href={g.items[0].href} className={base}>{g.items[0].label}</Link>
              {arrow}
            </span>
          );
        }
        return (
          <span key={g.label} className="relative flex items-center gap-1">
            <button type="button" className={base} aria-expanded={open === g.label} onClick={() => setOpen(open === g.label ? null : g.label)}>
              {g.label} <span aria-hidden className="text-xs">▾</span>
            </button>
            {arrow}
            {open === g.label && (
              <div className="absolute left-0 top-full z-30 mt-2 w-60 overflow-hidden rounded-lg border-t-4 border-safety bg-white text-charcoal shadow-xl">
                {g.items.map((it) => (
                  <Link
                    key={it.href}
                    href={it.href}
                    aria-current={isActive(path, it.href) ? "page" : undefined}
                    className={`block px-4 py-2 hover:bg-offwhite ${isActive(path, it.href) ? "bg-safety/20 font-semibold" : ""}`}
                  >
                    {it.label}
                    {it.hint && <span className="block text-xs font-normal text-steel">{it.hint}</span>}
                  </Link>
                ))}
              </div>
            )}
          </span>
        );
      })}
    </nav>
  );
}
