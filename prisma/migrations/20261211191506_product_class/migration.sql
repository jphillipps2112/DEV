-- AlterTable
ALTER TABLE "Part" ADD COLUMN     "productClassId" TEXT;

-- CreateTable
CREATE TABLE "ProductClass" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProductClass_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ProductClass_companyId_name_key" ON "ProductClass"("companyId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "ProductClass_companyId_id_key" ON "ProductClass"("companyId", "id");

-- CreateIndex
CREATE INDEX "Part_companyId_productClassId_idx" ON "Part"("companyId", "productClassId");

-- AddForeignKey
ALTER TABLE "ProductClass" ADD CONSTRAINT "ProductClass_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Part" ADD CONSTRAINT "Part_companyId_productClassId_fkey" FOREIGN KEY ("companyId", "productClassId") REFERENCES "ProductClass"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

