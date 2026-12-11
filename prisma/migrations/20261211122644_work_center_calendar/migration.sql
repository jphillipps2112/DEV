-- CreateEnum
CREATE TYPE "SchedulingMode" AS ENUM ('FINITE', 'INFINITE');

-- AlterTable
ALTER TABLE "WorkCenter" ADD COLUMN     "scheduling" "SchedulingMode" NOT NULL DEFAULT 'FINITE';

-- CreateTable
CREATE TABLE "ShopCalendar" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "sun" DECIMAL(4,2) NOT NULL DEFAULT 0,
    "mon" DECIMAL(4,2) NOT NULL DEFAULT 8,
    "tue" DECIMAL(4,2) NOT NULL DEFAULT 8,
    "wed" DECIMAL(4,2) NOT NULL DEFAULT 8,
    "thu" DECIMAL(4,2) NOT NULL DEFAULT 8,
    "fri" DECIMAL(4,2) NOT NULL DEFAULT 8,
    "sat" DECIMAL(4,2) NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ShopCalendar_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShopDay" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "hours" DECIMAL(4,2) NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ShopDay_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkCenterWeek" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "workCenterId" TEXT NOT NULL,
    "sun" DECIMAL(4,2) NOT NULL,
    "mon" DECIMAL(4,2) NOT NULL,
    "tue" DECIMAL(4,2) NOT NULL,
    "wed" DECIMAL(4,2) NOT NULL,
    "thu" DECIMAL(4,2) NOT NULL,
    "fri" DECIMAL(4,2) NOT NULL,
    "sat" DECIMAL(4,2) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkCenterWeek_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkCenterDay" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "workCenterId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "hours" DECIMAL(4,2) NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WorkCenterDay_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ShopCalendar_companyId_key" ON "ShopCalendar"("companyId");

-- CreateIndex
CREATE UNIQUE INDEX "ShopDay_companyId_date_key" ON "ShopDay"("companyId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "WorkCenterWeek_companyId_workCenterId_key" ON "WorkCenterWeek"("companyId", "workCenterId");

-- CreateIndex
CREATE UNIQUE INDEX "WorkCenterDay_companyId_workCenterId_date_key" ON "WorkCenterDay"("companyId", "workCenterId", "date");

-- AddForeignKey
ALTER TABLE "ShopCalendar" ADD CONSTRAINT "ShopCalendar_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShopDay" ADD CONSTRAINT "ShopDay_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkCenterWeek" ADD CONSTRAINT "WorkCenterWeek_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkCenterWeek" ADD CONSTRAINT "WorkCenterWeek_companyId_workCenterId_fkey" FOREIGN KEY ("companyId", "workCenterId") REFERENCES "WorkCenter"("companyId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkCenterDay" ADD CONSTRAINT "WorkCenterDay_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkCenterDay" ADD CONSTRAINT "WorkCenterDay_companyId_workCenterId_fkey" FOREIGN KEY ("companyId", "workCenterId") REFERENCES "WorkCenter"("companyId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

