"use client";

/**
 * Record pages: a header card on top, then a grid of line items you type straight into.
 *
 * - `AutoSaveForm` wraps header fields; `EditableRow` makes a table row editable. Inside either,
 *   `CellInput` / `CellSelect` save when you leave a changed field (Tab, click away) or press Enter;
 *   Esc puts the old value back. A small status shows "Saving…", "Saved" or the error.
 * - `AddRow` is the last row of the grid: fill it in and press Enter or "Add line"; it clears and
 *   puts the cursor back in its first box for the next line.
 * - A table can't hold a <form> around a row, so rows use a hidden form and the inputs point at it
 *   with the `form` attribute.
 */

import {
  Children, createContext, Fragment, isValidElement, startTransition, useActionState, useContext, useEffect, useId, useRef, useState,
  type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes,
} from "react";
import type { FormState } from "./form";

type Action = (prev: FormState, fd: FormData) => Promise<FormState>;

const FormIdContext = createContext<string | undefined>(undefined);

function useSaver(action: Action) {
  const [state, dispatch, pending] = useActionState(action, undefined);
  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault(); // no automatic reset: what was typed stays until the page has the new values
    const fd = new FormData(e.currentTarget);
    startTransition(() => dispatch(fd));
  };
  return { state, pending, onSubmit };
}

function SaveStatus({ state, pending, okText = "Saved" }: { state: FormState; pending: boolean; okText?: string }) {
  if (pending) return <span className="text-xs text-steel" role="status">Saving…</span>;
  const err = state?.fields ? Object.values(state.fields)[0] : state?.error;
  if (err) return <span className="text-xs text-red-700" role="alert">{err}</span>;
  if (state?.ok !== undefined) return <span className="text-xs text-green-800" role="status">{state.ok || okText}</span>;
  return null;
}

/** Full width unless the caller gave a width (w-20…), so number boxes stay narrow. */
const width = (className?: string) => (className && /(^|\s)w-/.test(className) ? "" : "w-full");

const cellCls =
  "min-w-0 rounded border border-slate-200 bg-white/60 px-1.5 py-1 hover:border-slate-400 focus:border-charcoal focus:bg-white focus:outline-none focus:ring-2 focus:ring-safety/60 aria-[invalid=true]:border-red-500";

function saveKeys(e: React.KeyboardEvent<HTMLInputElement>) {
  const el = e.currentTarget;
  if (e.key === "Enter") {
    e.preventDefault();
    el.form?.requestSubmit();
  } else if (e.key === "Escape") {
    el.value = el.defaultValue;
  }
}

/** A grid cell or header box that saves itself when changed. Needs an accessible label. */
export function CellInput({ label, className, ...props }: InputHTMLAttributes<HTMLInputElement> & { label: string }) {
  const form = useContext(FormIdContext);
  return (
    <input
      {...props}
      form={form}
      aria-label={label}
      onKeyDown={saveKeys}
      onBlur={(e) => {
        const el = e.currentTarget;
        if (el.value !== el.defaultValue) el.form?.requestSubmit();
      }}
      className={`${cellCls} ${width(className)} ${className ?? ""}`}
    />
  );
}

/** A fixed value sent with the row's (or header's) save, e.g. a field edited elsewhere. */
export function CellHidden({ name, value }: { name: string; value: string }) {
  const form = useContext(FormIdContext);
  return <input type="hidden" name={name} value={value} form={form} readOnly />;
}

