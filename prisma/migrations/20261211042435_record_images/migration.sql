-- CreateEnum
CREATE TYPE "ImageKind" AS ENUM ('CUSTOMER', 'SUPPLIER', 'PART', 'EMPLOYEE', 'WORK_CENTER');

-- CreateTable
CREATE TABLE "RecordImage" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "kind" "ImageKind" NOT NULL,
    "recordId" TEXT NOT NULL,
    "thumb" BYTEA NOT NULL,
    "full" BYTEA NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "byName" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RecordImage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "RecordImage_companyId_kind_recordId_key" ON "RecordImage"("companyId", "kind", "recordId");

-- AddForeignKey
ALTER TABLE "RecordImage" ADD CONSTRAINT "RecordImage_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

