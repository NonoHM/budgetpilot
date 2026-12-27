-- Where each line of the recent security activity came from (#1642): the coarse device label of
-- #1640 and the network of the address, /24 for IPv4 and /48 for IPv6.
--
-- Additive, no backfill: a line written before this keeps none of the four. The address and the user
-- agent themselves are never stored.

-- AlterTable
ALTER TABLE `SecurityEvent` ADD COLUMN `browser` VARCHAR(191) NULL,
    ADD COLUMN `network` VARCHAR(191) NULL,
    ADD COLUMN `originVaries` BOOLEAN NULL,
    ADD COLUMN `os` VARCHAR(191) NULL;
