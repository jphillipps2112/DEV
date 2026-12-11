-- CreateEnum
CREATE TYPE "InventoryValuation" AS ENUM ('AVERAGE', 'FIFO', 'STANDARD');

-- CreateEnum
CREATE TYPE "StockMoveKind" AS ENUM ('RECEIPT', 'ISSUE', 'RETURN', 'ADJUST');

-- AlterTable
ALTER TABLE "Company" ADD COLUMN     "inventoryValuation" "InventoryValuation" NOT NULL DEFAULT 'AVERAGE';

-- AlterTable
ALTER TABLE "Part" ADD COLUMN     "averageCost" DECIMAL(14,6) NOT NULL DEFAULT 0,
ADD COLUMN     "onHand" DECIMAL(14,4) NOT NULL DEFAULT 0,
ADD COLUMN     "standardCost" DECIMAL(14,6);

-- CreateTable
CREATE TABLE "InventoryLot" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "partId" TEXT NOT NULL,
    "lotNumber" TEXT,
    "certNote" TEXT,
    "location" TEXT,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "quantityReceived" DECIMAL(14,4) NOT NULL,
    "quantityRemaining" DECIMAL(14,4) NOT NULL,
    "unitCost" DECIMAL(14,6) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InventoryLot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StockMove" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "partId" TEXT NOT NULL,
    "lotId" TEXT,
    "kind" "StockMoveKind" NOT NULL,
    "quantity" DECIMAL(14,4) NOT NULL,
    "unitCost" DECIMAL(14,6) NOT NULL,
    "value" DECIMAL(16,4) NOT NULL,
    "variance" DECIMAL(16,4) NOT NULL DEFAULT 0,
    "note" TEXT,
    "byName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StockMove_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "InventoryLot_companyId_partId_idx" ON "InventoryLot"("companyId", "partId");

-- CreateIndex
CREATE UNIQUE INDEX "InventoryLot_companyId_id_key" ON "InventoryLot"("companyId", "id");

-- CreateIndex
CREATE INDEX "StockMove_companyId_partId_createdAt_idx" ON "StockMove"("companyId", "partId", "createdAt");

-- AddForeignKey
ALTER TABLE "InventoryLot" ADD CONSTRAINT "InventoryLot_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InventoryLot" ADD CONSTRAINT "InventoryLot_companyId_partId_fkey" FOREIGN KEY ("companyId", "partId") REFERENCES "Part"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockMove" ADD CONSTRAINT "StockMove_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockMove" ADD CONSTRAINT "StockMove_companyId_partId_fkey" FOREIGN KEY ("companyId", "partId") REFERENCES "Part"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockMove" ADD CONSTRAINT "StockMove_companyId_lotId_fkey" FOREIGN KEY ("companyId", "lotId") REFERENCES "InventoryLot"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

