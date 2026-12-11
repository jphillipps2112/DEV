-- CreateEnum
CREATE TYPE "RequirementStatus" AS ENUM ('OPEN', 'CANCELLED');

-- DropForeignKey
ALTER TABLE "PurchaseOrderLine" DROP CONSTRAINT "PurchaseOrderLine_companyId_jobId_fkey";

-- DropIndex
DROP INDEX "PurchaseOrderLine_companyId_jobId_idx";


-- CreateTable
CREATE TABLE "PoLineAllocation" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "poLineId" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "jobMaterialId" TEXT,
    "requirementId" TEXT,
    "quantity" DECIMAL(14,4) NOT NULL,
    "quantityReceived" DECIMAL(14,4) NOT NULL DEFAULT 0,
    "valueReceived" DECIMAL(14,4) NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PoLineAllocation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "JobRequirement" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "jobMaterialId" TEXT,
    "partId" TEXT,
    "description" TEXT NOT NULL,
    "unit" TEXT NOT NULL,
    "quantity" DECIMAL(14,4) NOT NULL,
    "neededBy" DATE,
    "status" "RequirementStatus" NOT NULL DEFAULT 'OPEN',
    "note" TEXT,
    "createdByName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "JobRequirement_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PoLineAllocation_companyId_poLineId_idx" ON "PoLineAllocation"("companyId", "poLineId");

-- CreateIndex
CREATE INDEX "PoLineAllocation_companyId_jobId_idx" ON "PoLineAllocation"("companyId", "jobId");

-- CreateIndex
CREATE INDEX "PoLineAllocation_companyId_requirementId_idx" ON "PoLineAllocation"("companyId", "requirementId");

-- CreateIndex
CREATE INDEX "JobRequirement_companyId_status_idx" ON "JobRequirement"("companyId", "status");

-- CreateIndex
CREATE INDEX "JobRequirement_companyId_jobId_idx" ON "JobRequirement"("companyId", "jobId");

-- CreateIndex
CREATE UNIQUE INDEX "JobRequirement_companyId_id_key" ON "JobRequirement"("companyId", "id");

-- AddForeignKey
ALTER TABLE "PoLineAllocation" ADD CONSTRAINT "PoLineAllocation_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PoLineAllocation" ADD CONSTRAINT "PoLineAllocation_companyId_poLineId_fkey" FOREIGN KEY ("companyId", "poLineId") REFERENCES "PurchaseOrderLine"("companyId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PoLineAllocation" ADD CONSTRAINT "PoLineAllocation_companyId_jobId_fkey" FOREIGN KEY ("companyId", "jobId") REFERENCES "Job"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PoLineAllocation" ADD CONSTRAINT "PoLineAllocation_companyId_jobMaterialId_fkey" FOREIGN KEY ("companyId", "jobMaterialId") REFERENCES "JobMaterial"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PoLineAllocation" ADD CONSTRAINT "PoLineAllocation_companyId_requirementId_fkey" FOREIGN KEY ("companyId", "requirementId") REFERENCES "JobRequirement"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JobRequirement" ADD CONSTRAINT "JobRequirement_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JobRequirement" ADD CONSTRAINT "JobRequirement_companyId_jobId_fkey" FOREIGN KEY ("companyId", "jobId") REFERENCES "Job"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JobRequirement" ADD CONSTRAINT "JobRequirement_companyId_jobMaterialId_fkey" FOREIGN KEY ("companyId", "jobMaterialId") REFERENCES "JobMaterial"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JobRequirement" ADD CONSTRAINT "JobRequirement_companyId_partId_fkey" FOREIGN KEY ("companyId", "partId") REFERENCES "Part"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;


-- Existing PO lines bought for a job become a job portion of the whole line (in stock units),
-- against the job's first material line for that part. What was received counts as received;
-- typed-in lines keep what was charged to the job.
INSERT INTO "PoLineAllocation" ("id", "companyId", "poLineId", "jobId", "jobMaterialId", "quantity", "quantityReceived", "valueReceived", "createdAt")
SELECT gen_random_uuid()::text, l."companyId", l."id", l."jobId",
  (SELECT m."id" FROM "JobMaterial" m
    WHERE m."companyId" = l."companyId" AND m."jobId" = l."jobId" AND l."partId" IS NOT NULL AND m."partId" = l."partId"
    ORDER BY m."sequence" LIMIT 1),
  round(l."quantity" * l."stockFactor", 4),
  round(least(l."quantityReceived", l."quantity") * l."stockFactor", 4),
  CASE WHEN l."partId" IS NULL
    THEN coalesce((SELECT round(sum(r."quantity" * r."unitPrice"), 4) FROM "PoReceipt" r WHERE r."companyId" = l."companyId" AND r."poLineId" = l."id"), 0)
    ELSE 0 END,
  l."createdAt"
FROM "PurchaseOrderLine" l
WHERE l."jobId" IS NOT NULL;

ALTER TABLE "PurchaseOrderLine" DROP COLUMN "jobId";
