-- AlterTable
ALTER TABLE "Contact" ADD COLUMN     "locationId" TEXT;

-- AlterTable
ALTER TABLE "Quote" ADD COLUMN     "addressCity" TEXT,
ADD COLUMN     "addressCountry" TEXT,
ADD COLUMN     "addressLine1" TEXT,
ADD COLUMN     "addressLine2" TEXT,
ADD COLUMN     "addressName" TEXT,
ADD COLUMN     "addressPostal" TEXT,
ADD COLUMN     "addressState" TEXT,
ADD COLUMN     "contactId" TEXT,
ADD COLUMN     "contactName" TEXT;

-- CreateTable
CREATE TABLE "CustomerLocation" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "line1" TEXT,
    "line2" TEXT,
    "city" TEXT,
    "state" TEXT,
    "postalCode" TEXT,
    "country" TEXT,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CustomerLocation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CustomerLocation_companyId_customerId_idx" ON "CustomerLocation"("companyId", "customerId");

-- CreateIndex
CREATE UNIQUE INDEX "CustomerLocation_companyId_id_key" ON "CustomerLocation"("companyId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Contact_companyId_id_key" ON "Contact"("companyId", "id");

-- AddForeignKey
ALTER TABLE "CustomerLocation" ADD CONSTRAINT "CustomerLocation_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerLocation" ADD CONSTRAINT "CustomerLocation_companyId_customerId_fkey" FOREIGN KEY ("companyId", "customerId") REFERENCES "Customer"("companyId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Contact" ADD CONSTRAINT "Contact_companyId_locationId_fkey" FOREIGN KEY ("companyId", "locationId") REFERENCES "CustomerLocation"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Quote" ADD CONSTRAINT "Quote_companyId_contactId_fkey" FOREIGN KEY ("companyId", "contactId") REFERENCES "Contact"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;


-- Data: every customer without a location gets "Main", made from its shipping address (or billing if it has no
-- shipping address), as its default ship-to; its contacts are put at that location. Safe to run twice.
INSERT INTO "CustomerLocation" ("id", "companyId", "customerId", "name", "line1", "line2", "city", "state", "postalCode", "country", "isDefault", "updatedAt")
SELECT 'loc_' || replace(gen_random_uuid()::text, '-', ''), c."companyId", c."id", 'Main',
  CASE WHEN s THEN c."shippingLine1" ELSE c."billingLine1" END,
  CASE WHEN s THEN c."shippingLine2" ELSE c."billingLine2" END,
  CASE WHEN s THEN c."shippingCity" ELSE c."billingCity" END,
  CASE WHEN s THEN c."shippingState" ELSE c."billingState" END,
  CASE WHEN s THEN c."shippingPostalCode" ELSE c."billingPostalCode" END,
  CASE WHEN s THEN c."shippingCountry" ELSE c."billingCountry" END,
  true, CURRENT_TIMESTAMP
FROM (
  SELECT cu.*, (cu."shippingLine1" IS NOT NULL OR cu."shippingCity" IS NOT NULL) AS s FROM "Customer" cu
) c
WHERE NOT EXISTS (SELECT 1 FROM "CustomerLocation" l WHERE l."companyId" = c."companyId" AND l."customerId" = c."id");

UPDATE "Contact" ct SET "locationId" = l."id"
FROM "CustomerLocation" l
WHERE ct."locationId" IS NULL AND l."companyId" = ct."companyId" AND l."customerId" = ct."customerId" AND l."isDefault";
