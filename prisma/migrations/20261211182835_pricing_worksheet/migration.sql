-- CreateEnum
CREATE TYPE "PricingMethod" AS ENUM ('BILLING_RATE', 'COST_PLUS');

-- AlterTable
ALTER TABLE "Company" ADD COLUMN     "defaultMarkupBurden" DECIMAL(8,4) NOT NULL DEFAULT 25,
ADD COLUMN     "defaultMarkupInHouse" DECIMAL(8,4) NOT NULL DEFAULT 25,
ADD COLUMN     "defaultMarkupLabor" DECIMAL(8,4) NOT NULL DEFAULT 25,
ADD COLUMN     "defaultMarkupMachine" DECIMAL(8,4) NOT NULL DEFAULT 25,
ADD COLUMN     "defaultMarkupMaterial" DECIMAL(8,4) NOT NULL DEFAULT 25,
ADD COLUMN     "defaultMarkupOutside" DECIMAL(8,4) NOT NULL DEFAULT 25,
ADD COLUMN     "defaultPricingMethod" "PricingMethod" NOT NULL DEFAULT 'BILLING_RATE';

-- AlterTable
ALTER TABLE "QuoteLine" ADD COLUMN     "burdenPercent" DECIMAL(6,2) NOT NULL DEFAULT 0,
ADD COLUMN     "markupBurden" DECIMAL(8,4) NOT NULL DEFAULT 25,
ADD COLUMN     "markupInHouse" DECIMAL(8,4) NOT NULL DEFAULT 25,
ADD COLUMN     "markupLabor" DECIMAL(8,4) NOT NULL DEFAULT 25,
ADD COLUMN     "markupMachine" DECIMAL(8,4) NOT NULL DEFAULT 25,
ADD COLUMN     "markupMaterial" DECIMAL(8,4) NOT NULL DEFAULT 25,
ADD COLUMN     "markupOutside" DECIMAL(8,4) NOT NULL DEFAULT 25,
ADD COLUMN     "pricingMethod" "PricingMethod" NOT NULL DEFAULT 'BILLING_RATE';

-- AlterTable
ALTER TABLE "QuoteOperation" ADD COLUMN     "laborCostRate" DECIMAL(10,2),
ADD COLUMN     "machineCostRate" DECIMAL(10,2);

-- AlterTable
ALTER TABLE "WorkCenter" ADD COLUMN     "laborCostRate" DECIMAL(10,2);


-- Data: existing lines and companies keep their single markup % on every worksheet row, so no price changes.
UPDATE "QuoteLine" SET "markupInHouse" = "markupPercent", "markupLabor" = "markupPercent", "markupBurden" = "markupPercent",
  "markupMachine" = "markupPercent", "markupMaterial" = "markupPercent", "markupOutside" = "markupPercent";
UPDATE "QuoteLine" l SET "burdenPercent" = c."laborBurdenPercent" FROM "Company" c WHERE c."id" = l."companyId";
UPDATE "Company" SET "defaultMarkupInHouse" = "defaultMarkupPercent", "defaultMarkupLabor" = "defaultMarkupPercent",
  "defaultMarkupBurden" = "defaultMarkupPercent", "defaultMarkupMachine" = "defaultMarkupPercent",
  "defaultMarkupMaterial" = "defaultMarkupPercent", "defaultMarkupOutside" = "defaultMarkupPercent";
UPDATE "QuoteOperation" o SET "machineCostRate" = w."machineRate" FROM "WorkCenter" w
  WHERE w."id" = o."workCenterId" AND w."companyId" = o."companyId" AND o."machineCostRate" IS NULL;
