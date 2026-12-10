-- AlterTable
ALTER TABLE "JobOperation" ADD COLUMN     "completedAt" TIMESTAMP(3),
ADD COLUMN     "completedByName" TEXT,
ADD COLUMN     "startedAt" TIMESTAMP(3);
