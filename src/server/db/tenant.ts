import { db } from "./client";

/**
 * Models that hold a customer company's data. Every one has a `companyId`
 * column. A test (tenant-models.test.ts) fails if a model with `companyId`
 * is missing from this list.
 */
export const TENANT_MODELS: ReadonlySet<string> = new Set([
  "Membership",
  "Customer",
  "Contact",
  "CustomerLocation",
  "SupplierContact",
  "ProductClass",
  "QuoteMaterial",
  "WorkCenter",
  "WorkCenterGroup",
  "WorkCenterAlternate",
  "BillingRate",
  "WorkCenterRate",
  "MiscCharge",
  "QuoteLineCharge",
  "SalesOrderLineCharge",
  "ShopCalendar",
  "ShopDay",
  "WorkCenterWeek",
  "WorkCenterDay",
  "Employee",
  "EmployeeWorkCenter",
  "RateClass",
  "ScrapReasonCode",
  "Part",
  "PartOperation",
  "BomLine",
  "Quote",
  "QuoteLine",
  "QuoteOperation",
  "QuoteOutsideService",
  "QuoteQuantity",
  "Job",
  "SalesOrder",
  "SalesOrderLine",
  "JobOperation",
  "JobMaterial",
  "InventoryLot",
  "StockMove",
  "Supplier",
  "PurchaseOrder",
  "PurchaseOrderLine",
  "PoReceipt",
  "Receiver",
  "Rfq",
  "RfqSupplier",
  "RfqLine",
  "RfqLineRequirement",
  "RfqQuote",
  "PoLineAllocation",
  "JobRequirement",
  "RecordImage",
  "TimeEntry",
  "Shipment",
  "ShipmentLine",
]);

const READ_AND_BULK_OPS = new Set([
  "findUnique",
  "findUniqueOrThrow",
  "findFirst",
  "findFirstOrThrow",
  "findMany",
  "count",
  "aggregate",
  "groupBy",
  "deleteMany",
  "delete",
]);

export class TenantViolationError extends Error {}

type Args = Record<string, unknown> & {
  where?: Record<string, unknown>;
  data?: unknown;
  create?: Record<string, unknown>;
  update?: Record<string, unknown>;
};

function assertNoForeignCompany(data: unknown, companyId: string) {
  if (!data || typeof data !== "object") return;
  const record = data as Record<string, unknown>;
  if ("company" in record) {
    throw new TenantViolationError(
      "Use companyId (set automatically), not a `company` relation, in tenant writes",
    );
  }
  if ("companyId" in record && record.companyId !== companyId) {
    throw new TenantViolationError("Cannot write data for another company");
  }
}

/**
 * A database client that can only see and change one company's data.
 * It adds `companyId` to every query and write on tenant models, and refuses
 * to touch any other model.
 *
 * Creates pass `companyId: ctx.companyId` (Prisma's types require it); this
 * client checks it matches. Writes must use plain id fields (e.g. `userId`), not nested relation
 * objects, because Prisma cannot mix the two with the injected `companyId`.
 */
export function tenantDb(companyId: string) {
  if (!companyId) throw new TenantViolationError("companyId is required");

  return db.$extends({
    name: "tenant-scope",
    query: {
      $allModels: {
        async $allOperations({ model, operation, args, query }) {
          if (!TENANT_MODELS.has(model)) {
            throw new TenantViolationError(
              `${model} is not a tenant model; it cannot be used through tenantDb`,
            );
          }
          const a = { ...(args as Args) };
          // A filter that names a different company is a bug: refuse it loudly.
          assertNoForeignCompany(a.where, companyId);

          if (READ_AND_BULK_OPS.has(operation)) {
            a.where = { ...a.where, companyId };
          } else if (operation === "update" || operation === "updateMany" || operation === "updateManyAndReturn") {
            assertNoForeignCompany(a.data, companyId);
            a.where = { ...a.where, companyId };
          } else if (operation === "create") {
            assertNoForeignCompany(a.data, companyId);
            a.data = { ...(a.data as object), companyId };
          } else if (operation === "createMany" || operation === "createManyAndReturn") {
            const rows = Array.isArray(a.data) ? a.data : [a.data];
            rows.forEach((row) => assertNoForeignCompany(row, companyId));
            a.data = rows.map((row) => ({ ...(row as object), companyId }));
          } else if (operation === "upsert") {
            assertNoForeignCompany(a.create, companyId);
            assertNoForeignCompany(a.update, companyId);
            a.where = { ...a.where, companyId };
            a.create = { ...a.create, companyId };
          } else {
            throw new TenantViolationError(`Operation ${operation} is not allowed through tenantDb`);
          }

          return query(a as typeof args);
        },
      },
    },
  });
}

export type TenantDb = ReturnType<typeof tenantDb>;
