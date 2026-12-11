-- AlterTable
ALTER TABLE "PoReceipt" ADD COLUMN     "distribution" TEXT,
ADD COLUMN     "receiverId" TEXT;

-- CreateTable
CREATE TABLE "Receiver" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "purchaseOrderId" TEXT NOT NULL,
    "supplierId" TEXT NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "packingSlip" TEXT,
    "notes" TEXT,
    "byName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Receiver_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Receiver_companyId_purchaseOrderId_idx" ON "Receiver"("companyId", "purchaseOrderId");

-- CreateIndex
CREATE UNIQUE INDEX "Receiver_companyId_number_key" ON "Receiver"("companyId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "Receiver_companyId_id_key" ON "Receiver"("companyId", "id");

-- CreateIndex
CREATE INDEX "PoReceipt_companyId_receiverId_idx" ON "PoReceipt"("companyId", "receiverId");

-- AddForeignKey
ALTER TABLE "PoReceipt" ADD CONSTRAINT "PoReceipt_companyId_receiverId_fkey" FOREIGN KEY ("companyId", "receiverId") REFERENCES "Receiver"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Receiver" ADD CONSTRAINT "Receiver_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Receiver" ADD CONSTRAINT "Receiver_companyId_purchaseOrderId_fkey" FOREIGN KEY ("companyId", "purchaseOrderId") REFERENCES "PurchaseOrder"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Receiver" ADD CONSTRAINT "Receiver_companyId_supplierId_fkey" FOREIGN KEY ("companyId", "supplierId") REFERENCES "Supplier"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

