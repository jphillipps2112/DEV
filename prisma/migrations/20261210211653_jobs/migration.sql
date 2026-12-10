-- CreateEnum
CREATE TYPE "JobStatus" AS ENUM ('OPEN', 'IN_PROGRESS', 'COMPLETE', 'SHIPPED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "JobOperationKind" AS ENUM ('WORK_CENTER', 'OUTSIDE');

-- CreateEnum
CREATE TYPE "JobOperationStatus" AS ENUM ('PENDING', 'IN_PROGRESS', 'DONE');

-- CreateTable
CREATE TABLE "Job" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "customerId" TEXT NOT NULL,
    "partId" TEXT NOT NULL,
    "quoteId" TEXT,
    "quantity" INTEGER NOT NULL,
    "unitPrice" DECIMAL(12,2) NOT NULL,
    "dueDate" DATE NOT NULL,
    "customerPo" TEXT,
    "notes" TEXT,
    "status" "JobStatus" NOT NULL DEFAULT 'OPEN',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Job_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "JobOperation" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL,
    "kind" "JobOperationKind" NOT NULL,
    "workCenterId" TEXT,
    "vendor" TEXT,
    "description" TEXT,
    "setupHours" DECIMAL(8,2) NOT NULL DEFAULT 0,
    "runMinutesPerPiece" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "status" "JobOperationStatus" NOT NULL DEFAULT 'PENDING',
    "quantityDone" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "JobOperation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Job_companyId_status_dueDate_idx" ON "Job"("companyId", "status", "dueDate");

-- CreateIndex
CREATE UNIQUE INDEX "Job_companyId_number_key" ON "Job"("companyId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "Job_companyId_id_key" ON "Job"("companyId", "id");

-- CreateIndex
CREATE INDEX "JobOperation_companyId_jobId_idx" ON "JobOperation"("companyId", "jobId");

-- CreateIndex
CREATE INDEX "JobOperation_companyId_workCenterId_status_idx" ON "JobOperation"("companyId", "workCenterId", "status");

-- AddForeignKey
ALTER TABLE "Job" ADD CONSTRAINT "Job_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Job" ADD CONSTRAINT "Job_companyId_customerId_fkey" FOREIGN KEY ("companyId", "customerId") REFERENCES "Customer"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Job" ADD CONSTRAINT "Job_companyId_partId_fkey" FOREIGN KEY ("companyId", "partId") REFERENCES "Part"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Job" ADD CONSTRAINT "Job_companyId_quoteId_fkey" FOREIGN KEY ("companyId", "quoteId") REFERENCES "Quote"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JobOperation" ADD CONSTRAINT "JobOperation_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JobOperation" ADD CONSTRAINT "JobOperation_companyId_jobId_fkey" FOREIGN KEY ("companyId", "jobId") REFERENCES "Job"("companyId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JobOperation" ADD CONSTRAINT "JobOperation_companyId_workCenterId_fkey" FOREIGN KEY ("companyId", "workCenterId") REFERENCES "WorkCenter"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;
