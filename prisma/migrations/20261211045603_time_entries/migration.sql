-- CreateEnum
CREATE TYPE "TimeEntryKind" AS ENUM ('SETUP', 'PRODUCTION');

-- CreateEnum
CREATE TYPE "ScrapReason" AS ENUM ('SETUP_PIECE', 'MACHINING_ERROR', 'MATERIAL_DEFECT', 'OTHER');

-- AlterTable
ALTER TABLE "JobOperation" ADD COLUMN     "scrapQuantity" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "setupDone" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "TimeEntry" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "jobOperationId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "employeeName" TEXT NOT NULL,
    "workCenterId" TEXT,
    "kind" "TimeEntryKind" NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "endedAt" TIMESTAMP(3),
    "hours" DECIMAL(10,4),
    "goodQuantity" INTEGER NOT NULL DEFAULT 0,
    "scrapQuantity" INTEGER NOT NULL DEFAULT 0,
    "scrapReason" "ScrapReason",
    "scrapNote" TEXT,
    "setupComplete" BOOLEAN NOT NULL DEFAULT false,
    "rateClassId" TEXT,
    "rateClassName" TEXT,
    "payRate" DECIMAL(10,2),
    "multiplier" DECIMAL(6,4),
    "burdenPercent" DECIMAL(6,2),
    "machineRate" DECIMAL(10,2),
    "laborCost" DECIMAL(12,2),
    "machineCost" DECIMAL(12,2),
    "startedByName" TEXT,
    "correctedByName" TEXT,
    "correctedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TimeEntry_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TimeEntry_companyId_jobId_idx" ON "TimeEntry"("companyId", "jobId");

-- CreateIndex
CREATE INDEX "TimeEntry_companyId_jobOperationId_idx" ON "TimeEntry"("companyId", "jobOperationId");

-- CreateIndex
CREATE INDEX "TimeEntry_companyId_employeeId_endedAt_idx" ON "TimeEntry"("companyId", "employeeId", "endedAt");

-- CreateIndex
CREATE UNIQUE INDEX "TimeEntry_companyId_id_key" ON "TimeEntry"("companyId", "id");

-- AddForeignKey
ALTER TABLE "TimeEntry" ADD CONSTRAINT "TimeEntry_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimeEntry" ADD CONSTRAINT "TimeEntry_companyId_jobId_fkey" FOREIGN KEY ("companyId", "jobId") REFERENCES "Job"("companyId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimeEntry" ADD CONSTRAINT "TimeEntry_companyId_jobOperationId_fkey" FOREIGN KEY ("companyId", "jobOperationId") REFERENCES "JobOperation"("companyId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimeEntry" ADD CONSTRAINT "TimeEntry_companyId_employeeId_fkey" FOREIGN KEY ("companyId", "employeeId") REFERENCES "Employee"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimeEntry" ADD CONSTRAINT "TimeEntry_companyId_workCenterId_fkey" FOREIGN KEY ("companyId", "workCenterId") REFERENCES "WorkCenter"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

