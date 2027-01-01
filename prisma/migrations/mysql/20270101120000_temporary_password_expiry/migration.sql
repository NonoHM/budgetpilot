-- Until when a temporary password opens a session (#1429): one nullable column, no backfill. An account
-- that was given a temporary password before this, and never replaced it, needs another reset.
-- Rolling back = dropping it; temporary passwords then last for ever again.

-- AlterTable
ALTER TABLE `User` ADD COLUMN `temporaryPasswordExpiresAt` DATETIME(3) NULL;
