-- Outside services on existing quotes always came after the in-house steps; keep that order
-- now that they share step numbering with them.
UPDATE "QuoteOutsideService" SET "sequence" = 100000;
