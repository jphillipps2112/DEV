-- AlterTable
ALTER TABLE "StockMove" ADD COLUMN     "jobId" TEXT,
ADD COLUMN     "jobMaterialId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "JobMaterial_companyId_id_key" ON "JobMaterial"("companyId", "id");

-- CreateIndex
CREATE INDEX "StockMove_companyId_jobId_idx" ON "StockMove"("companyId", "jobId");

-- CreateIndex
CREATE INDEX "StockMove_companyId_jobMaterialId_idx" ON "StockMove"("companyId", "jobMaterialId");

-- AddForeignKey
ALTER TABLE "StockMove" ADD CONSTRAINT "StockMove_companyId_jobId_fkey" FOREIGN KEY ("companyId", "jobId") REFERENCES "Job"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockMove" ADD CONSTRAINT "StockMove_companyId_jobMaterialId_fkey" FOREIGN KEY ("companyId", "jobMaterialId") REFERENCES "JobMaterial"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

