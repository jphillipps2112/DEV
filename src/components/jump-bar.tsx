"use client";

import { useEffect, useRef, useState } from "react";

/**
 * The jump bar on every record screen (owner 2026-12-12): stays at the top while scrolling and lists the
 * screen's sections (every `RecordSection`, found by `data-jump`), so a long record is one click from any part
 * of it. It finds the sections itself, so a new screen gets it by using RecordSection.
 */
export function JumpBar() {
  const ref = useRef<HTMLElement>(null);
  const [items, setItems] = useState<{ id: string; title: string }[]>([]);
  useEffect(() => {
    const root = ref.current?.closest("[data-record-page]") ?? ref.current?.parentElement;
    if (!root) return;
    const read = () => {
      const found = [...root.querySelectorAll<HTMLElement>("[data-jump]")].map((el) => ({ id: el.id, title: el.dataset.jump! }));
      setItems((cur) => (cur.length === found.length && cur.every((c, i) => c.id === found[i].id && c.title === found[i].title) ? cur : found));
    };
    read();
    const obs = new MutationObserver(read);
    obs.observe(root, { childList: true, subtree: true });
    return () => obs.disconnect();
  }, []);
  return (
    <nav
      ref={ref}
      aria-label="Jump to"
      data-testid="jump-bar"
      className={`sticky top-0 z-20 -mx-1 flex flex-wrap items-center gap-1 rounded-md border border-slate-200 bg-white/95 px-2 py-1.5 text-sm shadow-sm backdrop-blur ${items.length ? "" : "hidden"}`}
    >
      <span className="mr-1 text-xs font-semibold uppercase tracking-wide text-steel">Jump to</span>
      <a href="#top" onClick={(e) => { e.preventDefault(); window.scrollTo({ top: 0, behavior: "smooth" }); }}
        className="rounded px-2 py-0.5 text-charcoal hover:bg-safety/30">Top</a>
      {items.map((i) => (
        <a key={i.id} href={`#${i.id}`}
          onClick={(e) => { e.preventDefault(); document.getElementById(i.id)?.scrollIntoView({ behavior: "smooth", block: "start" }); history.replaceState(null, "", `#${i.id}`); }}
          className="rounded px-2 py-0.5 text-charcoal hover:bg-safety/30">
          {i.title}
        </a>
      ))}
    </nav>
  );
}
