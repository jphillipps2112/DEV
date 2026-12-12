-- RFQs: one supplier each (owner 2026-12-12, "Split them"). Each RFQ that asked several suppliers becomes one RFQ per
-- supplier: the first supplier asked keeps the number, the others get new numbers; all of them are linked as one
-- request, with each supplier's prices and lead times on its own lines, and lines already on a purchase order kept on
-- the RFQ of the supplier that PO went to. Closed RFQs whose lines went onto a PO become Accepted; the other RFQs of
-- that request become Not chosen. Safe to run twice.

-- 1. New tables and columns.
CREATE TABLE IF NOT EXISTS "RfqRequest" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RfqRequest_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "RfqRequest_companyId_id_key" ON "RfqRequest"("companyId", "id");
ALTER TABLE "RfqRequest" DROP CONSTRAINT IF EXISTS "RfqRequest_companyId_fkey";
ALTER TABLE "RfqRequest" ADD CONSTRAINT "RfqRequest_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Rfq" ADD COLUMN IF NOT EXISTS "decidedAt" TIMESTAMP(3),
ADD COLUMN IF NOT EXISTS "decidedByName" TEXT,
ADD COLUMN IF NOT EXISTS "requestId" TEXT,
ADD COLUMN IF NOT EXISTS "supplierId" TEXT;

ALTER TABLE "RfqLine" ADD COLUMN IF NOT EXISTS "leadDays" INTEGER,
ADD COLUMN IF NOT EXISTS "replyNote" TEXT,
ADD COLUMN IF NOT EXISTS "unitPrice" DECIMAL(12,4);

