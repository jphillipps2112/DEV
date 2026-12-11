-- AlterTable
ALTER TABLE "Job" ADD COLUMN     "parentJobId" TEXT,
ADD COLUMN     "subNumber" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "JobOperation" ADD COLUMN     "forPart" TEXT,
ADD COLUMN     "hourlyRate" DECIMAL(10,2),
ADD COLUMN     "outsideCostPerPiece" DECIMAL(12,4) NOT NULL DEFAULT 0,
ADD COLUMN     "outsideLotCharge" DECIMAL(10,2) NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "JobMaterial" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL,
    "partId" TEXT,
    "description" TEXT NOT NULL,
    "quantityPer" DECIMAL(14,6) NOT NULL,
    "unit" TEXT NOT NULL,
    "unitCost" DECIMAL(12,4),
    "forPart" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "JobMaterial_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "JobMaterial_companyId_jobId_idx" ON "JobMaterial"("companyId", "jobId");

-- CreateIndex
CREATE UNIQUE INDEX "Job_companyId_number_subNumber_key" ON "Job"("companyId", "number", "subNumber");

-- DropIndex (replaced by the rule above, which allows J-1001-01, J-1001-02, ...)
DROP INDEX "Job_companyId_number_key";

-- AddForeignKey
ALTER TABLE "Job" ADD CONSTRAINT "Job_companyId_parentJobId_fkey" FOREIGN KEY ("companyId", "parentJobId") REFERENCES "Job"("companyId", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "JobMaterial" ADD CONSTRAINT "JobMaterial_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JobMaterial" ADD CONSTRAINT "JobMaterial_companyId_jobId_fkey" FOREIGN KEY ("companyId", "jobId") REFERENCES "Job"("companyId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JobMaterial" ADD CONSTRAINT "JobMaterial_companyId_partId_fkey" FOREIGN KEY ("companyId", "partId") REFERENCES "Part"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

