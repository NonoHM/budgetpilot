-- The browser and system each session signed in from, for its owner to recognise it by (#1640).
--
-- Two nullable columns, no backfill: a session signed in before this reads as not identified. The
-- user agent itself is never stored.
--
-- SQLite adds one column per statement and `prisma migrate deploy` wraps nothing in a transaction,
-- so the two are wrapped here: a failure leaves neither.
BEGIN;
ALTER TABLE "Session" ADD COLUMN "browser" TEXT;
ALTER TABLE "Session" ADD COLUMN "os" TEXT;
COMMIT;
