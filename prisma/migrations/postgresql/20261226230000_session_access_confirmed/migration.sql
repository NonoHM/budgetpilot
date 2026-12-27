-- Until when a session may end other sessions without proving a secret again.
--
-- One nullable column, no backfill: every session signed in before this is asked, as it was.

-- AlterTable
ALTER TABLE "Session" ADD COLUMN     "accessConfirmedUntil" TIMESTAMP(3);
