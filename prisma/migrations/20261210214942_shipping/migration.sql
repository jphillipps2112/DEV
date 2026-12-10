-- CreateEnum
CREATE TYPE "ShipmentStatus" AS ENUM ('SHIPPED', 'VOIDED');

-- CreateTable
CREATE TABLE "Shipment" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "customerId" TEXT NOT NULL,
    "shipDate" DATE NOT NULL,
    "shipToName" TEXT NOT NULL,
    "shipToLine1" TEXT,
    "shipToLine2" TEXT,
    "shipToCity" TEXT,
    "shipToState" TEXT,
    "shipToPostal" TEXT,
    "shipToCountry" TEXT,
    "carrier" TEXT,
    "trackingNumber" TEXT,
    "notes" TEXT,
    "status" "ShipmentStatus" NOT NULL DEFAULT 'SHIPPED',
    "createdByName" TEXT,
    "voidedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Shipment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShipmentLine" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "shipmentId" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "finalShipment" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "ShipmentLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Shipment_companyId_shipDate_idx" ON "Shipment"("companyId", "shipDate");

-- CreateIndex
CREATE UNIQUE INDEX "Shipment_companyId_number_key" ON "Shipment"("companyId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "Shipment_companyId_id_key" ON "Shipment"("companyId", "id");

-- CreateIndex
CREATE INDEX "ShipmentLine_companyId_jobId_idx" ON "ShipmentLine"("companyId", "jobId");

-- CreateIndex
CREATE UNIQUE INDEX "ShipmentLine_companyId_shipmentId_jobId_key" ON "ShipmentLine"("companyId", "shipmentId", "jobId");

-- AddForeignKey
ALTER TABLE "Shipment" ADD CONSTRAINT "Shipment_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Shipment" ADD CONSTRAINT "Shipment_companyId_customerId_fkey" FOREIGN KEY ("companyId", "customerId") REFERENCES "Customer"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShipmentLine" ADD CONSTRAINT "ShipmentLine_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShipmentLine" ADD CONSTRAINT "ShipmentLine_companyId_shipmentId_fkey" FOREIGN KEY ("companyId", "shipmentId") REFERENCES "Shipment"("companyId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShipmentLine" ADD CONSTRAINT "ShipmentLine_companyId_jobId_fkey" FOREIGN KEY ("companyId", "jobId") REFERENCES "Job"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;
