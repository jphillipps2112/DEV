-- CreateEnum
CREATE TYPE "RevisionStatus" AS ENUM ('DRAFT', 'ACTIVE', 'INACTIVE');

-- AlterTable
ALTER TABLE "Part" ADD COLUMN     "activatedAt" TIMESTAMP(3),
ADD COLUMN     "activatedByName" TEXT,
ADD COLUMN     "revisionNote" TEXT,
ADD COLUMN     "revisionStatus" "RevisionStatus" NOT NULL DEFAULT 'ACTIVE';


-- Data: per company + customer + part number (ignoring upper/lower case), the newest revision
-- becomes the active one and the older ones inactive. Safe to run twice.
UPDATE "Part" p SET "revisionStatus" = 'INACTIVE'
WHERE p."revisionStatus" = 'ACTIVE'
  AND EXISTS (
    SELECT 1 FROM "Part" q
    WHERE q."companyId" = p."companyId"
      AND q."customerId" IS NOT DISTINCT FROM p."customerId"
      AND lower(q."partNumber") = lower(p."partNumber")
      AND (q."createdAt" > p."createdAt" OR (q."createdAt" = p."createdAt" AND q."id" > p."id"))
  );

UPDATE "Part" SET "activatedAt" = "createdAt" WHERE "revisionStatus" = 'ACTIVE' AND "activatedAt" IS NULL;
