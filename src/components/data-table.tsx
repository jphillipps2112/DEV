"use client";

import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { formatMoney } from "@/lib/money";
import { compareDecimalStrings, groupDigits, sumDecimalStrings, toCents } from "@/lib/decimal-string";

/**
 * The list table used on every list screen: sort by clicking a column title; each column's ▾ menu
 * sorts, filters (search + tick the values to show) and groups ("Group by this column", nested,
 * collapsible, with counts and subtotals). Settings are remembered per table in this browser.
 * Money and quantity totals are exact (decimal strings, never floating point).
 */

export type ColumnKind = "text" | "number" | "money" | "date";

export type Column = {
  key: string;
  label: string;
  kind?: ColumnKind;
  /** Show a subtotal on group rows and a grand total (number and money columns). */
  total?: boolean;
  /** Can be grouped by (default: text and date columns). */
  groupable?: boolean;
  /** Not sortable/filterable (e.g. buttons). */
  plain?: boolean;
  className?: string;
};

export type Row = {
  id: string;
  /** Sort/filter/group values: text, decimal strings or ISO dates ("2027-03-01"). */
  values: Record<string, string | number | null>;
  /** How to show a cell, when not just the value (links, badges, forms). */
  cells?: Record<string, ReactNode>;
  /** Text for a value in filters and group headings, when not the value itself (e.g. a status label). */
  labels?: Record<string, string>;
  testId?: string;
  className?: string;
};

type Sort = { key: string; dir: "asc" | "desc" } | null;
type Settings = { sort: Sort; filters: Record<string, { text?: string; only?: string[] }>; groupBy: string[] };
const EMPTY: Settings = { sort: null, filters: {}, groupBy: [] };

const dateFmt = (iso: string) => {
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
};

function textOf(col: Column, row: Row): string {
  const label = row.labels?.[col.key];
  if (label !== undefined) return label;
  const v = row.values[col.key];
  if (v === null || v === undefined || v === "") return "";
  if (col.kind === "date") return dateFmt(String(v));
  if (col.kind === "money") return formatMoney(toCents(String(v)));
  if (col.kind === "number") return groupDigits(String(v));
  return String(v);
}

function compare(col: Column, a: Row, b: Row): number {
  const x = a.values[col.key];
  const y = b.values[col.key];
  const xe = x === null || x === undefined || x === "";
  const ye = y === null || y === undefined || y === "";
  if (xe || ye) return xe && ye ? 0 : xe ? 1 : -1; // blanks last
  if (col.kind === "number" || col.kind === "money") return compareDecimalStrings(String(x), String(y));
  if (col.kind === "date") return String(x).localeCompare(String(y));
  return textOf(col, a).localeCompare(textOf(col, b), "en", { numeric: true, sensitivity: "base" });
}

const totalText = (col: Column, rows: Row[]) => {
  const sum = sumDecimalStrings(rows.map((r) => r.values[col.key] as string | number | null));
  return col.kind === "money" ? formatMoney(toCents(sum)) : groupDigits(sum);
};

type Group = { path: string; col: Column; label: string; rows: Row[]; children: Group[] | null };

function buildGroups(rows: Row[], cols: Column[], prefix = ""): Group[] | null {
  if (cols.length === 0) return null;
  const [col, ...rest] = cols;
  const map = new Map<string, Row[]>();
  for (const r of rows) {
    const label = textOf(col, r) || "(blank)";
    map.set(label, [...(map.get(label) ?? []), r]);
  }
  return [...map.entries()].map(([label, rs]) => {
    const path = `${prefix}/${col.key}=${label}`;
    return { path, col, label, rows: rs, children: buildGroups(rs, rest, path) };
  });
}

