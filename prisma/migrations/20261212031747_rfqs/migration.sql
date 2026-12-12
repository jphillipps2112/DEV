-- CreateEnum
CREATE TYPE "RfqStatus" AS ENUM ('DRAFT', 'SENT', 'CLOSED', 'CANCELLED');

-- CreateTable
CREATE TABLE "Rfq" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "status" "RfqStatus" NOT NULL DEFAULT 'DRAFT',
    "respondBy" DATE,
    "notes" TEXT,
    "createdByName" TEXT,
    "sentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Rfq_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RfqSupplier" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "rfqId" TEXT NOT NULL,
    "supplierId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RfqSupplier_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RfqLine" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "rfqId" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL,
    "partId" TEXT,
    "description" TEXT NOT NULL,
    "quantity" DECIMAL(14,4) NOT NULL,
    "unit" TEXT NOT NULL,
    "stockFactor" DECIMAL(14,6) NOT NULL DEFAULT 1,
    "note" TEXT,
    "awardedSupplierId" TEXT,
    "poLineId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RfqLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RfqLineRequirement" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "rfqLineId" TEXT NOT NULL,
    "requirementId" TEXT NOT NULL,
    "quantity" DECIMAL(14,4) NOT NULL,

    CONSTRAINT "RfqLineRequirement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RfqQuote" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "rfqLineId" TEXT NOT NULL,
    "rfqSupplierId" TEXT NOT NULL,
    "unitPrice" DECIMAL(12,4),
    "leadDays" INTEGER,
    "note" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RfqQuote_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Rfq_companyId_number_key" ON "Rfq"("companyId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "Rfq_companyId_id_key" ON "Rfq"("companyId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "RfqSupplier_companyId_rfqId_supplierId_key" ON "RfqSupplier"("companyId", "rfqId", "supplierId");

-- CreateIndex
CREATE UNIQUE INDEX "RfqSupplier_companyId_id_key" ON "RfqSupplier"("companyId", "id");

-- CreateIndex
CREATE INDEX "RfqLine_companyId_rfqId_idx" ON "RfqLine"("companyId", "rfqId");

-- CreateIndex
CREATE UNIQUE INDEX "RfqLine_companyId_id_key" ON "RfqLine"("companyId", "id");

-- CreateIndex
CREATE INDEX "RfqLineRequirement_companyId_requirementId_idx" ON "RfqLineRequirement"("companyId", "requirementId");

-- CreateIndex
CREATE UNIQUE INDEX "RfqLineRequirement_companyId_rfqLineId_requirementId_key" ON "RfqLineRequirement"("companyId", "rfqLineId", "requirementId");

-- CreateIndex
CREATE UNIQUE INDEX "RfqQuote_companyId_rfqLineId_rfqSupplierId_key" ON "RfqQuote"("companyId", "rfqLineId", "rfqSupplierId");

-- AddForeignKey
ALTER TABLE "Rfq" ADD CONSTRAINT "Rfq_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RfqSupplier" ADD CONSTRAINT "RfqSupplier_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RfqSupplier" ADD CONSTRAINT "RfqSupplier_companyId_rfqId_fkey" FOREIGN KEY ("companyId", "rfqId") REFERENCES "Rfq"("companyId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RfqSupplier" ADD CONSTRAINT "RfqSupplier_companyId_supplierId_fkey" FOREIGN KEY ("companyId", "supplierId") REFERENCES "Supplier"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RfqLine" ADD CONSTRAINT "RfqLine_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RfqLine" ADD CONSTRAINT "RfqLine_companyId_rfqId_fkey" FOREIGN KEY ("companyId", "rfqId") REFERENCES "Rfq"("companyId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RfqLine" ADD CONSTRAINT "RfqLine_companyId_partId_fkey" FOREIGN KEY ("companyId", "partId") REFERENCES "Part"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RfqLine" ADD CONSTRAINT "RfqLine_companyId_awardedSupplierId_fkey" FOREIGN KEY ("companyId", "awardedSupplierId") REFERENCES "RfqSupplier"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RfqLine" ADD CONSTRAINT "RfqLine_companyId_poLineId_fkey" FOREIGN KEY ("companyId", "poLineId") REFERENCES "PurchaseOrderLine"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RfqLineRequirement" ADD CONSTRAINT "RfqLineRequirement_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RfqLineRequirement" ADD CONSTRAINT "RfqLineRequirement_companyId_rfqLineId_fkey" FOREIGN KEY ("companyId", "rfqLineId") REFERENCES "RfqLine"("companyId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RfqLineRequirement" ADD CONSTRAINT "RfqLineRequirement_companyId_requirementId_fkey" FOREIGN KEY ("companyId", "requirementId") REFERENCES "JobRequirement"("companyId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RfqQuote" ADD CONSTRAINT "RfqQuote_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RfqQuote" ADD CONSTRAINT "RfqQuote_companyId_rfqLineId_fkey" FOREIGN KEY ("companyId", "rfqLineId") REFERENCES "RfqLine"("companyId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RfqQuote" ADD CONSTRAINT "RfqQuote_companyId_rfqSupplierId_fkey" FOREIGN KEY ("companyId", "rfqSupplierId") REFERENCES "RfqSupplier"("companyId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

