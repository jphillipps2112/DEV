-- CreateEnum
CREATE TYPE "QuoteStatus" AS ENUM ('DRAFT', 'SENT', 'WON', 'LOST');

-- CreateTable
CREATE TABLE "Quote" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "customerId" TEXT NOT NULL,
    "status" "QuoteStatus" NOT NULL DEFAULT 'DRAFT',
    "validUntil" DATE,
    "notes" TEXT,
    "internalNotes" TEXT,
    "sentAt" TIMESTAMP(3),
    "decidedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Quote_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "QuoteLine" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "quoteId" TEXT NOT NULL,
    "partId" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL,
    "materialCostPerPiece" DECIMAL(12,4) NOT NULL DEFAULT 0,
    "markupPercent" DECIMAL(6,2) NOT NULL DEFAULT 25,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "QuoteLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "QuoteOperation" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "quoteLineId" TEXT NOT NULL,
    "workCenterId" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL,
    "description" TEXT,
    "setupHours" DECIMAL(8,2) NOT NULL,
    "runMinutesPerPiece" DECIMAL(10,2) NOT NULL,
    "hourlyRate" DECIMAL(10,2) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "QuoteOperation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "QuoteOutsideService" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "quoteLineId" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "vendor" TEXT,
    "costPerPiece" DECIMAL(12,4) NOT NULL,
    "lotCharge" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "QuoteOutsideService_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "QuoteQuantity" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "quoteLineId" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unitPriceOverride" DECIMAL(12,2),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "QuoteQuantity_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Quote_companyId_status_idx" ON "Quote"("companyId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "Quote_companyId_number_key" ON "Quote"("companyId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "Quote_companyId_id_key" ON "Quote"("companyId", "id");

-- CreateIndex
CREATE INDEX "QuoteLine_companyId_quoteId_idx" ON "QuoteLine"("companyId", "quoteId");

-- CreateIndex
CREATE UNIQUE INDEX "QuoteLine_companyId_id_key" ON "QuoteLine"("companyId", "id");

-- CreateIndex
CREATE INDEX "QuoteOperation_companyId_quoteLineId_idx" ON "QuoteOperation"("companyId", "quoteLineId");

-- CreateIndex
CREATE INDEX "QuoteOutsideService_companyId_quoteLineId_idx" ON "QuoteOutsideService"("companyId", "quoteLineId");

-- CreateIndex
CREATE INDEX "QuoteQuantity_companyId_quoteLineId_idx" ON "QuoteQuantity"("companyId", "quoteLineId");

-- CreateIndex
CREATE UNIQUE INDEX "QuoteQuantity_quoteLineId_quantity_key" ON "QuoteQuantity"("quoteLineId", "quantity");

-- AddForeignKey
ALTER TABLE "Quote" ADD CONSTRAINT "Quote_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Quote" ADD CONSTRAINT "Quote_companyId_customerId_fkey" FOREIGN KEY ("companyId", "customerId") REFERENCES "Customer"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QuoteLine" ADD CONSTRAINT "QuoteLine_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QuoteLine" ADD CONSTRAINT "QuoteLine_companyId_quoteId_fkey" FOREIGN KEY ("companyId", "quoteId") REFERENCES "Quote"("companyId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QuoteLine" ADD CONSTRAINT "QuoteLine_companyId_partId_fkey" FOREIGN KEY ("companyId", "partId") REFERENCES "Part"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QuoteOperation" ADD CONSTRAINT "QuoteOperation_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QuoteOperation" ADD CONSTRAINT "QuoteOperation_companyId_quoteLineId_fkey" FOREIGN KEY ("companyId", "quoteLineId") REFERENCES "QuoteLine"("companyId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QuoteOperation" ADD CONSTRAINT "QuoteOperation_companyId_workCenterId_fkey" FOREIGN KEY ("companyId", "workCenterId") REFERENCES "WorkCenter"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QuoteOutsideService" ADD CONSTRAINT "QuoteOutsideService_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QuoteOutsideService" ADD CONSTRAINT "QuoteOutsideService_companyId_quoteLineId_fkey" FOREIGN KEY ("companyId", "quoteLineId") REFERENCES "QuoteLine"("companyId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QuoteQuantity" ADD CONSTRAINT "QuoteQuantity_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QuoteQuantity" ADD CONSTRAINT "QuoteQuantity_companyId_quoteLineId_fkey" FOREIGN KEY ("companyId", "quoteLineId") REFERENCES "QuoteLine"("companyId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