-- 2. Every RFQ gets a request of its own (split copies join their original's).
INSERT INTO "RfqRequest" ("id", "companyId", "createdAt")
SELECT 'rq_' || r."id", r."companyId", r."createdAt" FROM "Rfq" r WHERE r."requestId" IS NULL
ON CONFLICT ("id") DO NOTHING;
UPDATE "Rfq" SET "requestId" = 'rq_' || "id" WHERE "requestId" IS NULL;

-- 3. Split by supplier (only while the old suppliers table is still there).
DO $$
BEGIN
  IF to_regclass('"RfqSupplier"') IS NULL THEN
    RETURN;
  END IF;

  DROP TABLE IF EXISTS rfq_split_sup;
  CREATE TEMP TABLE rfq_split_sup AS
  SELECT rs."id" AS rs_id, rs."rfqId", rs."supplierId",
         row_number() OVER (PARTITION BY rs."rfqId" ORDER BY rs."createdAt", rs."id") AS rk
  FROM "RfqSupplier" rs;

  -- The first supplier asked stays on the RFQ.
  UPDATE "Rfq" r SET "supplierId" = s."supplierId"
  FROM rfq_split_sup s WHERE s."rfqId" = r."id" AND s.rk = 1 AND r."supplierId" IS NULL;

  -- Each other supplier: a new RFQ (next numbers, in RFQ order), same request, same details and status.
  INSERT INTO "Rfq" ("id", "companyId", "number", "requestId", "supplierId", "status", "respondBy", "notes", "createdByName", "sentAt", "createdAt", "updatedAt")
  SELECT 'rfq_' || s.rs_id, r."companyId",
         (SELECT max(x."number") FROM "Rfq" x WHERE x."companyId" = r."companyId")
           + row_number() OVER (PARTITION BY r."companyId" ORDER BY r."number", s.rk),
         r."requestId", s."supplierId", r."status", r."respondBy", r."notes", r."createdByName", r."sentAt", r."createdAt", r."updatedAt"
  FROM rfq_split_sup s JOIN "Rfq" r ON r."id" = s."rfqId"
  WHERE s.rk > 1 AND NOT EXISTS (SELECT 1 FROM "Rfq" y WHERE y."id" = 'rfq_' || s.rs_id);

  -- Their lines: copies of the original's, with the jobs' portions.
  INSERT INTO "RfqLine" ("id", "companyId", "rfqId", "sequence", "partId", "description", "quantity", "unit", "stockFactor", "note",
                         "quoteId", "quoteMaterialId", "quoteOutsideId", "createdAt", "updatedAt")
  SELECT 'rfql_' || s.rs_id || '_' || l."id", l."companyId", 'rfq_' || s.rs_id, l."sequence", l."partId", l."description", l."quantity",
         l."unit", l."stockFactor", l."note", l."quoteId", l."quoteMaterialId", l."quoteOutsideId", l."createdAt", l."updatedAt"
  FROM rfq_split_sup s JOIN "RfqLine" l ON l."rfqId" = s."rfqId"
  WHERE s.rk > 1
  ON CONFLICT ("id") DO NOTHING;

  INSERT INTO "RfqLineRequirement" ("id", "companyId", "rfqLineId", "requirementId", "quantity")
  SELECT 'rfqlr_' || s.rs_id || '_' || lr."id", lr."companyId", 'rfql_' || s.rs_id || '_' || lr."rfqLineId", lr."requirementId", lr."quantity"
  FROM rfq_split_sup s JOIN "RfqLine" l ON l."rfqId" = s."rfqId" JOIN "RfqLineRequirement" lr ON lr."rfqLineId" = l."id"
  WHERE s.rk > 1
  ON CONFLICT ("id") DO NOTHING;

  -- Each supplier's prices onto its own RFQ's lines.
  UPDATE "RfqLine" t SET "unitPrice" = q."unitPrice", "leadDays" = q."leadDays", "replyNote" = q."note"
  FROM "RfqQuote" q JOIN rfq_split_sup s ON s.rs_id = q."rfqSupplierId"
  WHERE t."id" = CASE WHEN s.rk = 1 THEN q."rfqLineId" ELSE 'rfql_' || s.rs_id || '_' || q."rfqLineId" END;

  -- A line already on a PO stays with the RFQ of the supplier that PO went to.
  UPDATE "RfqLine" c SET "poLineId" = l."poLineId"
  FROM "RfqLine" l
  JOIN "PurchaseOrderLine" pl ON pl."id" = l."poLineId"
  JOIN "PurchaseOrder" po ON po."id" = pl."purchaseOrderId"
  JOIN rfq_split_sup s ON s."rfqId" = l."rfqId" AND s."supplierId" = po."supplierId" AND s.rk > 1
  WHERE c."id" = 'rfql_' || s.rs_id || '_' || l."id" AND c."poLineId" IS NULL;
  UPDATE "RfqLine" l SET "poLineId" = NULL
  WHERE l."poLineId" IS NOT NULL AND l."id" NOT LIKE 'rfql\_%'
    AND EXISTS (SELECT 1 FROM "RfqLine" c WHERE c."poLineId" = l."poLineId" AND c."id" LIKE 'rfql\_%');

  -- Closed RFQs: those whose lines went onto a (live) PO were accepted; the others in their request were not chosen.
  UPDATE "Rfq" r SET "status" = 'ACCEPTED', "decidedAt" = r."updatedAt"
  WHERE r."status" = 'CLOSED' AND EXISTS (
    SELECT 1 FROM "RfqLine" l JOIN "PurchaseOrderLine" pl ON pl."id" = l."poLineId" JOIN "PurchaseOrder" po ON po."id" = pl."purchaseOrderId"
    WHERE l."rfqId" = r."id" AND po."status" <> 'CANCELLED');
  UPDATE "Rfq" r SET "status" = 'NOT_CHOSEN', "decidedAt" = r."updatedAt"
  WHERE r."status" = 'CLOSED' AND EXISTS (SELECT 1 FROM "Rfq" o WHERE o."requestId" = r."requestId" AND o."status" = 'ACCEPTED');

  DROP TABLE rfq_split_sup;
END $$;

-- 4. The old per-supplier tables and the line's "order from" choice.
ALTER TABLE "RfqLine" DROP CONSTRAINT IF EXISTS "RfqLine_companyId_awardedSupplierId_fkey";
DROP INDEX IF EXISTS "RfqLine_companyId_awardedSupplierId_idx";
ALTER TABLE "RfqLine" DROP COLUMN IF EXISTS "awardedSupplierId";
DROP TABLE IF EXISTS "RfqQuote";
DROP TABLE IF EXISTS "RfqSupplier";

-- 5. Links and indexes.
ALTER TABLE "Rfq" ALTER COLUMN "requestId" SET NOT NULL;
CREATE INDEX IF NOT EXISTS "Rfq_companyId_requestId_idx" ON "Rfq"("companyId", "requestId");
CREATE INDEX IF NOT EXISTS "Rfq_companyId_supplierId_idx" ON "Rfq"("companyId", "supplierId");
ALTER TABLE "Rfq" DROP CONSTRAINT IF EXISTS "Rfq_companyId_requestId_fkey";
ALTER TABLE "Rfq" ADD CONSTRAINT "Rfq_companyId_requestId_fkey" FOREIGN KEY ("companyId", "requestId") REFERENCES "RfqRequest"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;
ALTER TABLE "Rfq" DROP CONSTRAINT IF EXISTS "Rfq_companyId_supplierId_fkey";
ALTER TABLE "Rfq" ADD CONSTRAINT "Rfq_companyId_supplierId_fkey" FOREIGN KEY ("companyId", "supplierId") REFERENCES "Supplier"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- 6. Database rules: prices and lead times not negative; an RFQ past draft has its supplier.
ALTER TABLE "RfqLine" DROP CONSTRAINT IF EXISTS "RfqLine_unitPrice_rule";
ALTER TABLE "RfqLine" ADD CONSTRAINT "RfqLine_unitPrice_rule" CHECK ("unitPrice" >= 0) NOT VALID;
ALTER TABLE "RfqLine" DROP CONSTRAINT IF EXISTS "RfqLine_leadDays_rule";
ALTER TABLE "RfqLine" ADD CONSTRAINT "RfqLine_leadDays_rule" CHECK ("leadDays" >= 0) NOT VALID;
ALTER TABLE "Rfq" DROP CONSTRAINT IF EXISTS "Rfq_supplierId_rule";
ALTER TABLE "Rfq" ADD CONSTRAINT "Rfq_supplierId_rule" CHECK ("supplierId" IS NOT NULL OR "status" IN ('DRAFT', 'CANCELLED')) NOT VALID;

DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT conrelid::regclass AS t, conname FROM pg_constraint WHERE conname LIKE '%\_rule' AND NOT convalidated LOOP
    BEGIN
      EXECUTE format('ALTER TABLE %s VALIDATE CONSTRAINT %I', r.t, r.conname);
    EXCEPTION WHEN check_violation THEN
      RAISE NOTICE 'Rule % has older rows that break it; it applies to new and changed rows.', r.conname;
    END;
  END LOOP;
END $$;
