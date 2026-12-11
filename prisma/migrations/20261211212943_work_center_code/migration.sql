-- Work centers get a short code for barcodes (traveler steps, the printed work center list).
ALTER TABLE "WorkCenter" ADD COLUMN "code" TEXT;

-- Existing work centers: the letters and digits of the name, upper case, at most 10; repeats get -2, -3…
-- (a generated base never contains "-", so a suffixed code can't clash with another base). Safe to run twice.
WITH base AS (
  SELECT id, "companyId",
         COALESCE(NULLIF(LEFT(UPPER(regexp_replace(name, '[^A-Za-z0-9]', '', 'g')), 10), ''), 'WC') AS b
  FROM "WorkCenter"
  WHERE code IS NULL
), numbered AS (
  SELECT id, b, ROW_NUMBER() OVER (PARTITION BY "companyId", b ORDER BY "id") AS n FROM base
)
UPDATE "WorkCenter" w
SET code = CASE WHEN numbered.n = 1 THEN numbered.b ELSE numbered.b || '-' || numbered.n END
FROM numbered
WHERE w.id = numbered.id;

CREATE UNIQUE INDEX "WorkCenter_companyId_code_key" ON "WorkCenter"("companyId", "code");
