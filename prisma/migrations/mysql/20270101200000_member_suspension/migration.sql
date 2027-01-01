-- Since when an administrator has suspended an account (#2032): one nullable column, no backfill. Every
-- account there is stays active.
-- Rolling back = dropping it, or starting an older version on this database: a suspended member can then
-- sign in again. What the suspension ended (sessions, access tokens, invitations) stays ended.

-- AlterTable
ALTER TABLE `User` ADD COLUMN `suspendedAt` DATETIME(3) NULL;
