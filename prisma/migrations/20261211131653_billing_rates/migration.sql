-- AlterTable
ALTER TABLE "Quote" ADD COLUMN     "billingRateId" TEXT;

-- AlterTable
ALTER TABLE "QuoteLine" ADD COLUMN     "billingRateId" TEXT;

-- CreateTable
CREATE TABLE "BillingRate" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "isStandard" BOOLEAN NOT NULL DEFAULT false,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BillingRate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkCenterRate" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "workCenterId" TEXT NOT NULL,
    "billingRateId" TEXT NOT NULL,
    "rate" DECIMAL(10,2) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkCenterRate_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "BillingRate_companyId_name_key" ON "BillingRate"("companyId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "BillingRate_companyId_id_key" ON "BillingRate"("companyId", "id");

-- CreateIndex
CREATE INDEX "WorkCenterRate_companyId_billingRateId_idx" ON "WorkCenterRate"("companyId", "billingRateId");

-- CreateIndex
CREATE UNIQUE INDEX "WorkCenterRate_companyId_workCenterId_billingRateId_key" ON "WorkCenterRate"("companyId", "workCenterId", "billingRateId");

-- AddForeignKey
ALTER TABLE "BillingRate" ADD CONSTRAINT "BillingRate_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkCenterRate" ADD CONSTRAINT "WorkCenterRate_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkCenterRate" ADD CONSTRAINT "WorkCenterRate_companyId_workCenterId_fkey" FOREIGN KEY ("companyId", "workCenterId") REFERENCES "WorkCenter"("companyId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkCenterRate" ADD CONSTRAINT "WorkCenterRate_companyId_billingRateId_fkey" FOREIGN KEY ("companyId", "billingRateId") REFERENCES "BillingRate"("companyId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Quote" ADD CONSTRAINT "Quote_companyId_billingRateId_fkey" FOREIGN KEY ("companyId", "billingRateId") REFERENCES "BillingRate"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QuoteLine" ADD CONSTRAINT "QuoteLine_companyId_billingRateId_fkey" FOREIGN KEY ("companyId", "billingRateId") REFERENCES "BillingRate"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

