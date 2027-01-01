-- Until when a temporary password opens a session (#1429): one nullable column, no backfill. An account
-- that was given a temporary password before this, and never replaced it, needs another reset: what it
-- had opened is ended too, as a reset does, since it was not held to an hour.
-- Rolling back = dropping it; temporary passwords then last for ever again.

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "temporaryPasswordExpiresAt" TIMESTAMP(3);

DELETE FROM "Session" WHERE "userId" IN (SELECT "id" FROM "User" WHERE "forcePasswordChange" = true);
