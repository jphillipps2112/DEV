import { db } from "@/server/db/client";
import { signUp } from "@/server/services/accounts";

/** Empties the test database. Guarded so it can never run against another database. */
export async function resetDb() {
  if (!/_test(\?|$)/.test(process.env.DATABASE_URL ?? "")) {
    throw new Error("resetDb only runs against a *_test database");
  }
  await db.$executeRawUnsafe(
    'TRUNCATE "TimeEntry", "RecordImage", "PoLineAllocation", "JobRequirement", "EmployeeWorkCenter", "Employee", "RateClass", "ScrapReasonCode", "WorkCenterAlternate", "WorkCenterRate", "BillingRate", "QuoteLineCharge", "QuoteMaterial", "SalesOrderLineCharge", "MiscCharge", "ShopCalendar", "ShopDay", "WorkCenterWeek", "WorkCenterDay", "RfqLineRequirement", "RfqLine", "Rfq", "RfqRequest", "PoReceipt", "Receiver", "PurchaseOrderLine", "PurchaseOrder", "SupplierContact", "Supplier", "StockMove", "InventoryLot", "JobMaterial", "BomLine", "PartOperation", "ShipmentLine", "Shipment", "JobOperation", "Job", "SalesOrderLine", "SalesOrder", "QuoteQuantity", "QuoteOutsideService", "QuoteOperation", "QuoteLine", "Quote", "Part", "ProductClass", "Contact", "CustomerLocation", "Customer", "WorkCenter", "Session", "Membership", "User", "Company" RESTART IDENTITY CASCADE',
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

/**
 * Buys a job's outside-service steps on a PO and receives them, so their cost lands on the job
 * (outside services cost the job when their PO line is received). Receives `quantity` pieces
 * per step (default: the job's make quantity) at the step's planned price.
 */
export async function buyOutsideSteps(ctx: { companyId: string; userId: string; role: string; userName?: string }, jobId: string, quantity?: string) {
  const { createSupplier } = await import("@/server/services/suppliers");
  const { listRequirements, createPoFromRequirements } = await import("@/server/services/requirements");
  const { getPurchaseOrder, markOrdered, receivePoLine } = await import("@/server/services/purchasing");
  const { getJob } = await import("@/server/services/jobs");
  const c = ctx as never;
  const job = await getJob(c, jobId);
  const reqs = (await listRequirements(c)).filter((r) => r.job.id === jobId && /^Step \d+:/.test(r.description));
  if (reqs.length === 0) throw new Error("This job has no outside-service requests to buy.");
  const supplier = await createSupplier(c, { name: `Outside Co ${jobId.slice(0, 6)}` });
  const poId = await createPoFromRequirements(c, { supplierId: supplier.id, requirementIds: reqs.map((r) => r.id) });
  await markOrdered(c, poId);
  for (const line of (await getPurchaseOrder(c, poId)).lines) {
    await receivePoLine(c, line.id, { quantity: quantity ?? String(job.quantity) });
  }
}
