import { db } from "@/server/db/client";
import { signUp } from "@/server/services/accounts";

/** Empties the test database. Guarded so it can never run against another database. */
export async function resetDb() {
  if (!/_test(\?|$)/.test(process.env.DATABASE_URL ?? "")) {
    throw new Error("resetDb only runs against a *_test database");
  }
  await db.$executeRawUnsafe(
    'TRUNCATE "TimeEntry", "RecordImage", "PoLineAllocation", "JobRequirement", "EmployeeWorkCenter", "Employee", "RateClass", "ScrapReasonCode", "WorkCenterGroup", "WorkCenterAlternate", "WorkCenterRate", "BillingRate", "QuoteLineCharge", "QuoteMaterial", "SalesOrderLineCharge", "MiscCharge", "ShopCalendar", "ShopDay", "WorkCenterWeek", "WorkCenterDay", "RfqQuote", "RfqLineRequirement", "RfqLine", "RfqSupplier", "Rfq", "PoReceipt", "Receiver", "PurchaseOrderLine", "PurchaseOrder", "SupplierContact", "Supplier", "StockMove", "InventoryLot", "JobMaterial", "BomLine", "PartOperation", "ShipmentLine", "Shipment", "JobOperation", "Job", "SalesOrderLine", "SalesOrder", "QuoteQuantity", "QuoteOutsideService", "QuoteOperation", "QuoteLine", "Quote", "Part", "ProductClass", "Contact", "CustomerLocation", "Customer", "WorkCenter", "Session", "Membership", "User", "Company" RESTART IDENTITY CASCADE',
  );
}

let n = 0;
/** Creates a company with an Admin and returns an admin context for it. */
export async function makeCompany(name = "Acme Machining") {
  n += 1;
  const { companyId, userId } = await signUp({
    companyName: name,
    name: `Admin ${n}`,
    email: `admin${n}-${Date.now()}@example.com`,
    password: "correct horse battery",
  });
  return { companyId, userId, userName: `Admin ${n}`, role: "ADMIN" as const };
}
