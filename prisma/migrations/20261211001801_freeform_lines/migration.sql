-- AlterTable
ALTER TABLE "Job" ADD COLUMN     "freeformDescription" TEXT,
ADD COLUMN     "freeformNumber" TEXT,
ALTER COLUMN "partId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "QuoteLine" ADD COLUMN     "freeformDescription" TEXT,
ADD COLUMN     "freeformNumber" TEXT,
ALTER COLUMN "partId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "QuoteOutsideService" ADD COLUMN     "sequence" INTEGER NOT NULL DEFAULT 0;
