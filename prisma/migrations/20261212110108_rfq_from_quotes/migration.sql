-- AlterTable
ALTER TABLE "RfqLine" ADD COLUMN     "quoteId" TEXT,
ADD COLUMN     "quoteMaterialId" TEXT,
ADD COLUMN     "quoteOutsideId" TEXT;

-- CreateIndex
CREATE INDEX "RfqLine_companyId_quoteId_idx" ON "RfqLine"("companyId", "quoteId");

-- AddForeignKey
ALTER TABLE "RfqLine" ADD CONSTRAINT "RfqLine_companyId_quoteId_fkey" FOREIGN KEY ("companyId", "quoteId") REFERENCES "Quote"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

