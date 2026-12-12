import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Structure rules for the database, checked on the schema file itself so a new table or column can't quietly break
 * them. They matter most once outside programs (the planned API and MCP server) read and write through the services:
 * the database must refuse anything that would mix companies or point at nothing.
 */
const schema = readFileSync(new URL("../../prisma/schema.prisma", import.meta.url), "utf8");

type Model = { name: string; body: string; fields: Map<string, string>; blocks: string[][] };
const models: Model[] = [...schema.matchAll(/^model (\w+) \{\n([\s\S]*?)^\}/gm)].map(([, name, body]) => {
  const fields = new Map<string, string>();
  for (const raw of body.split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("//") || line.startsWith("@@")) continue;
    const [field, type] = line.split(/\s+/);
    if (type) fields.set(field, line);
  }
  const blocks = [...body.matchAll(/@@(?:index|unique|id)\(\[([^\]]*)\]/g)].map((m) => m[1].split(",").map((c) => c.trim()));
  return { name, body, fields, blocks };
});
const byName = new Map(models.map((m) => [m.name, m]));
const isTenant = (m: Model) => /^\s+companyId\s+String\b/m.test(m.body);

/** Every link a model makes to another table: the field, the table it points at, and the columns it uses. */
function links(m: Model) {
  const out: { field: string; target: string; columns: string[] }[] = [];
  for (const [field, line] of m.fields) {
    const rel = /@relation\(([^)]*)\)/.exec(line);
    const cols = rel && /fields:\s*\[([^\]]*)\]/.exec(rel[1]);
    if (!cols) continue;
    out.push({ field, target: line.split(/\s+/)[1].replace(/[?[\]]/g, ""), columns: cols[1].split(",").map((c) => c.trim()) });
  }
  return out;
}

/**
 * Columns that name another record without a database link, on purpose:
 * - RecordImage.recordId points at a customer, supplier, part, employee or work center (the kind says which);
 * - RfqLine.quoteMaterialId / quoteOutsideId: a quote row can be removed, and the RFQ line then just loses the link.
 */
const PLAIN_IDS = new Set(["RecordImage.recordId", "RfqLine.quoteMaterialId", "RfqLine.quoteOutsideId"]);

describe("database structure", () => {
  it("has company data in tables that carry the company", () => {
    const tenant = models.filter(isTenant).map((m) => m.name);
    expect(tenant.length).toBeGreaterThan(50);
    // Only the platform tables (logins and the companies themselves) have no company column.
    expect(models.filter((m) => !isTenant(m)).map((m) => m.name).sort()).toEqual(["Company", "User"]);
  });

  it("links company records only within the same company", () => {
    const loose = models.filter(isTenant).flatMap((m) =>
      links(m)
        .filter((l) => byName.get(l.target) && isTenant(byName.get(l.target)!) && !l.columns.includes("companyId"))
        .map((l) => `${m.name}.${l.field} → ${l.target}`),
    );
    expect(loose).toEqual([]);
  });

  it("lets every linked-to record be found by company and id", () => {
    const missing = models.flatMap((m) =>
      links(m)
        .filter((l) => l.columns.length === 2 && l.columns[0] === "companyId")
        .filter((l) => !byName.get(l.target)!.blocks.some((b) => b.join() === "companyId,id"))
        .map((l) => `${l.target} (from ${m.name}.${l.field})`),
    );
    expect(missing).toEqual([]);
  });

  it("indexes every link, so lookups and deletes stay fast as data grows", () => {
    const starts = (m: Model, cols: string[]) =>
      m.blocks.some((b) => cols.every((c, i) => b[i] === c)) ||
      (cols.length === 1 && /@(id|unique)\b/.test(m.fields.get(cols[0]) ?? ""));
    // A link on (companyId, x) is also served by an index that starts with x alone (e.g. a unique x).
    const covered = (m: Model, cols: string[]) => starts(m, cols) || (cols[0] === "companyId" && cols.length > 1 && starts(m, cols.slice(1)));
    const missing = models.flatMap((m) =>
      links(m)
        .filter((l) => !covered(m, l.columns))
        .map((l) => `${m.name}(${l.columns.join(", ")})`),
    );
    expect(missing).toEqual([]);
  });

  it("has no loose record ids: every …Id column is a real link, unless it is on the short list above", () => {
    const loose = models.flatMap((m) => {
      const linked = new Set(links(m).flatMap((l) => l.columns));
      return [...m.fields.entries()]
        .filter(([f, line]) => f.endsWith("Id") && f !== "companyId" && /^\S+\s+String/.test(line) && !linked.has(f))
        .map(([f]) => `${m.name}.${f}`)
        .filter((f) => !PLAIN_IDS.has(f));
    });
    expect(loose).toEqual([]);
  });
});
