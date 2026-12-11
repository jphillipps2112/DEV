-- AlterTable
ALTER TABLE "JobOperation" ADD COLUMN     "addedOnFloor" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "TimeEntry" ADD COLUMN     "scrapReasonId" TEXT,
ADD COLUMN     "scrapReasonName" TEXT,
ADD COLUMN     "setupPercent" INTEGER;

-- CreateTable
CREATE TABLE "ScrapReasonCode" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "needsNote" BOOLEAN NOT NULL DEFAULT false,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ScrapReasonCode_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ScrapReasonCode_companyId_name_key" ON "ScrapReasonCode"("companyId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "ScrapReasonCode_companyId_id_key" ON "ScrapReasonCode"("companyId", "id");

-- AddForeignKey
ALTER TABLE "ScrapReasonCode" ADD CONSTRAINT "ScrapReasonCode_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Data: companies whose time entries already have a scrap reason get the starting list (the same four
-- reasons as before), and those entries point at it. Other companies get the list the first time it's used.
-- Safe to run twice.
INSERT INTO "ScrapReasonCode" ("id", "companyId", "name", "needsNote", "sortOrder", "updatedAt")
SELECT gen_random_uuid()::text, c."companyId", r.name, r.needs_note, r.sort_order, CURRENT_TIMESTAMP
FROM (SELECT DISTINCT "companyId" FROM "TimeEntry" WHERE "scrapReason" IS NOT NULL) c
CROSS JOIN (VALUES ('Setup piece', false, 10), ('Machining error', false, 20), ('Material defect', false, 30), ('Other', true, 40))
  AS r(name, needs_note, sort_order)
ON CONFLICT ("companyId", "name") DO NOTHING;

UPDATE "TimeEntry" t
SET "scrapReasonName" = s.name, "scrapReasonId" = s.id
FROM "ScrapReasonCode" s
WHERE t."scrapReason" IS NOT NULL AND t."scrapReasonId" IS NULL
  AND s."companyId" = t."companyId"
  AND s.name = CASE t."scrapReason"
    WHEN 'SETUP_PIECE' THEN 'Setup piece'
    WHEN 'MACHINING_ERROR' THEN 'Machining error'
    WHEN 'MATERIAL_DEFECT' THEN 'Material defect'
    ELSE 'Other' END;

-- Setup entries that finished the setup were 100% complete.
UPDATE "TimeEntry" SET "setupPercent" = 100 WHERE "setupComplete" = true AND "setupPercent" IS NULL;
