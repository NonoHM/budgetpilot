-- Where each line of the recent security activity came from (#1642): the coarse device label of
-- #1640 and the network of the address, /24 for IPv4 and /48 for IPv6.
--
-- Additive, no backfill: a line written before this keeps none of the four. The address and the user
-- agent themselves are never stored.
--
-- SQLite adds one column per statement and `prisma migrate deploy` wraps nothing in a transaction,
-- so the four are wrapped here: a failure leaves none.
BEGIN;
ALTER TABLE "SecurityEvent" ADD COLUMN "browser" TEXT;
ALTER TABLE "SecurityEvent" ADD COLUMN "os" TEXT;
ALTER TABLE "SecurityEvent" ADD COLUMN "network" TEXT;
ALTER TABLE "SecurityEvent" ADD COLUMN "originVaries" BOOLEAN;
COMMIT;
