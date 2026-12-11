import { Prisma } from "@/generated/prisma/client";

/**
 * Bill-of-materials arithmetic, kept free of the database so it can be tested by hand.
 * All quantities and costs are exact decimals.
 */

export type BomPart = {
  id: string;
  type: "MANUFACTURED" | "PURCHASED";
  stockUnit: string;
  buyToStockFactor: Prisma.Decimal | string; // stock units in one buy unit
  unitCost: Prisma.Decimal | string | null; // cost per buy unit (purchased parts)
};

export type BomEdge = { parentPartId: string; componentPartId: string; quantityPer: Prisma.Decimal | string; operationId?: string | null };

export type ExplodedRow = {
  level: number; // 1 = directly in the top part
  partId: string;
  parentPartId: string;
  quantityPer: Prisma.Decimal; // per one of its parent
  quantityPerTop: Prisma.Decimal; // per one of the top part
  operationId: string | null; // the parent's routing step that uses it
  /** Purchased parts only: cost for one of the top part; null when the part has no cost yet. */
  extendedCost: Prisma.Decimal | null;
};

export const MAX_BOM_DEPTH = 25;

const D = (v: Prisma.Decimal | string) => new Prisma.Decimal(v);

/** Cost of one stock unit: cost per buy unit ÷ stock units per buy unit. */
export function costPerStockUnit(p: BomPart): Prisma.Decimal | null {
  if (p.unitCost === null) return null;
  const factor = D(p.buyToStockFactor);
  if (factor.lte(0)) return null;
  return D(p.unitCost).div(factor);
}

/**
 * Lists every component at every level under `topId`, in BOM order, with quantities multiplied
 * down the levels. Purchased parts get an extended cost. Stops (and throws) on a loop or if the
 * structure is deeper than MAX_BOM_DEPTH, so bad data can never hang the app.
 */
export function explode(
  topId: string,
  edges: BomEdge[],
  parts: Map<string, BomPart>,
): { rows: ExplodedRow[]; materialCost: Prisma.Decimal; missingCost: number } {
  const children = new Map<string, BomEdge[]>();
  for (const e of edges) {
    const list = children.get(e.parentPartId) ?? [];
    list.push(e);
    children.set(e.parentPartId, list);
  }
  const rows: ExplodedRow[] = [];
  let materialCost = new Prisma.Decimal(0);
  let missingCost = 0;

  const walk = (parentId: string, multiplier: Prisma.Decimal, level: number, path: Set<string>) => {
    if (level > MAX_BOM_DEPTH) throw new Error("Bill of materials is too deep.");
    for (const e of children.get(parentId) ?? []) {
      if (path.has(e.componentPartId)) throw new Error("Bill of materials contains a loop.");
      const part = parts.get(e.componentPartId);
      if (!part) continue;
      const qtyPer = D(e.quantityPer);
      const qtyTop = qtyPer.mul(multiplier);
      let extendedCost: Prisma.Decimal | null = null;
      if (part.type === "PURCHASED") {
        const unit = costPerStockUnit(part);
        if (unit === null) missingCost++;
        else {
          extendedCost = unit.mul(qtyTop);
          materialCost = materialCost.add(extendedCost);
        }
      }
      rows.push({ level, partId: part.id, parentPartId: parentId, quantityPer: qtyPer, quantityPerTop: qtyTop, extendedCost, operationId: e.operationId ?? null });
      if (part.type === "MANUFACTURED") {
        path.add(part.id);
        walk(part.id, qtyTop, level + 1, path);
        path.delete(part.id);
      }
    }
  };
  walk(topId, new Prisma.Decimal(1), 1, new Set([topId]));
  return { rows, materialCost, missingCost };
}

/**
 * Whether adding `componentId` under `parentId` would make a loop: true when the component is
 * the parent itself, or the parent already appears somewhere below the component.
 */
export function wouldCreateLoop(parentId: string, componentId: string, edges: BomEdge[]): boolean {
  if (parentId === componentId) return true;
  const children = new Map<string, string[]>();
  for (const e of edges) {
    const list = children.get(e.parentPartId) ?? [];
    list.push(e.componentPartId);
    children.set(e.parentPartId, list);
  }
  const seen = new Set<string>();
  const stack = [componentId];
  while (stack.length) {
    const id = stack.pop()!;
    if (id === parentId) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    stack.push(...(children.get(id) ?? []));
  }
  return false;
}
