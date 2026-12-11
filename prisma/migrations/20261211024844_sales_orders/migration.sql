-- CreateEnum
CREATE TYPE "SalesOrderStatus" AS ENUM ('OPEN', 'CANCELLED');

-- AlterTable
ALTER TABLE "Job" ADD COLUMN     "salesOrderLineId" TEXT;

-- CreateTable
CREATE TABLE "SalesOrder" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "customerId" TEXT NOT NULL,
    "quoteId" TEXT,
    "customerPo" TEXT,
    "enteredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "needBy" DATE,
    "promiseDate" DATE,
    "shipToName" TEXT NOT NULL,
    "shipToLine1" TEXT,
    "shipToLine2" TEXT,
    "shipToCity" TEXT,
    "shipToState" TEXT,
    "shipToPostal" TEXT,
    "shipToCountry" TEXT,
    "paymentTerms" "PaymentTerms" NOT NULL DEFAULT 'NET_30',
    "notes" TEXT,
    "status" "SalesOrderStatus" NOT NULL DEFAULT 'OPEN',
    "enteredByName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SalesOrder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SalesOrderLine" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "salesOrderId" TEXT NOT NULL,
    "lineNumber" INTEGER NOT NULL,
    "partId" TEXT,
    "freeformNumber" TEXT,
    "freeformDescription" TEXT,
    "quoteLineId" TEXT,
    "quantity" INTEGER NOT NULL,
    "unitPrice" DECIMAL(12,2) NOT NULL,
    "needBy" DATE,
    "promiseDate" DATE,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SalesOrderLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SalesOrder_companyId_customerId_idx" ON "SalesOrder"("companyId", "customerId");

-- CreateIndex
CREATE INDEX "SalesOrder_companyId_status_idx" ON "SalesOrder"("companyId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "SalesOrder_companyId_number_key" ON "SalesOrder"("companyId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "SalesOrder_companyId_id_key" ON "SalesOrder"("companyId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "SalesOrderLine_companyId_salesOrderId_lineNumber_key" ON "SalesOrderLine"("companyId", "salesOrderId", "lineNumber");

-- CreateIndex
CREATE UNIQUE INDEX "SalesOrderLine_companyId_id_key" ON "SalesOrderLine"("companyId", "id");

-- CreateIndex
CREATE INDEX "Job_companyId_salesOrderLineId_idx" ON "Job"("companyId", "salesOrderLineId");

-- AddForeignKey
ALTER TABLE "Job" ADD CONSTRAINT "Job_companyId_salesOrderLineId_fkey" FOREIGN KEY ("companyId", "salesOrderLineId") REFERENCES "SalesOrderLine"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalesOrder" ADD CONSTRAINT "SalesOrder_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalesOrder" ADD CONSTRAINT "SalesOrder_companyId_customerId_fkey" FOREIGN KEY ("companyId", "customerId") REFERENCES "Customer"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalesOrder" ADD CONSTRAINT "SalesOrder_companyId_quoteId_fkey" FOREIGN KEY ("companyId", "quoteId") REFERENCES "Quote"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalesOrderLine" ADD CONSTRAINT "SalesOrderLine_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalesOrderLine" ADD CONSTRAINT "SalesOrderLine_companyId_salesOrderId_fkey" FOREIGN KEY ("companyId", "salesOrderId") REFERENCES "SalesOrder"("companyId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalesOrderLine" ADD CONSTRAINT "SalesOrderLine_companyId_partId_fkey" FOREIGN KEY ("companyId", "partId") REFERENCES "Part"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalesOrderLine" ADD CONSTRAINT "SalesOrderLine_companyId_quoteLineId_fkey" FOREIGN KEY ("companyId", "quoteLineId") REFERENCES "QuoteLine"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;


-- Existing jobs get sales orders: one order per customer + customer PO (jobs without a PO get
-- one order each), one line per main job, at the job's quantity, price and due date.
CREATE TEMP TABLE "_soJobs" AS
SELECT j."id" AS "jobId", j."companyId", j."customerId", j."number", j."createdAt", j."quoteId", j."status",
       j."partId", j."freeformNumber", j."freeformDescription", j."quantity", j."unitPrice", j."dueDate",
       NULLIF(btrim(j."customerPo"), '') AS "po",
       CASE WHEN NULLIF(btrim(j."customerPo"), '') IS NULL THEN 'JOB:' || j."id"
            ELSE 'PO:' || j."customerId" || ':' || btrim(j."customerPo") END AS "grp"
FROM "Job" j
WHERE j."subNumber" = 0;

CREATE TEMP TABLE "_soOrders" AS
SELECT gen_random_uuid()::text AS "id", g."companyId", g."customerId", g."grp",
       1000 + row_number() OVER (PARTITION BY g."companyId" ORDER BY min(g."number")) AS "number",
       min(g."createdAt") AS "enteredAt", max(g."po") AS "po", min(g."quoteId") AS "quoteId",
       bool_and(g."status" = 'CANCELLED') AS "allCancelled"
FROM "_soJobs" g
GROUP BY g."companyId", g."customerId", g."grp";

INSERT INTO "SalesOrder" ("id", "companyId", "number", "customerId", "quoteId", "customerPo", "enteredAt",
  "shipToName", "shipToLine1", "shipToLine2", "shipToCity", "shipToState", "shipToPostal", "shipToCountry",
  "paymentTerms", "status", "createdAt", "updatedAt")
SELECT o."id", o."companyId", o."number", o."customerId", o."quoteId", o."po", o."enteredAt",
  c."name", c."shippingLine1", c."shippingLine2", c."shippingCity", c."shippingState", c."shippingPostalCode", c."shippingCountry",
  c."paymentTerms", CASE WHEN o."allCancelled" THEN 'CANCELLED'::"SalesOrderStatus" ELSE 'OPEN'::"SalesOrderStatus" END,
  o."enteredAt", CURRENT_TIMESTAMP
FROM "_soOrders" o
JOIN "Customer" c ON c."id" = o."customerId" AND c."companyId" = o."companyId";

CREATE TEMP TABLE "_soLines" AS
SELECT gen_random_uuid()::text AS "id", o."id" AS "salesOrderId", j.*,
       row_number() OVER (PARTITION BY o."id" ORDER BY j."number") AS "lineNumber"
FROM "_soJobs" j
JOIN "_soOrders" o ON o."companyId" = j."companyId" AND o."customerId" = j."customerId" AND o."grp" = j."grp";

INSERT INTO "SalesOrderLine" ("id", "companyId", "salesOrderId", "lineNumber", "partId", "freeformNumber",
  "freeformDescription", "quantity", "unitPrice", "promiseDate", "createdAt", "updatedAt")
SELECT l."id", l."companyId", l."salesOrderId", l."lineNumber", l."partId", l."freeformNumber",
  l."freeformDescription", l."quantity", l."unitPrice", l."dueDate", l."createdAt", CURRENT_TIMESTAMP
FROM "_soLines" l;

UPDATE "Job" j SET "salesOrderLineId" = l."id" FROM "_soLines" l WHERE j."id" = l."jobId";

DROP TABLE "_soLines";
DROP TABLE "_soOrders";
DROP TABLE "_soJobs";
