-- RFQs: one supplier each (owner 2026-12-12). New statuses, in their own migration so the next one can use them.
ALTER TYPE "RfqStatus" ADD VALUE IF NOT EXISTS 'ACCEPTED';
ALTER TYPE "RfqStatus" ADD VALUE IF NOT EXISTS 'NOT_CHOSEN';
