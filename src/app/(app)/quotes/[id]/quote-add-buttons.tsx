"use client";

import Link from "next/link";
import { useActionState, useEffect, useRef, useState, useTransition } from "react";
import { Field, FormError, FormSuccess, SubmitButton } from "@/components/form";
import {
  addQuickQuoteAction, addSearchedPartAction, searchQuotePartsAction, type PartSearchResult,
} from "../actions";

type Scope = "ALL" | "CUSTOMER" | "SHOP";
type Row = Extract<PartSearchResult, { rows: unknown }>["rows"][number];

const bigButton =
  "inline-flex items-center gap-2 rounded-md bg-safety px-4 py-2 text-sm font-semibold uppercase tracking-wide text-charcoal shadow-sm hover:bg-safety-dark";

/**
 * Under a draft quote's lines: QUICK QUOTE (something that isn't in the part master, with its quantity and price) and
 * PART SEARCH (find a part in the part master and add it), plus a link to set up a new part first.
 */
export function QuoteAddButtons({
  quoteId, customerId, customerName, productClasses,
}: { quoteId: string; customerId: string; customerName: string; productClasses: { id: string; name: string }[] }) {
  const [quick, setQuick] = useState(false);
  const [search, setSearch] = useState(false);
  return (
    <div className="space-y-3" data-testid="quote-add">
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className={bigButton} onClick={() => setQuick((v) => !v)} aria-expanded={quick}>
          <span aria-hidden="true">＋</span> Quick quote
        </button>
        <button type="button" className={bigButton} onClick={() => setSearch(true)}>
          <SearchIcon /> Part search
        </button>
        <Link href={`/parts/new?customer=${customerId}&quote=${quoteId}`} className="text-sm text-charcoal underline decoration-steel/50 underline-offset-2">
          New part (set up its routing and materials first)
        </Link>
      </div>
      {quick && <QuickQuoteForm quoteId={quoteId} onClose={() => setQuick(false)} />}
      <PartSearchDialog
        open={search}
        onClose={() => setSearch(false)}
        quoteId={quoteId}
        customerName={customerName}
        productClasses={productClasses}
      />
    </div>
  );
}

function SearchIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round">
      <circle cx="11" cy="11" r="6.5" />
      <path d="m16 16 4.5 4.5" />
    </svg>
  );
}

// ---------- QUICK QUOTE ----------

function QuickQuoteForm({ quoteId, onClose }: { quoteId: string; onClose: () => void }) {
  const [state, action, pending] = useActionState(addQuickQuoteAction.bind(null, quoteId), undefined);
  const formRef = useRef<HTMLFormElement>(null);
  // After a line is added the boxes clear for the next one (a failed add keeps what was typed).
  useEffect(() => {
    if (state?.ok) formRef.current?.reset();
  }, [state]);
  const err = (k: string) => state?.fields?.[k];
  return (
    <form
      ref={formRef}
      action={action}
      className="space-y-3 rounded-lg border border-safety/60 bg-white p-4 shadow-sm"
      data-testid="quick-quote"
    >
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="font-semibold">Quick quote</h3>
        <p className="text-xs text-steel">For something not in the part master. Steps and materials can be added on the line; save it as a part later if it’s won.</p>
      </div>
      <FormError message={state?.fields ? undefined : state?.error} />
      <FormSuccess message={state?.ok ? "Line added. Add another, or close." : undefined} />
      <div className="grid gap-3 sm:grid-cols-[1fr_2fr_7rem_9rem]">
        <Field label="Customer part number" name="freeformNumber" placeholder="Optional" error={err("freeformNumber")} />
        <Field label="What is being made" name="freeformDescription" required placeholder="e.g. Bracket per sketch, 1/4 in steel" error={err("freeformDescription")} />
        <Field label="Quantity" name="quantity" inputMode="numeric" placeholder="e.g. 25" error={err("quantity")} />
        <Field label="Your price ($ each)" name="unitPriceOverride" inputMode="decimal" placeholder="e.g. 42.50" error={err("unitPriceOverride")} />
      </div>
      <div className="flex items-center gap-3">
        <div className="w-40"><SubmitButton pending={pending}>Add to quote</SubmitButton></div>
        <button type="button" onClick={onClose} className="rounded-md px-3 py-2 text-sm hover:bg-slate-100">Close</button>
      </div>
    </form>
  );
}

// ---------- PART SEARCH ----------

