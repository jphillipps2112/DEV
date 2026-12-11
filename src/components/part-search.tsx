"use client";

import { useEffect, useMemo, useRef, useState, useTransition, type ReactNode } from "react";
import type { FormState } from "@/components/form";
import { searchPartsAction, type PartSearchCriteria, type PartSearchResult } from "@/app/(app)/parts/search-actions";

export type PartSearchHit = Extract<PartSearchResult, { rows: unknown }>["rows"][number];
type Scope = PartSearchCriteria["scope"];
type TypeFilter = PartSearchCriteria["type"];

export const bigButton =
  "inline-flex items-center gap-2 rounded-md bg-safety px-4 py-2 text-sm font-semibold uppercase tracking-wide text-charcoal shadow-sm hover:bg-safety-dark";
export const smallButton =
  "inline-flex items-center gap-1.5 rounded-md bg-safety px-3 py-1.5 text-sm font-medium text-charcoal hover:bg-safety-dark";

export function SearchIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round">
      <circle cx="11" cy="11" r="6.5" />
      <path d="m16 16 4.5 4.5" />
    </svg>
  );
}

type SortKey = "part" | "description" | "type" | "customer" | "class" | "steps" | "components" | "onHand";
const SORTS: Record<SortKey, (r: PartSearchHit) => string | number> = {
  part: (r) => r.label,
  description: (r) => r.description,
  type: (r) => r.type,
  customer: (r) => r.customerName ?? "Shop part", // sorted by what the column shows
  class: (r) => r.productClass ?? "",
  steps: (r) => r.steps,
  components: (r) => r.components,
  onHand: (r) => Number(r.onHand),
};

export type PartSearchExtra = { copy: boolean; quantity: string; price: string };

export type PartSearchProps = {
  open: boolean;
  onClose: () => void;
  /** What the parts are for; SELL needs the customer. */
  purpose: PartSearchCriteria["purpose"];
  customerId?: string;
  customerName?: string;
  productClasses: { id: string; name: string }[];
  /** One line under the title: which parts are listed. */
  intro: string;
  /** Adds the part (a server action is fine). Return an error to show it; anything else counts as added. */
  onAdd?: (partId: string, extra: PartSearchExtra) => Promise<FormState | undefined | void>;
  /** Instead of adding: choose one part for a form and close. */
  onPick?: (row: PartSearchHit) => void;
  /** "added to the order" etc., for the confirmation line. */
  addedTo?: string;
  /** Show "Copy each part's routing and materials" (quotes). */
  copyOption?: boolean;
  /** Show a quantity box used for every part added (e.g. "Quantity", "Qty per piece"). */
  quantityLabel?: string;
  /** Show a price box used for every part added (e.g. "Unit price ($)"). */
  priceLabel?: string;
  /** Start with this typed in (e.g. the part a "Create …" button came from). */
  initialQuery?: string;
  /** Shown when nothing matches, after "No parts match.". */
  emptyHint?: string;
};

/**
 * PART SEARCH: a window over the page to find parts by any words of their number, description, customer or product
 * class, filter, sort by any column, and add one or several (↑ ↓ and Enter add the highlighted part).
 */
export function PartSearchDialog(props: PartSearchProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const { open, onClose } = props;
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      aria-label="Part search"
      className="m-auto w-[min(72rem,96vw)] rounded-lg border-t-4 border-safety p-0 shadow-xl backdrop:bg-charcoal/50"
      data-testid="part-search"
    >
      {open && <PartSearchBody {...props} />}
    </dialog>
  );
}

