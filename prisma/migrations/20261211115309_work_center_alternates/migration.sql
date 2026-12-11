-- CreateEnum
CREATE TYPE "ReassignMode" AS ENUM ('MANUAL', 'AUTOMATIC');

-- AlterTable
ALTER TABLE "WorkCenter" ADD COLUMN     "reassignMode" "ReassignMode" NOT NULL DEFAULT 'MANUAL';

-- CreateTable
CREATE TABLE "WorkCenterAlternate" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "workCenterId" TEXT NOT NULL,
    "alternateId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WorkCenterAlternate_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "WorkCenterAlternate_companyId_alternateId_idx" ON "WorkCenterAlternate"("companyId", "alternateId");

-- CreateIndex
CREATE UNIQUE INDEX "WorkCenterAlternate_companyId_workCenterId_alternateId_key" ON "WorkCenterAlternate"("companyId", "workCenterId", "alternateId");

-- AddForeignKey
ALTER TABLE "WorkCenterAlternate" ADD CONSTRAINT "WorkCenterAlternate_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkCenterAlternate" ADD CONSTRAINT "WorkCenterAlternate_companyId_workCenterId_fkey" FOREIGN KEY ("companyId", "workCenterId") REFERENCES "WorkCenter"("companyId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkCenterAlternate" ADD CONSTRAINT "WorkCenterAlternate_companyId_alternateId_fkey" FOREIGN KEY ("companyId", "alternateId") REFERENCES "WorkCenter"("companyId", "id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Data: machines that shared an alternates group become alternates for each other, both directions
-- (the same moves the groups allowed). Safe to run twice.
INSERT INTO "WorkCenterAlternate" ("id", "companyId", "workCenterId", "alternateId", "createdAt")
SELECT 'alt_' || md5(a."id" || '>' || b."id"), a."companyId", a."id", b."id", CURRENT_TIMESTAMP
FROM "WorkCenter" a
JOIN "WorkCenter" b ON b."companyId" = a."companyId" AND b."groupId" = a."groupId" AND b."id" <> a."id"
WHERE a."groupId" IS NOT NULL
ON CONFLICT DO NOTHING;