/** Several lines of text (notes); saves when you leave it. Enter makes a new line. */
export function CellTextArea({ label, className, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement> & { label: string }) {
  const form = useContext(FormIdContext);
  return (
    <textarea
      {...props}
      form={form}
      aria-label={label}
      rows={props.rows ?? 2}
      onBlur={(e) => {
        const el = e.currentTarget;
        if (el.value !== el.defaultValue) el.form?.requestSubmit();
      }}
      className={`${cellCls} ${width(className)} ${className ?? ""}`}
    />
  );
}

export function CellSelect({
  label, options, className, ...props
}: SelectHTMLAttributes<HTMLSelectElement> & { label: string; options: { value: string; label: string }[] }) {
  const form = useContext(FormIdContext);
  return (
    <select
      {...props}
      form={form}
      aria-label={label}
      onChange={(e) => { props.onChange?.(e); e.currentTarget.form?.requestSubmit(); }}
      className={`${cellCls} ${width(className)} ${className ?? ""}`}
    >
      {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
}

/** Header fields that save as you leave each one. Lay the children out yourself. */
export function AutoSaveForm({ action, children, className, testId }: { action: Action; children: ReactNode; className?: string; testId?: string }) {
  const { state, pending, onSubmit } = useSaver(action);
  const id = useId();
  return (
    <FormIdContext.Provider value={id}>
      <form id={id} onSubmit={onSubmit} className={className} data-testid={testId}>
        {children}
        <div className="min-h-4"><SaveStatus state={state} pending={pending} /></div>
      </form>
    </FormIdContext.Provider>
  );
}

/** Labeled box for a header card. */
export function HeaderField({ label, children, wide }: { label: string; children: ReactNode; wide?: boolean }) {
  return (
    <div className={wide ? "sm:col-span-2 lg:col-span-4" : undefined}>
      <div className="text-xs font-medium uppercase tracking-wide text-steel">{label}</div>
      <div className="text-base">{children}</div>
    </div>
  );
}

export type GridColumn = { label: string; right?: boolean; className?: string };

/** A sort/filter/group value per column label, given by each line (`EditableRow values`). */
export type RowValues = Record<string, string | number | null | undefined>;

type GridSettings = { sort: { label: string; dir: 1 | -1 } | null; find: string; groupBy: string };
const NO_SETTINGS: GridSettings = { sort: null, find: "", groupBy: "" };

const asText = (v: RowValues[string]) => (v === null || v === undefined ? "" : String(v));
function compare(a: RowValues[string], b: RowValues[string]) {
  const x = asText(a);
  const y = asText(b);
  if (x === "" || y === "") return x === y ? 0 : x === "" ? 1 : -1; // blanks last
  const nx = Number(x.replace(/[$,]/g, ""));
  const ny = Number(y.replace(/[$,]/g, ""));
  if (!Number.isNaN(nx) && !Number.isNaN(ny)) return nx - ny;
  return x.localeCompare(y, undefined, { numeric: true, sensitivity: "base" });
}

const valuesOf = (n: ReactNode): RowValues | undefined =>
  isValidElement(n) ? (n.props as { values?: RowValues }).values : undefined;

/**
 * The grid. Children are `<tbody>`s: one per line (so a line can have a detail row), then `AddRow`.
 * When the lines give `values` (owner 2026-12-12: the same sorting, filtering and grouping as the list tables),
 * the grid gets a tool bar: **Find in these lines**, **Group by** a column (collapsible groups with counts), and
 * column titles that sort (click again to reverse, a third time back to the record's own order). Settings are
 * remembered per kind of grid in this browser. Rows without values (a fixed first row, the add row) keep their place.
 */
export function LineGrid({ columns, children, testId }: { columns: GridColumn[]; children: ReactNode; testId?: string }) {
  const all = Children.toArray(children);
  const lines = all.filter((n) => valuesOf(n));
  // Rows without values (a fixed first row, "No lines", the add row) keep their place before or after the lines.
  const firstLine = all.findIndex((n) => valuesOf(n));
  const leading = firstLine > 0 ? all.slice(0, firstLine).filter((n) => !valuesOf(n)) : [];
  const rest = all.filter((n, i) => !valuesOf(n) && (firstLine < 0 || i > firstLine));
  const usable = columns.filter((c) => c.label && lines.some((n) => asText(valuesOf(n)![c.label]) !== ""));
  const tools = lines.length > 1 && usable.length > 0;

  const [s, setS] = useState<GridSettings>(NO_SETTINGS);
  const [loaded, setLoaded] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const storeKey = `wm-grid:${testId ?? "grid"}`;
  useEffect(() => {
    try {
      const saved = localStorage.getItem(storeKey);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- reading browser storage after the first render
      if (saved) setS({ ...NO_SETTINGS, ...JSON.parse(saved), find: "" });
    } catch {}
    setLoaded(true);
  }, [storeKey]);
  useEffect(() => {
    if (loaded) localStorage.setItem(storeKey, JSON.stringify({ sort: s.sort, groupBy: s.groupBy }));
  }, [s, loaded, storeKey]);

  const sortBy = (label: string) =>
    setS((cur) => ({
      ...cur,
      sort: cur.sort?.label !== label ? { label, dir: 1 } : cur.sort.dir === 1 ? { label, dir: -1 } : null,
    }));

  let shown = lines;
  if (tools) {
    const find = s.find.trim().toLowerCase();
    if (find) {
      const words = find.split(/\s+/);
      shown = shown.filter((n) => {
        const text = Object.values(valuesOf(n)!).map(asText).join(" ").toLowerCase();
        return words.every((w) => text.includes(w));
      });
    }
    if (s.sort && usable.some((c) => c.label === s.sort!.label)) {
      const { label, dir } = s.sort;
      shown = [...shown].sort((a, b) => dir * compare(valuesOf(a)![label], valuesOf(b)![label]));
    }
  }
  const groupCol = tools && s.groupBy && usable.some((c) => c.label === s.groupBy) ? s.groupBy : "";
  const groups: { key: string; rows: ReactNode[] }[] = [];
  if (groupCol) {
    for (const n of shown) {
      const key = asText(valuesOf(n)![groupCol]) || "(blank)";
      const g = groups.find((x) => x.key === key);
      if (g) g.rows.push(n);
      else groups.push({ key, rows: [n] });
    }
    if (!s.sort || s.sort.label !== groupCol) groups.sort((a, b) => compare(a.key, b.key));
  }
  const toggle = (key: string) =>
    setCollapsed((cur) => {
      const next = new Set(cur);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  return (
    <div className="space-y-1.5">
      {tools && (
        <div className="flex flex-wrap items-center gap-2 text-sm" data-testid={testId ? `${testId}-tools` : "grid-tools"}>
          <input
            type="search"
            aria-label="Find in these lines"
            placeholder="Find in these lines…"
            value={s.find}
            onChange={(e) => setS({ ...s, find: e.target.value })}
            className="w-56 rounded-md border border-slate-300 bg-white px-2 py-1"
          />
          <label className="flex items-center gap-1 text-steel">
            Group by
            <select
              aria-label="Group by"
              value={groupCol}
              onChange={(e) => { setS({ ...s, groupBy: e.target.value }); setCollapsed(new Set()); }}
              className="rounded-md border border-slate-300 bg-white px-2 py-1 text-charcoal"
            >
              <option value="">Nothing</option>
              {usable.map((c) => <option key={c.label} value={c.label}>{c.label}</option>)}
            </select>
          </label>
          {(s.sort || s.find || groupCol) && (
            <button type="button" onClick={() => setS(NO_SETTINGS)} className="rounded-md px-2 py-1 text-charcoal underline decoration-steel/50 underline-offset-2 hover:bg-slate-100">
              Reset
            </button>
          )}
          {s.find && <span className="text-steel" role="status">{shown.length} of {lines.length} lines</span>}
        </div>
      )}
      <div className="overflow-x-auto rounded-lg border border-charcoal/20 bg-white shadow-sm" data-testid={testId}>
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b-[3px] border-safety bg-charcoal text-offwhite">
              {columns.map((c) => {
                const sortable = tools && usable.includes(c);
                const on = sortable && s.sort?.label === c.label ? s.sort.dir : 0;
                return (
                  <th key={c.label} scope="col" aria-sort={on === 1 ? "ascending" : on === -1 ? "descending" : undefined}
                    className={`whitespace-nowrap px-2 py-2 font-semibold ${c.right ? "text-right" : ""} ${c.className ?? ""}`}>
                    {sortable ? (
                      <button type="button" onClick={() => sortBy(c.label)} title="Sort by this column"
                        className={`inline-flex items-center gap-1 hover:text-safety ${c.right ? "flex-row-reverse" : ""}`}>
                        {c.label}
                        <span aria-hidden="true" className={on ? "text-safety" : "text-offwhite/40"}>{on === -1 ? "▼" : on === 1 ? "▲" : "↕"}</span>
                      </button>
                    ) : c.label}
                  </th>
                );
              })}
            </tr>
          </thead>
          {leading}
          {groupCol
            ? groups.map((g) => (
                <Fragment key={`g:${g.key}`}>
                  <tbody data-testid="grid-group">
                    <tr className="border-b border-slate-200 bg-slate-100">
                      <td colSpan={columns.length} className="px-2 py-1.5">
                        <button type="button" onClick={() => toggle(g.key)} aria-expanded={!collapsed.has(g.key)} className="font-semibold">
                          <span aria-hidden="true">{collapsed.has(g.key) ? "▸" : "▾"}</span> {groupCol}: {g.key}{" "}
                          <span className="font-normal text-steel">({g.rows.length})</span>
                        </button>
                      </td>
                    </tr>
                  </tbody>
                  {!collapsed.has(g.key) && g.rows}
                </Fragment>
              ))
            : shown}
          {tools && s.find && shown.length === 0 && (
            <tbody><tr><td colSpan={columns.length} className="px-3 py-3 text-slate-600">No lines match “{s.find}”.</td></tr></tbody>
          )}
          {rest}
        </table>
      </div>
    </div>
  );
}

/**
 * One line of the grid. `cells` are the row's data <td>s (use CellInput/CellSelect in them when
 * `action` is given: it saves the row's inputs). A last cell is added with the save status, the
 * detail toggle and `actions` (e.g. Remove). `detail` opens under the row (receipts, receiving…).
 */
export function EditableRow({
  action, cells, detail, detailOpen = false, detailLabel = "Details", colSpan, testId, actions, className, rowClassName,
}: {
  /** Extra classes for the line's <tbody> (e.g. a heavier border between quote lines). */
  className?: string;
  /** What the grid sorts, filters and groups this line by, per column label (read by LineGrid). */
  values?: RowValues;
  /** Extra classes for the line's own row. */
  rowClassName?: string;
  action?: Action;
  cells: ReactNode;
  detail?: ReactNode;
  detailOpen?: boolean;
  detailLabel?: string;
  /** Number of columns in the grid, for the detail row. */
  colSpan: number;
  testId?: string;
  actions?: ReactNode;
}) {
  const [open, setOpen] = useState(detailOpen);
  const [seenOpen, setSeenOpen] = useState(detailOpen);
  if (seenOpen !== detailOpen) { setSeenOpen(detailOpen); setOpen(detailOpen); }
  const id = useId();
  const tools = (
    <div className="flex items-center justify-end gap-1">
      {detail && (
        <button type="button" onClick={() => setOpen(!open)} aria-expanded={open}
          className="rounded px-2 py-1 text-xs text-charcoal underline decoration-steel/50 underline-offset-2 hover:bg-slate-100">
          {open ? `Hide ${detailLabel.toLowerCase()}` : detailLabel}
        </button>
      )}
      {actions}
    </div>
  );
  return (
    <tbody data-testid={testId} className={`border-b border-slate-200 last:border-b-0 ${className ?? ""}`}>
      <tr className={`align-top ${rowClassName ?? "hover:bg-offwhite/60"}`}>
        <FormIdContext.Provider value={action ? id : undefined}>
          {cells}
          <td className="whitespace-nowrap px-2 py-1.5 text-right">
            {action ? <RowSaver id={id} action={action} /> : null}
            {tools}
          </td>
        </FormIdContext.Provider>
      </tr>
      {detail && open && (
        <tr className="bg-offwhite/50">
          <td colSpan={colSpan} className="px-4 py-3">{detail}</td>
        </tr>
      )}
    </tbody>
  );
}

function RowSaver({ id, action }: { id: string; action: Action }) {
  const { state, pending, onSubmit } = useSaver(action);
  return (
    <>
      <form id={id} onSubmit={onSubmit} className="hidden" />
      <div className="text-right"><SaveStatus state={state} pending={pending} /></div>
    </>
  );
}

/**
 * The "add a line" row at the bottom of the grid. `cells` holds the inputs (CellInput/CellSelect or
 * plain inputs with `form={formId}`); a render function gets the form id for plain inputs.
 */
export function AddRow({
  action, cells, button = "Add line", testId = "add-line-row", note,
}: {
  action: Action;
  cells: (formId: string) => ReactNode;
  button?: string;
  testId?: string;
  note?: ReactNode;
}) {
  const [state, dispatch, pending] = useActionState(action, undefined);
  const id = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const [round, setRound] = useState(0);
  const [seen, setSeen] = useState(state);
  if (state !== seen) {
    setSeen(state);
    if (state && !state.error && !state.fields) setRound(round + 1);
  }
  // After a line is added, start the next one in the first box.
  const bodyRef = useRef<HTMLTableSectionElement>(null);
  useEffect(() => {
    if (round > 0) bodyRef.current?.querySelector<HTMLElement>("input:not([type=hidden]), select")?.focus();
  }, [round]);
  const err = state?.fields ? Object.values(state.fields)[0] : state?.error;
  return (
    <FormIdContext.Provider value={id}>
      <tbody ref={bodyRef} data-testid={testId} data-add-row className="border-t-2 border-dashed border-slate-300 bg-safety/5" key={round}>
        <tr className="align-top">
          {cells(id)}
          <td className="px-2 py-1.5 text-right">
            <form
              id={id}
              ref={formRef}
              onSubmit={(e) => {
                e.preventDefault();
                const fd = new FormData(e.currentTarget);
                startTransition(() => dispatch(fd));
              }}
            />
            <button type="submit" form={id} disabled={pending}
              className="whitespace-nowrap rounded-md bg-safety px-3 py-1.5 text-sm font-medium text-charcoal hover:bg-safety-dark disabled:opacity-60">
              {pending ? "Adding…" : button}
            </button>
          </td>
        </tr>
        {(err || note) && (
          <tr>
            <td colSpan={99} className="px-3 pb-2 text-xs">
              {err ? <span role="alert" className="text-red-700">{err}</span> : <span className="text-steel">{note}</span>}
            </td>
          </tr>
        )}
      </tbody>
    </FormIdContext.Provider>
  );
}

/** A plain input for the add row (no save-on-leave; Enter adds the line). */
export function AddInput({ label, className, ...props }: InputHTMLAttributes<HTMLInputElement> & { label: string }) {
  const form = useContext(FormIdContext);
  return (
    <input
      {...props}
      form={form}
      aria-label={label}
      onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); e.currentTarget.form?.requestSubmit(); } }}
      className={`${width(className)} min-w-0 rounded border border-slate-300 bg-white px-1.5 py-1 focus:border-charcoal focus:outline-none focus:ring-2 focus:ring-safety/60 ${className ?? ""}`}
    />
  );
}

export function AddSelect({
  label, options, className, ...props
}: SelectHTMLAttributes<HTMLSelectElement> & { label: string; options: { value: string; label: string }[] }) {
  const form = useContext(FormIdContext);
  return (
    <select {...props} form={form} aria-label={label}
      className={`${width(className)} min-w-0 rounded border border-slate-300 bg-white px-1.5 py-1 focus:border-charcoal focus:outline-none focus:ring-2 focus:ring-safety/60 ${className ?? ""}`}>
      {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
}

// ---------- collapsible sections (a line's routing, services, pricing, charges…) ----------

const SectionsContext = createContext<{ open: boolean; version: number }>({ open: true, version: 0 });

/**
 * Wrap a record's lines so "Open all" / "Close all" (SectionsToggle) reach every GridSection inside.
 * `defaultOpen` = whether sections start open (quotes start closed); sections added later follow the last
 * "Open all" / "Close all".
 */
export function SectionsProvider({ children, defaultOpen = true }: { children: ReactNode; defaultOpen?: boolean }) {
  const [state, setState] = useState({ open: defaultOpen, version: 0 });
  return (
    <SectionsContext.Provider value={state}>
      <SectionsSetter.Provider value={(open) => setState((s) => ({ open, version: s.version + 1 }))}>{children}</SectionsSetter.Provider>
    </SectionsContext.Provider>
  );
}

const SectionsSetter = createContext<(open: boolean) => void>(() => {});

export function SectionsToggle() {
  const set = useContext(SectionsSetter);
  const cls = "rounded px-2 py-1 text-xs text-charcoal underline decoration-steel/50 underline-offset-2 hover:bg-slate-100";
  return (
    <span className="inline-flex gap-1">
      <button type="button" className={cls} onClick={() => set(true)}>Open all sections</button>
      <button type="button" className={cls} onClick={() => set(false)}>Close all sections</button>
    </span>
  );
}

/**
 * A sub-heading bar that opens and closes what is under it (click the bar). Shows a short summary
 * ("3 steps", "$290.00") so a closed section still says what's in it.
 */
export function GridSection({
  title, summary, children, defaultOpen, testId,
}: { title: string; summary?: ReactNode; children: ReactNode; defaultOpen?: boolean; testId?: string }) {
  const all = useContext(SectionsContext);
  const [open, setOpen] = useState(defaultOpen ?? all.open);
  const [seen, setSeen] = useState(all.version);
  if (seen !== all.version) { setSeen(all.version); setOpen(all.open); }
  return (
    <section className="overflow-hidden rounded-md border border-slate-300 bg-white" data-testid={testId}>
      <h4>
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}
          className="flex w-full items-center gap-2 border-l-4 border-safety bg-slate-200/70 px-3 py-1.5 text-left text-sm font-semibold text-charcoal hover:bg-slate-200">
          <span aria-hidden className="inline-block w-3 text-xs">{open ? "▼" : "▶"}</span>
          {title}
          {summary !== undefined && <span className="font-normal text-slate-600">· {summary}</span>}
        </button>
      </h4>
      {open && <div className="p-2">{children}</div>}
    </section>
  );
}
