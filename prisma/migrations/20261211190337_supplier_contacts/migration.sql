-- CreateTable
CREATE TABLE "SupplierContact" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "supplierId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "title" TEXT,
    "email" TEXT,
    "phone" TEXT,
    "isPrimary" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SupplierContact_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SupplierContact_companyId_supplierId_idx" ON "SupplierContact"("companyId", "supplierId");

-- CreateIndex
CREATE UNIQUE INDEX "SupplierContact_companyId_id_key" ON "SupplierContact"("companyId", "id");

-- AddForeignKey
ALTER TABLE "SupplierContact" ADD CONSTRAINT "SupplierContact_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplierContact" ADD CONSTRAINT "SupplierContact_companyId_supplierId_fkey" FOREIGN KEY ("companyId", "supplierId") REFERENCES "Supplier"("companyId", "id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Data: each supplier's old single contact becomes its primary contact (with the supplier's phone and email).
-- Safe to run twice: skipped for suppliers that already have a contact.
INSERT INTO "SupplierContact" ("id", "companyId", "supplierId", "name", "email", "phone", "isPrimary", "updatedAt")
SELECT 'sc_' || md5(s."id"), s."companyId", s."id", btrim(s."contactName"), s."email", s."phone", true, CURRENT_TIMESTAMP
FROM "Supplier" s
WHERE s."contactName" IS NOT NULL AND btrim(s."contactName") <> ''
  AND NOT EXISTS (SELECT 1 FROM "SupplierContact" c WHERE c."supplierId" = s."id" AND c."companyId" = s."companyId");