export function DataTable({
  id, columns, rows, empty = "Nothing here.",
}: { id: string; columns: Column[]; rows: Row[]; empty?: ReactNode }) {
  const [s, setS] = useState<Settings>(EMPTY);
  const [loaded, setLoaded] = useState(false);
  const [menu, setMenu] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const storeKey = `wm-table:${id}`;

  // Remember settings per table in this browser.
  useEffect(() => {
    try {
      const saved = localStorage.getItem(storeKey);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- reading browser storage after the first render
      if (saved) setS({ ...EMPTY, ...JSON.parse(saved) });
    } catch {}
    setLoaded(true);
  }, [storeKey]);
  useEffect(() => {
    if (loaded) localStorage.setItem(storeKey, JSON.stringify(s));
  }, [s, loaded, storeKey]);

  const colByKey = useMemo(() => new Map(columns.map((c) => [c.key, c])), [columns]);
  const groupCols = s.groupBy.map((k) => colByKey.get(k)).filter((c): c is Column => !!c);
  const hasTotals = columns.some((c) => c.total);

  const shown = useMemo(() => {
    let out = rows.filter((r) =>
      Object.entries(s.filters).every(([key, f]) => {
        const col = colByKey.get(key);
        if (!col) return true;
        const t = textOf(col, r);
        if (f.text && !t.toLowerCase().includes(f.text.toLowerCase())) return false;
        if (f.only && !f.only.includes(t || "(blank)")) return false;
        return true;
      }),
    );
    const sortCol = s.sort ? colByKey.get(s.sort.key) : undefined;
    if (sortCol) {
      const dir = s.sort!.dir === "asc" ? 1 : -1;
      out = [...out].sort((a, b) => compare(sortCol, a, b) * dir);
    }
    // Groups follow the sort of their own column when it's sorted, otherwise A→Z.
    if (groupCols.length) {
      out = [...out].sort((a, b) => {
        for (const g of groupCols) {
          const d = compare(g, a, b) * (s.sort?.key === g.key && s.sort.dir === "desc" ? -1 : 1);
          if (d) return d;
        }
        return 0;
      });
    }
    return out;
  }, [rows, s, colByKey, groupCols]);

  const groups = useMemo(() => buildGroups(shown, groupCols), [shown, groupCols]);
  const filtered = Object.values(s.filters).some((f) => f.text || f.only);

  const toggleSort = (key: string) =>
    setS((p) => ({
      ...p,
      sort: p.sort?.key !== key ? { key, dir: "asc" } : p.sort.dir === "asc" ? { key, dir: "desc" } : null,
    }));
  const setFilter = (key: string, f: { text?: string; only?: string[] } | null) =>
    setS((p) => {
      const filters = { ...p.filters };
      if (!f || (!f.text && !f.only)) delete filters[key];
      else filters[key] = f;
      return { ...p, filters };
    });
  const toggleGroup = (key: string) =>
    setS((p) => ({ ...p, groupBy: p.groupBy.includes(key) ? p.groupBy.filter((k) => k !== key) : [...p.groupBy, key] }));

  const cell = (col: Column, r: Row) => r.cells?.[col.key] ?? textOf(col, r);
  const right = (c: Column) => c.kind === "number" || c.kind === "money";

  const renderRows = (rs: Row[]) =>
    rs.map((r) => (
      <tr key={r.id} className={`border-t border-slate-100 even:bg-offwhite/60 hover:bg-safety/10 ${r.className ?? ""}`} data-testid={r.testId}>
        {groupCols.length > 0 && <td className="w-4" />}
        {columns.map((c) => (
          <td key={c.key} className={`px-3 py-2 align-top ${right(c) ? "text-right tabular-nums" : ""} ${c.className ?? ""}`}>{cell(c, r)}</td>
        ))}
      </tr>
    ));

  const renderGroups = (gs: Group[], depth: number): ReactNode =>
    gs.map((g) => {
      const open = !collapsed.has(g.path);
      return (
        <Fragment key={g.path}>
          <tr className={depth === 0 ? "bg-steel-light/60" : "bg-steel-light/30"} data-testid="table-group">
            <td colSpan={columns.length + 1} className="border-l-4 border-safety px-3 py-1.5" style={{ paddingLeft: `${0.75 + depth * 1.25}rem` }}>
              <button
                type="button"
                onClick={() => setCollapsed((c) => { const n = new Set(c); if (n.has(g.path)) n.delete(g.path); else n.add(g.path); return n; })}
                className="flex w-full flex-wrap items-center gap-x-3 text-left text-sm"
                aria-expanded={open}
              >
                <span aria-hidden className="w-3 text-steel">{open ? "▾" : "▸"}</span>
                <span className="text-xs uppercase tracking-wide text-steel">{g.col.label}</span>
                <span className="font-semibold">{g.label}</span>
                <span className="rounded-full bg-charcoal px-2 text-xs text-offwhite">{g.rows.length}</span>
                {columns.filter((c) => c.total).map((c) => (
                  <span key={c.key} className="text-xs text-charcoal-light">
                    {c.label}: <span className="font-semibold tabular-nums">{totalText(c, g.rows)}</span>
                  </span>
                ))}
              </button>
            </td>
          </tr>
          {open && (g.children ? renderGroups(g.children, depth + 1) : renderRows(g.rows))}
        </Fragment>
      );
    });

  return (
    <div className="space-y-2">
      {(groupCols.length > 0 || filtered || s.sort) && (
        <div className="flex flex-wrap items-center gap-2 text-xs" data-testid="table-settings">
          {groupCols.length > 0 && (
            <span className="flex flex-wrap items-center gap-1">
              <span className="text-steel">Grouped by</span>
              {groupCols.map((c) => (
                <button key={c.key} type="button" onClick={() => toggleGroup(c.key)} className="rounded-full bg-charcoal px-2 py-0.5 text-offwhite hover:bg-charcoal-light" title="Stop grouping by this">
                  {c.label} ×
                </button>
              ))}
            </span>
          )}
          {filtered && (
            <span className="flex flex-wrap items-center gap-1">
              <span className="text-steel">Filtered</span>
              {Object.keys(s.filters).map((k) => (
                <button key={k} type="button" onClick={() => setFilter(k, null)} className="rounded-full bg-safety px-2 py-0.5 text-charcoal hover:bg-safety-dark">
                  {colByKey.get(k)?.label} ×
                </button>
              ))}
            </span>
          )}
          <span className="text-steel">{shown.length === rows.length ? `${rows.length} rows` : `${shown.length} of ${rows.length} rows`}</span>
          <button type="button" onClick={() => { setS(EMPTY); setCollapsed(new Set()); }} className="text-charcoal underline decoration-steel/50 underline-offset-2">Reset table</button>
        </div>
      )}
      <div className="overflow-x-auto rounded-lg border border-charcoal/20 bg-white shadow-sm">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b-[3px] border-safety bg-charcoal text-offwhite">
              {groupCols.length > 0 && <th className="w-4" />}
              {columns.map((c) => (
                <th key={c.key} scope="col" className={`relative whitespace-nowrap px-3 py-2 font-semibold ${right(c) ? "text-right" : ""}`}>
                  {c.plain ? (
                    c.label
                  ) : (
                    <span className={`inline-flex items-center gap-1 ${right(c) ? "flex-row-reverse" : ""}`}>
                      <button type="button" onClick={() => toggleSort(c.key)} className="hover:text-safety" title="Sort">
                        {c.label}
                        <span aria-hidden className="ml-1 text-safety">{s.sort?.key === c.key ? (s.sort.dir === "asc" ? "▲" : "▼") : ""}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setMenu(menu === c.key ? null : c.key)}
                        className={`rounded px-1 text-xs ${s.filters[c.key] || s.groupBy.includes(c.key) ? "bg-safety text-charcoal" : "text-steel-light hover:bg-charcoal-light hover:text-safety"}`}
                        aria-label={`Column options: ${c.label}`}
                        aria-expanded={menu === c.key}
                      >
                        ▾
                      </button>
                    </span>
                  )}
                  {menu === c.key && (
                    <ColumnMenu
                      col={c}
                      values={[...new Set(rows.map((r) => textOf(c, r) || "(blank)"))].sort((a, b) => a.localeCompare(b, "en", { numeric: true }))}
                      filter={s.filters[c.key]}
                      grouped={s.groupBy.includes(c.key)}
                      groupable={c.groupable ?? (c.kind === undefined || c.kind === "text" || c.kind === "date")}
                      alignRight={right(c)}
                      onSort={(dir) => setS((p) => ({ ...p, sort: { key: c.key, dir } }))}
                      onFilter={(f) => setFilter(c.key, f)}
                      onGroup={() => toggleGroup(c.key)}
                      onClose={() => setMenu(null)}
                    />
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.length === 0 ? (
              <tr><td colSpan={columns.length + 1} className="px-3 py-4 text-slate-600">{rows.length === 0 ? empty : "No rows match the filters."}</td></tr>
            ) : groups ? (
              renderGroups(groups, 0)
            ) : (
              renderRows(shown)
            )}
          </tbody>
          {hasTotals && shown.length > 0 && (
            <tfoot>
              <tr className="border-t-2 border-charcoal bg-offwhite font-semibold">
                {groupCols.length > 0 && <td />}
                {columns.map((c, i) => (
                  <td key={c.key} className={`px-3 py-2 ${right(c) ? "text-right tabular-nums" : ""}`} data-testid={c.total ? `table-total-${c.key}` : undefined}>
                    {c.total ? totalText(c, shown) : i === 0 ? "Total" : ""}
                  </td>
                ))}
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </div>
  );
}

function ColumnMenu({
  col, values, filter, grouped, groupable, alignRight, onSort, onFilter, onGroup, onClose,
}: {
  col: Column;
  values: string[];
  filter?: { text?: string; only?: string[] };
  grouped: boolean;
  groupable: boolean;
  alignRight: boolean;
  onSort: (dir: "asc" | "desc") => void;
  onFilter: (f: { text?: string; only?: string[] } | null) => void;
  onGroup: () => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const away = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) onClose(); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, [onClose]);
  const only = filter?.only ?? values;
  const tick = (v: string) => {
    const next = only.includes(v) ? only.filter((x) => x !== v) : [...only, v];
    onFilter({ text: filter?.text, only: next.length === values.length ? undefined : next });
  };
  const numeric = col.kind === "number" || col.kind === "money";
  return (
    <div
      ref={ref}
      role="dialog"
      aria-label={`${col.label} column`}
      className={`absolute top-full z-20 mt-1 flex w-64 flex-col gap-3 whitespace-normal rounded-lg border border-charcoal/20 bg-white p-3 text-left text-sm font-normal text-charcoal shadow-lg ${alignRight ? "right-0" : "left-0"}`}
    >
      <div className="flex gap-1">
        <button type="button" onClick={() => onSort("asc")} className="flex-1 rounded border border-slate-300 px-2 py-1 hover:bg-offwhite">
          {numeric ? "Low → high" : col.kind === "date" ? "Oldest first" : "A → Z"}
        </button>
        <button type="button" onClick={() => onSort("desc")} className="flex-1 rounded border border-slate-300 px-2 py-1 hover:bg-offwhite">
          {numeric ? "High → low" : col.kind === "date" ? "Newest first" : "Z → A"}
        </button>
      </div>
      {groupable && (
        <button type="button" onClick={() => { onGroup(); onClose(); }} className="w-full rounded bg-charcoal px-2 py-1 text-offwhite hover:bg-charcoal-light">
          {grouped ? "Stop grouping by this" : "Group by this column"}
        </button>
      )}
      <input
        autoFocus
        value={filter?.text ?? ""}
        onChange={(e) => onFilter({ text: e.target.value || undefined, only: filter?.only })}
        placeholder={`Search ${col.label.toLowerCase()}…`}
        aria-label={`Search in column ${col.label}`}
        className="w-full rounded border border-slate-300 px-2 py-1"
      />
      {values.length <= 40 && (
        <div className="max-h-48 space-y-1 overflow-y-auto">
          <div className="flex gap-2 text-xs">
            <button type="button" className="underline" onClick={() => onFilter({ text: filter?.text })}>All</button>
            <button type="button" className="underline" onClick={() => onFilter({ text: filter?.text, only: [] })}>None</button>
          </div>
          {values.map((v) => (
            <label key={v} className="flex items-center gap-2">
              <input type="checkbox" checked={only.includes(v)} onChange={() => tick(v)} />
              <span className="truncate">{v}</span>
            </label>
          ))}
        </div>
      )}
      {filter && (
        <button type="button" onClick={() => onFilter(null)} className="text-xs text-charcoal underline">Clear this filter</button>
      )}
    </div>
  );
}
