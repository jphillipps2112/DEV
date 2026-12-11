-- CreateTable
CREATE TABLE "PartOperation" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "partId" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL,
    "kind" "JobOperationKind" NOT NULL,
    "workCenterId" TEXT,
    "vendor" TEXT,
    "description" TEXT,
    "setupHours" DECIMAL(8,2) NOT NULL DEFAULT 0,
    "runMinutesPerPiece" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "costPerPiece" DECIMAL(12,4) NOT NULL DEFAULT 0,
    "lotCharge" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PartOperation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BomLine" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "parentPartId" TEXT NOT NULL,
    "componentPartId" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL,
    "quantityPer" DECIMAL(14,6) NOT NULL,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BomLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PartOperation_companyId_partId_idx" ON "PartOperation"("companyId", "partId");

-- CreateIndex
CREATE INDEX "BomLine_companyId_componentPartId_idx" ON "BomLine"("companyId", "componentPartId");

-- CreateIndex
CREATE UNIQUE INDEX "BomLine_companyId_parentPartId_componentPartId_key" ON "BomLine"("companyId", "parentPartId", "componentPartId");

-- AddForeignKey
ALTER TABLE "PartOperation" ADD CONSTRAINT "PartOperation_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PartOperation" ADD CONSTRAINT "PartOperation_companyId_partId_fkey" FOREIGN KEY ("companyId", "partId") REFERENCES "Part"("companyId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PartOperation" ADD CONSTRAINT "PartOperation_companyId_workCenterId_fkey" FOREIGN KEY ("companyId", "workCenterId") REFERENCES "WorkCenter"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BomLine" ADD CONSTRAINT "BomLine_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BomLine" ADD CONSTRAINT "BomLine_companyId_parentPartId_fkey" FOREIGN KEY ("companyId", "parentPartId") REFERENCES "Part"("companyId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BomLine" ADD CONSTRAINT "BomLine_companyId_componentPartId_fkey" FOREIGN KEY ("companyId", "componentPartId") REFERENCES "Part"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;
