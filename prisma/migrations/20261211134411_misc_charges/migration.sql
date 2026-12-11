-- CreateTable
CREATE TABLE "MiscCharge" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "defaultAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MiscCharge_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "QuoteLineCharge" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "quoteLineId" TEXT NOT NULL,
    "miscChargeId" TEXT,
    "description" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "QuoteLineCharge_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SalesOrderLineCharge" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "salesOrderLineId" TEXT NOT NULL,
    "miscChargeId" TEXT,
    "description" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SalesOrderLineCharge_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "MiscCharge_companyId_name_key" ON "MiscCharge"("companyId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "MiscCharge_companyId_id_key" ON "MiscCharge"("companyId", "id");

-- CreateIndex
CREATE INDEX "QuoteLineCharge_companyId_quoteLineId_idx" ON "QuoteLineCharge"("companyId", "quoteLineId");

-- CreateIndex
CREATE INDEX "SalesOrderLineCharge_companyId_salesOrderLineId_idx" ON "SalesOrderLineCharge"("companyId", "salesOrderLineId");

-- AddForeignKey
ALTER TABLE "MiscCharge" ADD CONSTRAINT "MiscCharge_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QuoteLineCharge" ADD CONSTRAINT "QuoteLineCharge_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QuoteLineCharge" ADD CONSTRAINT "QuoteLineCharge_companyId_quoteLineId_fkey" FOREIGN KEY ("companyId", "quoteLineId") REFERENCES "QuoteLine"("companyId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QuoteLineCharge" ADD CONSTRAINT "QuoteLineCharge_companyId_miscChargeId_fkey" FOREIGN KEY ("companyId", "miscChargeId") REFERENCES "MiscCharge"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalesOrderLineCharge" ADD CONSTRAINT "SalesOrderLineCharge_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalesOrderLineCharge" ADD CONSTRAINT "SalesOrderLineCharge_companyId_salesOrderLineId_fkey" FOREIGN KEY ("companyId", "salesOrderLineId") REFERENCES "SalesOrderLine"("companyId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalesOrderLineCharge" ADD CONSTRAINT "SalesOrderLineCharge_companyId_miscChargeId_fkey" FOREIGN KEY ("companyId", "miscChargeId") REFERENCES "MiscCharge"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

