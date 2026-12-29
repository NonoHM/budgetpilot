-- How a debt is repaid from the balance the row holds (#191): its payment, its yearly rate in millionths
-- and a due date, all three or none.
--
-- Additive, no backfill: every balance stored before this has no terms, and reads as it did. The version
-- before this one ignores the columns, and shows the balance entered instead of today's.
--
-- SQLite adds one column per statement and `prisma migrate deploy` wraps nothing in a transaction,
-- so the three are wrapped here: a failure leaves none.
BEGIN;
ALTER TABLE "NetWorthSnapshot" ADD COLUMN "loanPaymentCents" BIGINT;
ALTER TABLE "NetWorthSnapshot" ADD COLUMN "loanRatePpm" INTEGER;
ALTER TABLE "NetWorthSnapshot" ADD COLUMN "loanFirstDueDate" TEXT;
COMMIT;
