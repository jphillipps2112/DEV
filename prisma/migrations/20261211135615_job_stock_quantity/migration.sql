-- AlterEnum
ALTER TYPE "StockMoveKind" ADD VALUE 'PRODUCED';

-- AlterTable
ALTER TABLE "Job" ADD COLUMN     "stockQuantity" INTEGER NOT NULL DEFAULT 0,
ALTER COLUMN "customerId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "StockMove" ADD COLUMN     "producedJobId" TEXT;

-- CreateIndex
CREATE INDEX "StockMove_companyId_producedJobId_idx" ON "StockMove"("companyId", "producedJobId");

-- AddForeignKey
ALTER TABLE "StockMove" ADD CONSTRAINT "StockMove_companyId_producedJobId_fkey" FOREIGN KEY ("companyId", "producedJobId") REFERENCES "Job"("companyId", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