function PartSearchDialog({
  open, onClose, quoteId, customerName, productClasses,
}: {
  open: boolean; onClose: () => void; quoteId: string; customerName: string; productClasses: { id: string; name: string }[];
}) {
  const ref = useRef<HTMLDialogElement>(null);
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
      {open && <PartSearchBody quoteId={quoteId} customerName={customerName} productClasses={productClasses} onClose={onClose} />}
    </dialog>
  );
}

function PartSearchBody({
  quoteId, customerName, productClasses, onClose,
}: { quoteId: string; customerName: string; productClasses: { id: string; name: string }[]; onClose: () => void }) {
  const [q, setQ] = useState("");
  const [scope, setScope] = useState<Scope>("ALL");
  const [productClassId, setProductClassId] = useState("");
  const [copy, setCopy] = useState(true);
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
        const r = await searchQuotePartsAction(quoteId, { q, scope, productClassId });
        if (n === asked.current) {
          setResult(r);
          setHighlight(0);
        }
      });
    }, q ? 250 : 0);
    return () => clearTimeout(t);
  }, [quoteId, q, scope, productClassId]);

  const rows = result && "rows" in result ? result.rows : [];

  function add(row: Row) {
    startAdding(async () => {
      const r = await addSearchedPartAction(quoteId, row.id, copy);
      if (r?.error) setMessage({ error: r.error });
      else {
        setAdded((a) => ({ ...a, [row.id]: (a[row.id] ?? 0) + 1 }));
        setMessage({ ok: `${row.label} added to the quote.` });
      }
    });
  }

  function keys(e: React.KeyboardEvent) {
    if (e.key === "ArrowDown") { e.preventDefault(); setHighlight((h) => Math.min(h + 1, rows.length - 1)); }
    if (e.key === "ArrowUp") { e.preventDefault(); setHighlight((h) => Math.max(h - 1, 0)); }
    if (e.key === "Enter") { e.preventDefault(); if (rows[highlight]) add(rows[highlight]); }
  }

  const control = "rounded-md border border-slate-300 bg-white px-3 py-2 text-sm";
  return (
    <div className="space-y-3 p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Part search</h2>
          <p className="text-sm text-steel">
            Parts that can go on this quote: {customerName}’s parts and shop parts, active revisions only. Type any words of the part
            number, description, customer or product class. ↑ ↓ and Enter add the highlighted part.
          </p>
        </div>
        <button type="button" onClick={onClose} className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm hover:bg-slate-100">Done</button>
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
        <select value={scope} onChange={(e) => setScope(e.target.value as Scope)} aria-label="Whose parts" className={control}>
          <option value="ALL">{customerName}’s parts and shop parts</option>
          <option value="CUSTOMER">Only {customerName}’s parts</option>
          <option value="SHOP">Only shop parts</option>
        </select>
        <select value={productClassId} onChange={(e) => setProductClassId(e.target.value)} aria-label="Product class" className={control}>
          <option value="">All product classes</option>
          {productClasses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={copy} onChange={(e) => setCopy(e.target.checked)} />
          Copy each part’s routing and materials
        </label>
        {(searching || adding) && <span className="text-sm text-steel">{adding ? "Adding…" : "Searching…"}</span>}
      </div>
      {message.ok && <p role="status" className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-800">{message.ok}</p>}
      {message.error && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">{message.error}</p>}
      {result && "error" in result && <p role="alert" className="text-sm text-red-700">{result.error}</p>}
      <div className="max-h-[60vh] overflow-y-auto rounded-lg border border-charcoal/20">
        <table className="w-full text-left text-sm">
          <thead className="sticky top-0">
            <tr className="border-b-[3px] border-safety bg-charcoal text-offwhite">
              {["", "Part", "Description", "Customer", "Product class", "Steps", "Components", "On hand", ""].map((h, i) => (
                <th key={i} scope="col" className={`whitespace-nowrap px-2 py-2 font-semibold ${i >= 5 && i <= 7 ? "text-right" : ""}`}>{h}</th>
              ))}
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
                    aria-label={`Add ${r.label}`}
                    className="rounded-md bg-safety px-3 py-1 text-sm font-medium text-charcoal hover:bg-safety-dark disabled:opacity-60"
                  >
                    Add
                  </button>
                </td>
              </tr>
            ))}
            {result && "rows" in result && rows.length === 0 && (
              <tr><td colSpan={9} className="px-3 py-3 text-slate-600">
                No parts match. Try fewer words, another filter, a Quick quote, or set up a new part.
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
