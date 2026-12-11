-- CreateEnum
CREATE TYPE "IssueMethod" AS ENUM ('MANUAL', 'BACKFLUSH');

-- AlterTable
ALTER TABLE "BomLine" ADD COLUMN     "operationId" TEXT;

-- AlterTable
ALTER TABLE "JobMaterial" ADD COLUMN     "issueMethod" "IssueMethod" NOT NULL DEFAULT 'MANUAL',
ADD COLUMN     "operationId" TEXT;

-- AlterTable
ALTER TABLE "Part" ADD COLUMN     "issueMethod" "IssueMethod" NOT NULL DEFAULT 'MANUAL';

-- CreateIndex
CREATE UNIQUE INDEX "JobOperation_companyId_id_key" ON "JobOperation"("companyId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "PartOperation_companyId_id_key" ON "PartOperation"("companyId", "id");

-- AddForeignKey
ALTER TABLE "BomLine" ADD CONSTRAINT "BomLine_companyId_operationId_fkey" FOREIGN KEY ("companyId", "operationId") REFERENCES "PartOperation"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JobMaterial" ADD CONSTRAINT "JobMaterial_companyId_operationId_fkey" FOREIGN KEY ("companyId", "operationId") REFERENCES "JobOperation"("companyId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

