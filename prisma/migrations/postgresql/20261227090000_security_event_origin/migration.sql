-- Where each line of the recent security activity came from (#1642): the coarse device label of
-- #1640 and the network of the address, /24 for IPv4 and /48 for IPv6.
--
-- Additive, no backfill: a line written before this keeps none of the four. The address and the user
-- agent themselves are never stored.

-- AlterTable
ALTER TABLE "SecurityEvent" ADD COLUMN     "browser" TEXT,
ADD COLUMN     "network" TEXT,
ADD COLUMN     "originVaries" BOOLEAN,
ADD COLUMN     "os" TEXT;
