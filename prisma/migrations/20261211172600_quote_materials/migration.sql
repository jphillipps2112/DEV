-- AlterTable
ALTER TABLE "QuoteLine" ADD COLUMN     "materialsListed" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "QuoteMaterial" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "quoteLineId" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL,
    "partId" TEXT,
    "description" TEXT NOT NULL,
    "quantityPer" DECIMAL(14,6) NOT NULL,
    "unit" TEXT NOT NULL,
    "unitCost" DECIMAL(12,4),
    "level" INTEGER NOT NULL DEFAULT 1,
    "forPart" TEXT,
    "issueMethod" "IssueMethod" NOT NULL DEFAULT 'MANUAL',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "QuoteMaterial_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "QuoteMaterial_companyId_quoteLineId_idx" ON "QuoteMaterial"("companyId", "quoteLineId");

-- AddForeignKey
ALTER TABLE "QuoteMaterial" ADD CONSTRAINT "QuoteMaterial_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QuoteMaterial" ADD CONSTRAINT "QuoteMaterial_companyId_quoteLineId_fkey" FOREIGN KEY ("companyId", "quoteLineId") REFERENCES "QuoteLine"("companyId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QuoteMaterial" ADD CONSTRAINT "QuoteMaterial_companyId_partId_fkey" FOREIGN KEY ("companyId", "partId") REFERENCES "Part"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

