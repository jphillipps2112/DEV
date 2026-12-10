-- CreateTable
CREATE TABLE "Part" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "partNumber" TEXT NOT NULL,
    "revision" TEXT NOT NULL DEFAULT '',
    "description" TEXT NOT NULL,
    "material" TEXT,
    "notes" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Part_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Part_companyId_partNumber_idx" ON "Part"("companyId", "partNumber");

-- CreateIndex
CREATE UNIQUE INDEX "Part_companyId_customerId_partNumber_revision_key" ON "Part"("companyId", "customerId", "partNumber", "revision");

-- CreateIndex
CREATE UNIQUE INDEX "Part_companyId_id_key" ON "Part"("companyId", "id");

-- AddForeignKey
ALTER TABLE "Part" ADD CONSTRAINT "Part_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Part" ADD CONSTRAINT "Part_companyId_customerId_fkey" FOREIGN KEY ("companyId", "customerId") REFERENCES "Customer"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;
