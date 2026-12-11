-- AlterTable
ALTER TABLE "JobMaterial" ADD COLUMN     "reserved" DECIMAL(14,4) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "JobRequirement" ADD COLUMN     "jobOperationId" TEXT;

-- AddForeignKey
ALTER TABLE "JobRequirement" ADD CONSTRAINT "JobRequirement_companyId_jobOperationId_fkey" FOREIGN KEY ("companyId", "jobOperationId") REFERENCES "JobOperation"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

