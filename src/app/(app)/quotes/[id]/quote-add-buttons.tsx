"use client";

import Link from "next/link";
import { useActionState, useCallback, useEffect, useState } from "react";
import { Field, FormError, SubmitButton } from "@/components/form";
import { bigButton, PartSearchDialog, SearchIcon } from "@/components/part-search";
import { addQuickQuoteAction, addSearchedPartAction } from "../actions";

/**
 * Under a draft quote's lines: QUICK QUOTE (something that isn't in the part master, with its quantity and price) and
 * PART SEARCH (find a part in the part master and add it), plus a link to set up a new part first.
 */
export function QuoteAddButtons({
  quoteId, customerId, customerName, productClasses,
}: { quoteId: string; customerId: string; customerName: string; productClasses: { id: string; name: string }[] }) {
  const [quick, setQuick] = useState(false);
  const closeQuick = useCallback(() => setQuick(false), []);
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
      {quick && <QuickQuoteForm quoteId={quoteId} onClose={closeQuick} />}
      <PartSearchDialog
        open={search}
        onClose={() => setSearch(false)}
        purpose="SELL"
        customerId={customerId}
        customerName={customerName}
        productClasses={productClasses}
        intro={`Parts that can go on this quote: ${customerName}’s parts and shop parts, active revisions only.`}
        copyOption
        addedTo="the quote"
        emptyHint="Try fewer words, another filter, a Quick quote, or set up a new part."
        onAdd={addSearchedPartAction.bind(null, quoteId)}
      />
    </div>
  );
}

// ---------- QUICK QUOTE ----------

function QuickQuoteForm({ quoteId, onClose }: { quoteId: string; onClose: () => void }) {
  const [state, action, pending] = useActionState(addQuickQuoteAction.bind(null, quoteId), undefined);
  // Once the line is on the quote the box closes (a failed add keeps it open with what was typed).
  useEffect(() => {
    if (state?.ok) onClose();
  }, [state, onClose]);
  const err = (k: string) => state?.fields?.[k];
  return (
    <form
      action={action}
      className="space-y-3 rounded-lg border border-safety/60 bg-white p-4 shadow-sm"
      data-testid="quick-quote"
    >
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="font-semibold">Quick quote</h3>
        <p className="text-xs text-steel">For something not in the part master. Steps and materials can be added on the line; save it as a part later if it’s won.</p>
      </div>
      <FormError message={state?.fields ? undefined : state?.error} />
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
