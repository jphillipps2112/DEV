-- Database rules (2026-12-12). Every data step is safe to run twice.

-- 1. A part's old Material text (hidden since product classes) goes to the top of its notes, then the column goes.
UPDATE "Part" SET "notes" = CASE
    WHEN "notes" IS NULL OR btrim("notes") = '' THEN 'Material: ' || btrim("material")
    ELSE 'Material: ' || btrim("material") || E'\n' || "notes" END
  WHERE "material" IS NOT NULL AND btrim("material") <> ''
    AND ("notes" IS NULL OR position('Material: ' || btrim("material") IN "notes") = 0);
ALTER TABLE "Part" DROP COLUMN "material";

-- 2. "Only one" rules. Fix any doubles first, keeping the oldest (or, for revisions, the newest active one).
UPDATE "CustomerLocation" l SET "isDefault" = FALSE
  WHERE l."isDefault" AND EXISTS (SELECT 1 FROM "CustomerLocation" o WHERE o."companyId" = l."companyId" AND o."customerId" = l."customerId"
    AND o."isDefault" AND (o."createdAt", o."id") < (l."createdAt", l."id"));
UPDATE "Contact" l SET "isPrimary" = FALSE
  WHERE l."isPrimary" AND EXISTS (SELECT 1 FROM "Contact" o WHERE o."companyId" = l."companyId" AND o."customerId" = l."customerId"
    AND o."isPrimary" AND (o."createdAt", o."id") < (l."createdAt", l."id"));
UPDATE "SupplierContact" l SET "isPrimary" = FALSE
  WHERE l."isPrimary" AND EXISTS (SELECT 1 FROM "SupplierContact" o WHERE o."companyId" = l."companyId" AND o."supplierId" = l."supplierId"
    AND o."isPrimary" AND (o."createdAt", o."id") < (l."createdAt", l."id"));
UPDATE "BillingRate" l SET "isStandard" = FALSE
  WHERE l."isStandard" AND EXISTS (SELECT 1 FROM "BillingRate" o WHERE o."companyId" = l."companyId"
    AND o."isStandard" AND (o."createdAt", o."id") < (l."createdAt", l."id"));
UPDATE "Part" l SET "revisionStatus" = 'INACTIVE'
  WHERE l."revisionStatus" = 'ACTIVE' AND EXISTS (SELECT 1 FROM "Part" o WHERE o."companyId" = l."companyId"
    AND COALESCE(o."customerId", '') = COALESCE(l."customerId", '') AND lower(o."partNumber") = lower(l."partNumber")
    AND o."revisionStatus" = 'ACTIVE' AND (o."createdAt", o."id") > (l."createdAt", l."id"));

-- One default ship-to location per customer, one primary contact per customer and per supplier, one Standard billing rate.
CREATE UNIQUE INDEX IF NOT EXISTS "CustomerLocation_one_default" ON "CustomerLocation" ("companyId", "customerId") WHERE "isDefault";
CREATE UNIQUE INDEX IF NOT EXISTS "Contact_one_primary" ON "Contact" ("companyId", "customerId") WHERE "isPrimary";
CREATE UNIQUE INDEX IF NOT EXISTS "SupplierContact_one_primary" ON "SupplierContact" ("companyId", "supplierId") WHERE "isPrimary";
CREATE UNIQUE INDEX IF NOT EXISTS "BillingRate_one_standard" ON "BillingRate" ("companyId") WHERE "isStandard";
-- Part numbers ignore upper/lower case; shop parts (no customer) share one list. One active revision per part number.
CREATE UNIQUE INDEX IF NOT EXISTS "Part_number_revision_any_case" ON "Part" ("companyId", COALESCE("customerId", ''), lower("partNumber"), lower("revision"));
CREATE UNIQUE INDEX IF NOT EXISTS "Part_one_active_revision" ON "Part" ("companyId", COALESCE("customerId", ''), lower("partNumber")) WHERE "revisionStatus" = 'ACTIVE';

-- 3. Value rules. Each is added for new and changed rows at once, then existing rows are checked; a rule that old rows
-- break stays in force for new writes and is reported (NOTICE) instead of stopping the release.