function PartSearchBody({
  onClose, purpose, customerId, customerName, productClasses, intro, onAdd, onPick, addedTo, copyOption, quantityLabel, priceLabel,
  initialQuery, emptyHint,
}: PartSearchProps) {
  const pickOne = !!onPick;
  const [q, setQ] = useState(initialQuery ?? "");
  const [price, setPrice] = useState("");
  const [scope, setScope] = useState<Scope>("ALL");
  const [type, setType] = useState<TypeFilter>("");
  const [productClassId, setProductClassId] = useState("");
  const [copy, setCopy] = useState(true);
  const [quantity, setQuantity] = useState("1");
  const [result, setResult] = useState<PartSearchResult | null>(null);
  const [searching, startSearch] = useTransition();
  const [highlight, setHighlight] = useState(0);
  const [added, setAdded] = useState<Record<string, number>>({});
  const [message, setMessage] = useState<{ ok?: string; error?: string }>({});
  const [adding, startAdding] = useTransition();
  const asked = useRef(0);

  // Search as you type (a short pause first), and whenever a filter changes.
  useEffect(() => {
    const n = ++asked.current;
    const t = setTimeout(() => {
      startSearch(async () => {
        const r = await searchPartsAction({ purpose, customerId, q, scope, productClassId, type });
        if (n === asked.current) {
          setResult(r);
          setHighlight(0);
        }
      });
    }, q ? 250 : 0);
    return () => clearTimeout(t);
  }, [purpose, customerId, q, scope, productClassId, type]);

  const showType = purpose !== "SELL";
  const columns: { key: SortKey; label: string; right?: boolean }[] = [
    { key: "part", label: "Part" },
    { key: "description", label: "Description" },
    ...(showType ? [{ key: "type" as const, label: "Type" }] : []),
    { key: "customer", label: "Customer" },
    { key: "class", label: "Product class" },
    { key: "steps", label: "Steps", right: true },
    { key: "components", label: "Components", right: true },
    { key: "onHand", label: "On hand", right: true },
  ];

  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 } | null>(null);
  const found = useMemo(() => (result && "rows" in result ? result.rows : []), [result]);
  // Sorting only reorders what was found; parts already added keep their "Added ✓" (it follows the part, not the row).
  const rows = useMemo(() => {
    if (!sort) return found;
    const val = SORTS[sort.key];
    return [...found].sort((a, b) => {
      const x = val(a), y = val(b);
      const c = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true, sensitivity: "base" });
      return c * sort.dir;
    });
  }, [found, sort]);
  function sortBy(key: SortKey) {
    setSort((s) => (s?.key === key ? (s.dir === 1 ? { key, dir: -1 } : null) : { key, dir: 1 }));
    setHighlight(0);
  }

  function add(row: PartSearchHit) {
    if (onPick) {
      onPick(row);
      onClose();
      return;
    }
    startAdding(async () => {
      const r = onAdd ? await onAdd(row.id, { copy, quantity, price }) : undefined;
      if (r && r.error) setMessage({ error: r.error });
      else if (r && r.fields) setMessage({ error: Object.values(r.fields).join(" ") });
      else {
        setAdded((a) => ({ ...a, [row.id]: (a[row.id] ?? 0) + 1 }));
        setMessage({ ok: `${row.label} added${addedTo ? ` to ${addedTo}` : ""}.` });
      }
    });
  }

  function keys(e: React.KeyboardEvent) {
    if (e.key === "ArrowDown") { e.preventDefault(); setHighlight((h) => Math.min(h + 1, rows.length - 1)); }
    if (e.key === "ArrowUp") { e.preventDefault(); setHighlight((h) => Math.max(h - 1, 0)); }
    if (e.key === "Enter") { e.preventDefault(); if (rows[highlight]) add(rows[highlight]); }
  }

  const control = "rounded-md border border-slate-300 bg-white px-3 py-2 text-sm";
  const verb = pickOne ? "Choose" : "Add";
  return (
    <div className="space-y-3 p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Part search</h2>
          <p className="text-sm text-steel">
            {intro} Type any words of the part number, description, customer or product class. ↑ ↓ and Enter {verb.toLowerCase()} the
            highlighted part.
          </p>
        </div>
        <button type="button" onClick={onClose} className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm hover:bg-slate-100">
          {pickOne ? "Cancel" : "Done"}
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <input
          autoFocus
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={keys}
          placeholder="e.g. brk 100, valve body, fittings"
          aria-label="Search for a part"
          className={`${control} w-80 text-base`}
        />
        {purpose === "SELL" && customerId && (
          <select value={scope} onChange={(e) => setScope(e.target.value as Scope)} aria-label="Whose parts" className={control}>
            <option value="ALL">{customerName}’s parts and shop parts</option>
            <option value="CUSTOMER">Only {customerName}’s parts</option>
            <option value="SHOP">Only shop parts</option>
          </select>
        )}
        {purpose === "ANY" && (
          <select value={type} onChange={(e) => setType(e.target.value as TypeFilter)} aria-label="Part type" className={control}>
            <option value="">Purchased and manufactured</option>
            <option value="PURCHASED">Only purchased</option>
            <option value="MANUFACTURED">Only manufactured</option>
          </select>
        )}
        <select value={productClassId} onChange={(e) => setProductClassId(e.target.value)} aria-label="Product class" className={control}>
          <option value="">All product classes</option>
          {productClasses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        {quantityLabel && (
          <label className="flex items-center gap-2 text-sm">
            {quantityLabel}
            <input value={quantity} onChange={(e) => setQuantity(e.target.value)} inputMode="decimal" aria-label={quantityLabel} className={`${control} w-24 text-right`} />
          </label>
        )}
        {priceLabel && (
          <label className="flex items-center gap-2 text-sm">
            {priceLabel}
            <input value={price} onChange={(e) => setPrice(e.target.value)} inputMode="decimal" aria-label={priceLabel} className={`${control} w-28 text-right`} />
          </label>
        )}
        {copyOption && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={copy} onChange={(e) => setCopy(e.target.checked)} />
            Copy each part’s routing and materials
          </label>
        )}
        {(searching || adding) && <span className="text-sm text-steel">{adding ? "Adding…" : "Searching…"}</span>}
      </div>
      {message.ok && <p role="status" className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-800">{message.ok}</p>}
      {message.error && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">{message.error}</p>}
      {result && "error" in result && <p role="alert" className="text-sm text-red-700">{result.error}</p>}
      <div className="max-h-[60vh] overflow-y-auto rounded-lg border border-charcoal/20">
        <table className="w-full text-left text-sm">
          <thead className="sticky top-0">
            <tr className="border-b-[3px] border-safety bg-charcoal text-offwhite">
              <th scope="col" className="w-12 px-2 py-2" />
              {columns.map((c) => (
                <th
                  key={c.key}
                  scope="col"
                  aria-sort={sort?.key === c.key ? (sort.dir === 1 ? "ascending" : "descending") : undefined}
                  className={`whitespace-nowrap px-2 py-2 font-semibold ${c.right ? "text-right" : ""}`}
                >
                  <button type="button" onClick={() => sortBy(c.key)} className="hover:text-safety" title="Sort (click again to reverse, a third time for best match)">
                    {c.label}
                    <span aria-hidden="true" className="ml-1 text-xs">{sort?.key === c.key ? (sort.dir === 1 ? "▲" : "▼") : "↕"}</span>
                  </button>
                </th>
              ))}
              <th scope="col" className="px-2 py-2" />
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr
                key={r.id}
                data-testid="part-search-row"
                aria-selected={i === highlight}
                onMouseEnter={() => setHighlight(i)}
                className={`border-t border-slate-100 ${i === highlight ? "bg-safety/15" : ""}`}
              >
                <td className="w-12 px-2 py-1.5">
                  {r.thumbUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element -- private, already-resized picture
                    <img src={r.thumbUrl} alt="" className="h-9 w-9 rounded border border-steel-light object-contain" />
                  ) : <span className="block h-9 w-9 rounded border border-dashed border-slate-200" />}
                </td>
                <td className="whitespace-nowrap px-2 py-1.5 font-medium">{r.label}</td>
                <td className="px-2 py-1.5">{r.description}</td>
                {showType && <td className="px-2 py-1.5">{r.type === "PURCHASED" ? "Purchased" : "Manufactured"}</td>}
                <td className="px-2 py-1.5">{r.customerName ?? <span className="text-steel">Shop part</span>}</td>
                <td className="px-2 py-1.5">{r.productClass ?? ""}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">{r.steps}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">{r.components}</td>
                <td className="whitespace-nowrap px-2 py-1.5 text-right tabular-nums">{Number(r.onHand) ? `${r.onHand} ${r.stockUnit}` : ""}</td>
                <td className="whitespace-nowrap px-2 py-1.5 text-right">
                  {added[r.id] ? <span className="mr-2 text-xs text-green-800">Added ✓</span> : null}
                  <button
                    type="button"
                    disabled={adding}
                    onClick={() => add(r)}
                    aria-label={`${verb} ${r.label}`}
                    className="rounded-md bg-safety px-3 py-1 text-sm font-medium text-charcoal hover:bg-safety-dark disabled:opacity-60"
                  >
                    {verb}
                  </button>
                </td>
              </tr>
            ))}
            {result && "rows" in result && rows.length === 0 && (
              <tr><td colSpan={columns.length + 2} className="px-3 py-3 text-slate-600">
                No parts match. {emptyHint ?? "Try fewer words or another filter."}
              </td></tr>
            )}
          </tbody>
        </table>
      </div>
      {result && "more" in result && result.more && (
        <p className="text-xs text-steel">Showing the first {rows.length}. Type more of the number or description to narrow it down.</p>
      )}
    </div>
  );
}

/**
 * A PART SEARCH button with its window, for use straight from a page: give it a server action (bound to the record)
 * as `onAdd`. `startOpen` opens it at once (e.g. after a part screen's "Create …" button).
 */
export function PartSearchButton({
  label = "Part search", big = false, startOpen = false, children, ...props
}: Omit<PartSearchProps, "open" | "onClose"> & { label?: string; big?: boolean; startOpen?: boolean; children?: ReactNode }) {
  const [open, setOpen] = useState(startOpen);
  return (
    <>
      <button type="button" className={big ? bigButton : smallButton} onClick={() => setOpen(true)}>
        <SearchIcon /> {label}
      </button>
      {children}
      <PartSearchDialog open={open} onClose={() => setOpen(false)} {...props} />
    </>
  );
}