ALTER TABLE "Company" DROP CONSTRAINT IF EXISTS "Company_laborBurdenPercent_rule";
ALTER TABLE "Company" ADD CONSTRAINT "Company_laborBurdenPercent_rule" CHECK ("laborBurdenPercent" >= 0) NOT VALID;
ALTER TABLE "Company" DROP CONSTRAINT IF EXISTS "Company_defaultMarkupInHouse_rule";
ALTER TABLE "Company" ADD CONSTRAINT "Company_defaultMarkupInHouse_rule" CHECK ("defaultMarkupInHouse" >= 0) NOT VALID;
ALTER TABLE "Company" DROP CONSTRAINT IF EXISTS "Company_defaultMarkupLabor_rule";
ALTER TABLE "Company" ADD CONSTRAINT "Company_defaultMarkupLabor_rule" CHECK ("defaultMarkupLabor" >= 0) NOT VALID;
ALTER TABLE "Company" DROP CONSTRAINT IF EXISTS "Company_defaultMarkupBurden_rule";
ALTER TABLE "Company" ADD CONSTRAINT "Company_defaultMarkupBurden_rule" CHECK ("defaultMarkupBurden" >= 0) NOT VALID;
ALTER TABLE "Company" DROP CONSTRAINT IF EXISTS "Company_defaultMarkupMachine_rule";
ALTER TABLE "Company" ADD CONSTRAINT "Company_defaultMarkupMachine_rule" CHECK ("defaultMarkupMachine" >= 0) NOT VALID;
ALTER TABLE "Company" DROP CONSTRAINT IF EXISTS "Company_defaultMarkupMaterial_rule";
ALTER TABLE "Company" ADD CONSTRAINT "Company_defaultMarkupMaterial_rule" CHECK ("defaultMarkupMaterial" >= 0) NOT VALID;
ALTER TABLE "Company" DROP CONSTRAINT IF EXISTS "Company_defaultMarkupOutside_rule";
ALTER TABLE "Company" ADD CONSTRAINT "Company_defaultMarkupOutside_rule" CHECK ("defaultMarkupOutside" >= 0) NOT VALID;
ALTER TABLE "WorkCenter" DROP CONSTRAINT IF EXISTS "WorkCenter_hourlyRate_rule";
ALTER TABLE "WorkCenter" ADD CONSTRAINT "WorkCenter_hourlyRate_rule" CHECK ("hourlyRate" >= 0) NOT VALID;
ALTER TABLE "WorkCenter" DROP CONSTRAINT IF EXISTS "WorkCenter_machineRate_rule";
ALTER TABLE "WorkCenter" ADD CONSTRAINT "WorkCenter_machineRate_rule" CHECK ("machineRate" >= 0) NOT VALID;
ALTER TABLE "WorkCenter" DROP CONSTRAINT IF EXISTS "WorkCenter_laborCostRate_rule";
ALTER TABLE "WorkCenter" ADD CONSTRAINT "WorkCenter_laborCostRate_rule" CHECK ("laborCostRate" >= 0) NOT VALID;
ALTER TABLE "WorkCenter" DROP CONSTRAINT IF EXISTS "WorkCenter_name_rule";
ALTER TABLE "WorkCenter" ADD CONSTRAINT "WorkCenter_name_rule" CHECK (btrim("name") <> '') NOT VALID;
ALTER TABLE "MiscCharge" DROP CONSTRAINT IF EXISTS "MiscCharge_defaultAmount_rule";
ALTER TABLE "MiscCharge" ADD CONSTRAINT "MiscCharge_defaultAmount_rule" CHECK ("defaultAmount" >= 0) NOT VALID;
ALTER TABLE "QuoteLineCharge" DROP CONSTRAINT IF EXISTS "QuoteLineCharge_amount_rule";
ALTER TABLE "QuoteLineCharge" ADD CONSTRAINT "QuoteLineCharge_amount_rule" CHECK ("amount" >= 0) NOT VALID;
ALTER TABLE "SalesOrderLineCharge" DROP CONSTRAINT IF EXISTS "SalesOrderLineCharge_amount_rule";
ALTER TABLE "SalesOrderLineCharge" ADD CONSTRAINT "SalesOrderLineCharge_amount_rule" CHECK ("amount" >= 0) NOT VALID;
ALTER TABLE "WorkCenterRate" DROP CONSTRAINT IF EXISTS "WorkCenterRate_rate_rule";
ALTER TABLE "WorkCenterRate" ADD CONSTRAINT "WorkCenterRate_rate_rule" CHECK ("rate" >= 0) NOT VALID;
ALTER TABLE "ShopCalendar" DROP CONSTRAINT IF EXISTS "ShopCalendar_sun_rule";
ALTER TABLE "ShopCalendar" ADD CONSTRAINT "ShopCalendar_sun_rule" CHECK ("sun" BETWEEN 0 AND 24) NOT VALID;
ALTER TABLE "ShopCalendar" DROP CONSTRAINT IF EXISTS "ShopCalendar_mon_rule";
ALTER TABLE "ShopCalendar" ADD CONSTRAINT "ShopCalendar_mon_rule" CHECK ("mon" BETWEEN 0 AND 24) NOT VALID;
ALTER TABLE "ShopCalendar" DROP CONSTRAINT IF EXISTS "ShopCalendar_tue_rule";
ALTER TABLE "ShopCalendar" ADD CONSTRAINT "ShopCalendar_tue_rule" CHECK ("tue" BETWEEN 0 AND 24) NOT VALID;
ALTER TABLE "ShopCalendar" DROP CONSTRAINT IF EXISTS "ShopCalendar_wed_rule";
ALTER TABLE "ShopCalendar" ADD CONSTRAINT "ShopCalendar_wed_rule" CHECK ("wed" BETWEEN 0 AND 24) NOT VALID;
ALTER TABLE "ShopCalendar" DROP CONSTRAINT IF EXISTS "ShopCalendar_thu_rule";
ALTER TABLE "ShopCalendar" ADD CONSTRAINT "ShopCalendar_thu_rule" CHECK ("thu" BETWEEN 0 AND 24) NOT VALID;
ALTER TABLE "ShopCalendar" DROP CONSTRAINT IF EXISTS "ShopCalendar_fri_rule";
ALTER TABLE "ShopCalendar" ADD CONSTRAINT "ShopCalendar_fri_rule" CHECK ("fri" BETWEEN 0 AND 24) NOT VALID;
ALTER TABLE "ShopCalendar" DROP CONSTRAINT IF EXISTS "ShopCalendar_sat_rule";
ALTER TABLE "ShopCalendar" ADD CONSTRAINT "ShopCalendar_sat_rule" CHECK ("sat" BETWEEN 0 AND 24) NOT VALID;
ALTER TABLE "WorkCenterWeek" DROP CONSTRAINT IF EXISTS "WorkCenterWeek_sun_rule";
ALTER TABLE "WorkCenterWeek" ADD CONSTRAINT "WorkCenterWeek_sun_rule" CHECK ("sun" BETWEEN 0 AND 24) NOT VALID;
ALTER TABLE "WorkCenterWeek" DROP CONSTRAINT IF EXISTS "WorkCenterWeek_mon_rule";
ALTER TABLE "WorkCenterWeek" ADD CONSTRAINT "WorkCenterWeek_mon_rule" CHECK ("mon" BETWEEN 0 AND 24) NOT VALID;
ALTER TABLE "WorkCenterWeek" DROP CONSTRAINT IF EXISTS "WorkCenterWeek_tue_rule";
ALTER TABLE "WorkCenterWeek" ADD CONSTRAINT "WorkCenterWeek_tue_rule" CHECK ("tue" BETWEEN 0 AND 24) NOT VALID;
ALTER TABLE "WorkCenterWeek" DROP CONSTRAINT IF EXISTS "WorkCenterWeek_wed_rule";
ALTER TABLE "WorkCenterWeek" ADD CONSTRAINT "WorkCenterWeek_wed_rule" CHECK ("wed" BETWEEN 0 AND 24) NOT VALID;
ALTER TABLE "WorkCenterWeek" DROP CONSTRAINT IF EXISTS "WorkCenterWeek_thu_rule";
ALTER TABLE "WorkCenterWeek" ADD CONSTRAINT "WorkCenterWeek_thu_rule" CHECK ("thu" BETWEEN 0 AND 24) NOT VALID;
ALTER TABLE "WorkCenterWeek" DROP CONSTRAINT IF EXISTS "WorkCenterWeek_fri_rule";
ALTER TABLE "WorkCenterWeek" ADD CONSTRAINT "WorkCenterWeek_fri_rule" CHECK ("fri" BETWEEN 0 AND 24) NOT VALID;
ALTER TABLE "WorkCenterWeek" DROP CONSTRAINT IF EXISTS "WorkCenterWeek_sat_rule";
ALTER TABLE "WorkCenterWeek" ADD CONSTRAINT "WorkCenterWeek_sat_rule" CHECK ("sat" BETWEEN 0 AND 24) NOT VALID;
ALTER TABLE "ShopDay" DROP CONSTRAINT IF EXISTS "ShopDay_hours_rule";
ALTER TABLE "ShopDay" ADD CONSTRAINT "ShopDay_hours_rule" CHECK ("hours" BETWEEN 0 AND 24) NOT VALID;
ALTER TABLE "WorkCenterDay" DROP CONSTRAINT IF EXISTS "WorkCenterDay_hours_rule";
ALTER TABLE "WorkCenterDay" ADD CONSTRAINT "WorkCenterDay_hours_rule" CHECK ("hours" BETWEEN 0 AND 24) NOT VALID;
ALTER TABLE "Employee" DROP CONSTRAINT IF EXISTS "Employee_payRate_rule";
ALTER TABLE "Employee" ADD CONSTRAINT "Employee_payRate_rule" CHECK ("payRate" >= 0) NOT VALID;
ALTER TABLE "Employee" DROP CONSTRAINT IF EXISTS "Employee_name_rule";
ALTER TABLE "Employee" ADD CONSTRAINT "Employee_name_rule" CHECK (btrim("name") <> '') NOT VALID;
ALTER TABLE "RateClass" DROP CONSTRAINT IF EXISTS "RateClass_multiplier_rule";
ALTER TABLE "RateClass" ADD CONSTRAINT "RateClass_multiplier_rule" CHECK ("multiplier" >= 0) NOT VALID;
ALTER TABLE "Customer" DROP CONSTRAINT IF EXISTS "Customer_name_rule";
ALTER TABLE "Customer" ADD CONSTRAINT "Customer_name_rule" CHECK (btrim("name") <> '') NOT VALID;
ALTER TABLE "Supplier" DROP CONSTRAINT IF EXISTS "Supplier_name_rule";
ALTER TABLE "Supplier" ADD CONSTRAINT "Supplier_name_rule" CHECK (btrim("name") <> '') NOT VALID;
ALTER TABLE "Part" DROP CONSTRAINT IF EXISTS "Part_buyToStockFactor_rule";
ALTER TABLE "Part" ADD CONSTRAINT "Part_buyToStockFactor_rule" CHECK ("buyToStockFactor" > 0) NOT VALID;
ALTER TABLE "Part" DROP CONSTRAINT IF EXISTS "Part_minOrderQty_rule";
ALTER TABLE "Part" ADD CONSTRAINT "Part_minOrderQty_rule" CHECK ("minOrderQty" >= 0) NOT VALID;
ALTER TABLE "Part" DROP CONSTRAINT IF EXISTS "Part_makeLotQty_rule";
ALTER TABLE "Part" ADD CONSTRAINT "Part_makeLotQty_rule" CHECK ("makeLotQty" >= 0) NOT VALID;
ALTER TABLE "Part" DROP CONSTRAINT IF EXISTS "Part_reorderPoint_rule";
ALTER TABLE "Part" ADD CONSTRAINT "Part_reorderPoint_rule" CHECK ("reorderPoint" >= 0) NOT VALID;
ALTER TABLE "Part" DROP CONSTRAINT IF EXISTS "Part_unitCost_rule";
ALTER TABLE "Part" ADD CONSTRAINT "Part_unitCost_rule" CHECK ("unitCost" >= 0) NOT VALID;
ALTER TABLE "Part" DROP CONSTRAINT IF EXISTS "Part_onHand_rule";
ALTER TABLE "Part" ADD CONSTRAINT "Part_onHand_rule" CHECK ("onHand" >= 0) NOT VALID;
ALTER TABLE "Part" DROP CONSTRAINT IF EXISTS "Part_averageCost_rule";
ALTER TABLE "Part" ADD CONSTRAINT "Part_averageCost_rule" CHECK ("averageCost" >= 0) NOT VALID;
ALTER TABLE "Part" DROP CONSTRAINT IF EXISTS "Part_standardCost_rule";
ALTER TABLE "Part" ADD CONSTRAINT "Part_standardCost_rule" CHECK ("standardCost" >= 0) NOT VALID;
ALTER TABLE "Part" DROP CONSTRAINT IF EXISTS "Part_partNumber_rule";
ALTER TABLE "Part" ADD CONSTRAINT "Part_partNumber_rule" CHECK (btrim("partNumber") <> '') NOT VALID;
ALTER TABLE "PartOperation" DROP CONSTRAINT IF EXISTS "PartOperation_setupHours_rule";
ALTER TABLE "PartOperation" ADD CONSTRAINT "PartOperation_setupHours_rule" CHECK ("setupHours" >= 0) NOT VALID;
ALTER TABLE "PartOperation" DROP CONSTRAINT IF EXISTS "PartOperation_runMinutesPerPiece_rule";
ALTER TABLE "PartOperation" ADD CONSTRAINT "PartOperation_runMinutesPerPiece_rule" CHECK ("runMinutesPerPiece" >= 0) NOT VALID;
ALTER TABLE "PartOperation" DROP CONSTRAINT IF EXISTS "PartOperation_costPerPiece_rule";
ALTER TABLE "PartOperation" ADD CONSTRAINT "PartOperation_costPerPiece_rule" CHECK ("costPerPiece" >= 0) NOT VALID;
ALTER TABLE "PartOperation" DROP CONSTRAINT IF EXISTS "PartOperation_lotCharge_rule";
ALTER TABLE "PartOperation" ADD CONSTRAINT "PartOperation_lotCharge_rule" CHECK ("lotCharge" >= 0) NOT VALID;
ALTER TABLE "BomLine" DROP CONSTRAINT IF EXISTS "BomLine_quantityPer_rule";
ALTER TABLE "BomLine" ADD CONSTRAINT "BomLine_quantityPer_rule" CHECK ("quantityPer" > 0) NOT VALID;
ALTER TABLE "Quote" DROP CONSTRAINT IF EXISTS "Quote_number_rule";
ALTER TABLE "Quote" ADD CONSTRAINT "Quote_number_rule" CHECK ("number" > 0) NOT VALID;
ALTER TABLE "QuoteLine" DROP CONSTRAINT IF EXISTS "QuoteLine_materialCostPerPiece_rule";
ALTER TABLE "QuoteLine" ADD CONSTRAINT "QuoteLine_materialCostPerPiece_rule" CHECK ("materialCostPerPiece" >= 0) NOT VALID;
ALTER TABLE "QuoteLine" DROP CONSTRAINT IF EXISTS "QuoteLine_burdenPercent_rule";
ALTER TABLE "QuoteLine" ADD CONSTRAINT "QuoteLine_burdenPercent_rule" CHECK ("burdenPercent" >= 0) NOT VALID;
ALTER TABLE "QuoteLine" DROP CONSTRAINT IF EXISTS "QuoteLine_markupInHouse_rule";
ALTER TABLE "QuoteLine" ADD CONSTRAINT "QuoteLine_markupInHouse_rule" CHECK ("markupInHouse" >= 0) NOT VALID;
ALTER TABLE "QuoteLine" DROP CONSTRAINT IF EXISTS "QuoteLine_markupLabor_rule";
ALTER TABLE "QuoteLine" ADD CONSTRAINT "QuoteLine_markupLabor_rule" CHECK ("markupLabor" >= 0) NOT VALID;
ALTER TABLE "QuoteLine" DROP CONSTRAINT IF EXISTS "QuoteLine_markupBurden_rule";
ALTER TABLE "QuoteLine" ADD CONSTRAINT "QuoteLine_markupBurden_rule" CHECK ("markupBurden" >= 0) NOT VALID;
ALTER TABLE "QuoteLine" DROP CONSTRAINT IF EXISTS "QuoteLine_markupMachine_rule";
ALTER TABLE "QuoteLine" ADD CONSTRAINT "QuoteLine_markupMachine_rule" CHECK ("markupMachine" >= 0) NOT VALID;
ALTER TABLE "QuoteLine" DROP CONSTRAINT IF EXISTS "QuoteLine_markupMaterial_rule";
ALTER TABLE "QuoteLine" ADD CONSTRAINT "QuoteLine_markupMaterial_rule" CHECK ("markupMaterial" >= 0) NOT VALID;
ALTER TABLE "QuoteLine" DROP CONSTRAINT IF EXISTS "QuoteLine_markupOutside_rule";
ALTER TABLE "QuoteLine" ADD CONSTRAINT "QuoteLine_markupOutside_rule" CHECK ("markupOutside" >= 0) NOT VALID;
ALTER TABLE "QuoteOperation" DROP CONSTRAINT IF EXISTS "QuoteOperation_setupHours_rule";
ALTER TABLE "QuoteOperation" ADD CONSTRAINT "QuoteOperation_setupHours_rule" CHECK ("setupHours" >= 0) NOT VALID;
ALTER TABLE "QuoteOperation" DROP CONSTRAINT IF EXISTS "QuoteOperation_runMinutesPerPiece_rule";
ALTER TABLE "QuoteOperation" ADD CONSTRAINT "QuoteOperation_runMinutesPerPiece_rule" CHECK ("runMinutesPerPiece" >= 0) NOT VALID;
ALTER TABLE "QuoteOperation" DROP CONSTRAINT IF EXISTS "QuoteOperation_hourlyRate_rule";
ALTER TABLE "QuoteOperation" ADD CONSTRAINT "QuoteOperation_hourlyRate_rule" CHECK ("hourlyRate" >= 0) NOT VALID;
ALTER TABLE "QuoteOperation" DROP CONSTRAINT IF EXISTS "QuoteOperation_laborCostRate_rule";
ALTER TABLE "QuoteOperation" ADD CONSTRAINT "QuoteOperation_laborCostRate_rule" CHECK ("laborCostRate" >= 0) NOT VALID;
ALTER TABLE "QuoteOperation" DROP CONSTRAINT IF EXISTS "QuoteOperation_machineCostRate_rule";
ALTER TABLE "QuoteOperation" ADD CONSTRAINT "QuoteOperation_machineCostRate_rule" CHECK ("machineCostRate" >= 0) NOT VALID;
ALTER TABLE "QuoteMaterial" DROP CONSTRAINT IF EXISTS "QuoteMaterial_quantityPer_rule";
ALTER TABLE "QuoteMaterial" ADD CONSTRAINT "QuoteMaterial_quantityPer_rule" CHECK ("quantityPer" > 0) NOT VALID;
ALTER TABLE "QuoteMaterial" DROP CONSTRAINT IF EXISTS "QuoteMaterial_unitCost_rule";
ALTER TABLE "QuoteMaterial" ADD CONSTRAINT "QuoteMaterial_unitCost_rule" CHECK ("unitCost" >= 0) NOT VALID;
ALTER TABLE "QuoteMaterial" DROP CONSTRAINT IF EXISTS "QuoteMaterial_level_rule";
ALTER TABLE "QuoteMaterial" ADD CONSTRAINT "QuoteMaterial_level_rule" CHECK ("level" >= 1) NOT VALID;
ALTER TABLE "QuoteOutsideService" DROP CONSTRAINT IF EXISTS "QuoteOutsideService_costPerPiece_rule";
ALTER TABLE "QuoteOutsideService" ADD CONSTRAINT "QuoteOutsideService_costPerPiece_rule" CHECK ("costPerPiece" >= 0) NOT VALID;
ALTER TABLE "QuoteOutsideService" DROP CONSTRAINT IF EXISTS "QuoteOutsideService_lotCharge_rule";
ALTER TABLE "QuoteOutsideService" ADD CONSTRAINT "QuoteOutsideService_lotCharge_rule" CHECK ("lotCharge" >= 0) NOT VALID;
ALTER TABLE "QuoteQuantity" DROP CONSTRAINT IF EXISTS "QuoteQuantity_quantity_rule";
ALTER TABLE "QuoteQuantity" ADD CONSTRAINT "QuoteQuantity_quantity_rule" CHECK ("quantity" > 0) NOT VALID;
ALTER TABLE "QuoteQuantity" DROP CONSTRAINT IF EXISTS "QuoteQuantity_unitPriceOverride_rule";
ALTER TABLE "QuoteQuantity" ADD CONSTRAINT "QuoteQuantity_unitPriceOverride_rule" CHECK ("unitPriceOverride" >= 0) NOT VALID;
ALTER TABLE "Job" DROP CONSTRAINT IF EXISTS "Job_number_rule";
ALTER TABLE "Job" ADD CONSTRAINT "Job_number_rule" CHECK ("number" > 0) NOT VALID;
ALTER TABLE "Job" DROP CONSTRAINT IF EXISTS "Job_quantity_rule";
ALTER TABLE "Job" ADD CONSTRAINT "Job_quantity_rule" CHECK ("quantity" >= 0) NOT VALID;
ALTER TABLE "Job" DROP CONSTRAINT IF EXISTS "Job_stockQuantity_rule";
ALTER TABLE "Job" ADD CONSTRAINT "Job_stockQuantity_rule" CHECK ("stockQuantity" >= 0) NOT VALID;
ALTER TABLE "Job" DROP CONSTRAINT IF EXISTS "Job_unitPrice_rule";
ALTER TABLE "Job" ADD CONSTRAINT "Job_unitPrice_rule" CHECK ("unitPrice" >= 0) NOT VALID;
ALTER TABLE "Job" DROP CONSTRAINT IF EXISTS "Job_subNumber_rule";
ALTER TABLE "Job" ADD CONSTRAINT "Job_subNumber_rule" CHECK ("subNumber" >= 0) NOT VALID;
ALTER TABLE "SalesOrder" DROP CONSTRAINT IF EXISTS "SalesOrder_number_rule";
ALTER TABLE "SalesOrder" ADD CONSTRAINT "SalesOrder_number_rule" CHECK ("number" > 0) NOT VALID;
ALTER TABLE "SalesOrderLine" DROP CONSTRAINT IF EXISTS "SalesOrderLine_lineNumber_rule";
ALTER TABLE "SalesOrderLine" ADD CONSTRAINT "SalesOrderLine_lineNumber_rule" CHECK ("lineNumber" > 0) NOT VALID;
ALTER TABLE "SalesOrderLine" DROP CONSTRAINT IF EXISTS "SalesOrderLine_quantity_rule";
ALTER TABLE "SalesOrderLine" ADD CONSTRAINT "SalesOrderLine_quantity_rule" CHECK ("quantity" >= 0) NOT VALID;
ALTER TABLE "SalesOrderLine" DROP CONSTRAINT IF EXISTS "SalesOrderLine_unitPrice_rule";
ALTER TABLE "SalesOrderLine" ADD CONSTRAINT "SalesOrderLine_unitPrice_rule" CHECK ("unitPrice" >= 0) NOT VALID;
ALTER TABLE "JobOperation" DROP CONSTRAINT IF EXISTS "JobOperation_setupHours_rule";
ALTER TABLE "JobOperation" ADD CONSTRAINT "JobOperation_setupHours_rule" CHECK ("setupHours" >= 0) NOT VALID;
ALTER TABLE "JobOperation" DROP CONSTRAINT IF EXISTS "JobOperation_runMinutesPerPiece_rule";
ALTER TABLE "JobOperation" ADD CONSTRAINT "JobOperation_runMinutesPerPiece_rule" CHECK ("runMinutesPerPiece" >= 0) NOT VALID;
ALTER TABLE "JobOperation" DROP CONSTRAINT IF EXISTS "JobOperation_hourlyRate_rule";
ALTER TABLE "JobOperation" ADD CONSTRAINT "JobOperation_hourlyRate_rule" CHECK ("hourlyRate" >= 0) NOT VALID;
ALTER TABLE "JobOperation" DROP CONSTRAINT IF EXISTS "JobOperation_outsideCostPerPiece_rule";
ALTER TABLE "JobOperation" ADD CONSTRAINT "JobOperation_outsideCostPerPiece_rule" CHECK ("outsideCostPerPiece" >= 0) NOT VALID;
ALTER TABLE "JobOperation" DROP CONSTRAINT IF EXISTS "JobOperation_outsideLotCharge_rule";
ALTER TABLE "JobOperation" ADD CONSTRAINT "JobOperation_outsideLotCharge_rule" CHECK ("outsideLotCharge" >= 0) NOT VALID;
ALTER TABLE "JobOperation" DROP CONSTRAINT IF EXISTS "JobOperation_quantityDone_rule";
ALTER TABLE "JobOperation" ADD CONSTRAINT "JobOperation_quantityDone_rule" CHECK ("quantityDone" >= 0) NOT VALID;
ALTER TABLE "JobOperation" DROP CONSTRAINT IF EXISTS "JobOperation_scrapQuantity_rule";
ALTER TABLE "JobOperation" ADD CONSTRAINT "JobOperation_scrapQuantity_rule" CHECK ("scrapQuantity" >= 0) NOT VALID;
ALTER TABLE "JobMaterial" DROP CONSTRAINT IF EXISTS "JobMaterial_quantityPer_rule";
ALTER TABLE "JobMaterial" ADD CONSTRAINT "JobMaterial_quantityPer_rule" CHECK ("quantityPer" >= 0) NOT VALID;
ALTER TABLE "JobMaterial" DROP CONSTRAINT IF EXISTS "JobMaterial_unitCost_rule";
ALTER TABLE "JobMaterial" ADD CONSTRAINT "JobMaterial_unitCost_rule" CHECK ("unitCost" >= 0) NOT VALID;
ALTER TABLE "JobMaterial" DROP CONSTRAINT IF EXISTS "JobMaterial_reserved_rule";
ALTER TABLE "JobMaterial" ADD CONSTRAINT "JobMaterial_reserved_rule" CHECK ("reserved" >= 0) NOT VALID;
ALTER TABLE "Shipment" DROP CONSTRAINT IF EXISTS "Shipment_number_rule";
ALTER TABLE "Shipment" ADD CONSTRAINT "Shipment_number_rule" CHECK ("number" > 0) NOT VALID;
ALTER TABLE "ShipmentLine" DROP CONSTRAINT IF EXISTS "ShipmentLine_quantity_rule";
ALTER TABLE "ShipmentLine" ADD CONSTRAINT "ShipmentLine_quantity_rule" CHECK ("quantity" >= 0) NOT VALID;
ALTER TABLE "InventoryLot" DROP CONSTRAINT IF EXISTS "InventoryLot_quantityReceived_rule";
ALTER TABLE "InventoryLot" ADD CONSTRAINT "InventoryLot_quantityReceived_rule" CHECK ("quantityReceived" >= 0) NOT VALID;
ALTER TABLE "InventoryLot" DROP CONSTRAINT IF EXISTS "InventoryLot_quantityRemaining_rule";
ALTER TABLE "InventoryLot" ADD CONSTRAINT "InventoryLot_quantityRemaining_rule" CHECK ("quantityRemaining" >= 0) NOT VALID;
ALTER TABLE "InventoryLot" DROP CONSTRAINT IF EXISTS "InventoryLot_unitCost_rule";
ALTER TABLE "InventoryLot" ADD CONSTRAINT "InventoryLot_unitCost_rule" CHECK ("unitCost" >= 0) NOT VALID;
ALTER TABLE "StockMove" DROP CONSTRAINT IF EXISTS "StockMove_unitCost_rule";
ALTER TABLE "StockMove" ADD CONSTRAINT "StockMove_unitCost_rule" CHECK ("unitCost" >= 0) NOT VALID;
ALTER TABLE "PurchaseOrder" DROP CONSTRAINT IF EXISTS "PurchaseOrder_number_rule";
ALTER TABLE "PurchaseOrder" ADD CONSTRAINT "PurchaseOrder_number_rule" CHECK ("number" > 0) NOT VALID;
ALTER TABLE "PurchaseOrderLine" DROP CONSTRAINT IF EXISTS "PurchaseOrderLine_quantity_rule";
ALTER TABLE "PurchaseOrderLine" ADD CONSTRAINT "PurchaseOrderLine_quantity_rule" CHECK ("quantity" >= 0) NOT VALID;
ALTER TABLE "PurchaseOrderLine" DROP CONSTRAINT IF EXISTS "PurchaseOrderLine_stockFactor_rule";
ALTER TABLE "PurchaseOrderLine" ADD CONSTRAINT "PurchaseOrderLine_stockFactor_rule" CHECK ("stockFactor" > 0) NOT VALID;
ALTER TABLE "PurchaseOrderLine" DROP CONSTRAINT IF EXISTS "PurchaseOrderLine_unitPrice_rule";
ALTER TABLE "PurchaseOrderLine" ADD CONSTRAINT "PurchaseOrderLine_unitPrice_rule" CHECK ("unitPrice" >= 0) NOT VALID;
ALTER TABLE "PurchaseOrderLine" DROP CONSTRAINT IF EXISTS "PurchaseOrderLine_quantityReceived_rule";
ALTER TABLE "PurchaseOrderLine" ADD CONSTRAINT "PurchaseOrderLine_quantityReceived_rule" CHECK ("quantityReceived" >= 0) NOT VALID;
ALTER TABLE "PoLineAllocation" DROP CONSTRAINT IF EXISTS "PoLineAllocation_quantity_rule";
ALTER TABLE "PoLineAllocation" ADD CONSTRAINT "PoLineAllocation_quantity_rule" CHECK ("quantity" >= 0) NOT VALID;
ALTER TABLE "PoLineAllocation" DROP CONSTRAINT IF EXISTS "PoLineAllocation_quantityReceived_rule";
ALTER TABLE "PoLineAllocation" ADD CONSTRAINT "PoLineAllocation_quantityReceived_rule" CHECK ("quantityReceived" >= 0) NOT VALID;
ALTER TABLE "PoLineAllocation" DROP CONSTRAINT IF EXISTS "PoLineAllocation_valueReceived_rule";
ALTER TABLE "PoLineAllocation" ADD CONSTRAINT "PoLineAllocation_valueReceived_rule" CHECK ("valueReceived" >= 0) NOT VALID;
ALTER TABLE "JobRequirement" DROP CONSTRAINT IF EXISTS "JobRequirement_quantity_rule";
ALTER TABLE "JobRequirement" ADD CONSTRAINT "JobRequirement_quantity_rule" CHECK ("quantity" >= 0) NOT VALID;
ALTER TABLE "PoReceipt" DROP CONSTRAINT IF EXISTS "PoReceipt_quantity_rule";
ALTER TABLE "PoReceipt" ADD CONSTRAINT "PoReceipt_quantity_rule" CHECK ("quantity" >= 0) NOT VALID;
ALTER TABLE "PoReceipt" DROP CONSTRAINT IF EXISTS "PoReceipt_unitPrice_rule";
ALTER TABLE "PoReceipt" ADD CONSTRAINT "PoReceipt_unitPrice_rule" CHECK ("unitPrice" >= 0) NOT VALID;
ALTER TABLE "Receiver" DROP CONSTRAINT IF EXISTS "Receiver_number_rule";
ALTER TABLE "Receiver" ADD CONSTRAINT "Receiver_number_rule" CHECK ("number" > 0) NOT VALID;
ALTER TABLE "RecordImage" DROP CONSTRAINT IF EXISTS "RecordImage_width_rule";
ALTER TABLE "RecordImage" ADD CONSTRAINT "RecordImage_width_rule" CHECK ("width" > 0) NOT VALID;
ALTER TABLE "RecordImage" DROP CONSTRAINT IF EXISTS "RecordImage_height_rule";
ALTER TABLE "RecordImage" ADD CONSTRAINT "RecordImage_height_rule" CHECK ("height" > 0) NOT VALID;
ALTER TABLE "TimeEntry" DROP CONSTRAINT IF EXISTS "TimeEntry_hours_rule";
ALTER TABLE "TimeEntry" ADD CONSTRAINT "TimeEntry_hours_rule" CHECK ("hours" >= 0) NOT VALID;
ALTER TABLE "TimeEntry" DROP CONSTRAINT IF EXISTS "TimeEntry_goodQuantity_rule";
ALTER TABLE "TimeEntry" ADD CONSTRAINT "TimeEntry_goodQuantity_rule" CHECK ("goodQuantity" >= 0) NOT VALID;
ALTER TABLE "TimeEntry" DROP CONSTRAINT IF EXISTS "TimeEntry_scrapQuantity_rule";
ALTER TABLE "TimeEntry" ADD CONSTRAINT "TimeEntry_scrapQuantity_rule" CHECK ("scrapQuantity" >= 0) NOT VALID;
ALTER TABLE "TimeEntry" DROP CONSTRAINT IF EXISTS "TimeEntry_setupPercent_rule";
ALTER TABLE "TimeEntry" ADD CONSTRAINT "TimeEntry_setupPercent_rule" CHECK ("setupPercent" BETWEEN 0 AND 100) NOT VALID;
ALTER TABLE "TimeEntry" DROP CONSTRAINT IF EXISTS "TimeEntry_payRate_rule";
ALTER TABLE "TimeEntry" ADD CONSTRAINT "TimeEntry_payRate_rule" CHECK ("payRate" >= 0) NOT VALID;
ALTER TABLE "TimeEntry" DROP CONSTRAINT IF EXISTS "TimeEntry_multiplier_rule";
ALTER TABLE "TimeEntry" ADD CONSTRAINT "TimeEntry_multiplier_rule" CHECK ("multiplier" >= 0) NOT VALID;
ALTER TABLE "TimeEntry" DROP CONSTRAINT IF EXISTS "TimeEntry_burdenPercent_rule";
ALTER TABLE "TimeEntry" ADD CONSTRAINT "TimeEntry_burdenPercent_rule" CHECK ("burdenPercent" >= 0) NOT VALID;
ALTER TABLE "TimeEntry" DROP CONSTRAINT IF EXISTS "TimeEntry_machineRate_rule";
ALTER TABLE "TimeEntry" ADD CONSTRAINT "TimeEntry_machineRate_rule" CHECK ("machineRate" >= 0) NOT VALID;
ALTER TABLE "TimeEntry" DROP CONSTRAINT IF EXISTS "TimeEntry_laborCost_rule";
ALTER TABLE "TimeEntry" ADD CONSTRAINT "TimeEntry_laborCost_rule" CHECK ("laborCost" >= 0) NOT VALID;
ALTER TABLE "TimeEntry" DROP CONSTRAINT IF EXISTS "TimeEntry_machineCost_rule";
ALTER TABLE "TimeEntry" ADD CONSTRAINT "TimeEntry_machineCost_rule" CHECK ("machineCost" >= 0) NOT VALID;
ALTER TABLE "Rfq" DROP CONSTRAINT IF EXISTS "Rfq_number_rule";
ALTER TABLE "Rfq" ADD CONSTRAINT "Rfq_number_rule" CHECK ("number" > 0) NOT VALID;
ALTER TABLE "RfqLine" DROP CONSTRAINT IF EXISTS "RfqLine_quantity_rule";
ALTER TABLE "RfqLine" ADD CONSTRAINT "RfqLine_quantity_rule" CHECK ("quantity" >= 0) NOT VALID;
ALTER TABLE "RfqLine" DROP CONSTRAINT IF EXISTS "RfqLine_stockFactor_rule";
ALTER TABLE "RfqLine" ADD CONSTRAINT "RfqLine_stockFactor_rule" CHECK ("stockFactor" > 0) NOT VALID;
ALTER TABLE "RfqLineRequirement" DROP CONSTRAINT IF EXISTS "RfqLineRequirement_quantity_rule";
ALTER TABLE "RfqLineRequirement" ADD CONSTRAINT "RfqLineRequirement_quantity_rule" CHECK ("quantity" >= 0) NOT VALID;
ALTER TABLE "RfqQuote" DROP CONSTRAINT IF EXISTS "RfqQuote_unitPrice_rule";
ALTER TABLE "RfqQuote" ADD CONSTRAINT "RfqQuote_unitPrice_rule" CHECK ("unitPrice" >= 0) NOT VALID;
ALTER TABLE "RfqQuote" DROP CONSTRAINT IF EXISTS "RfqQuote_leadDays_rule";
ALTER TABLE "RfqQuote" ADD CONSTRAINT "RfqQuote_leadDays_rule" CHECK ("leadDays" >= 0) NOT VALID;

DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT conrelid::regclass AS t, conname FROM pg_constraint WHERE conname LIKE '%\_rule' AND NOT convalidated LOOP
    BEGIN
      EXECUTE format('ALTER TABLE %s VALIDATE CONSTRAINT %I', r.t, r.conname);
    EXCEPTION WHEN check_violation THEN
      RAISE NOTICE 'Rule % has older rows that break it; it applies to new and changed rows.', r.conname;
    END;
  END LOOP;
END $$;
