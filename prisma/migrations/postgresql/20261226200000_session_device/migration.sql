-- The browser and system each session signed in from, for its owner to recognise it by (#1640).
--
-- Two nullable columns, no backfill: a session signed in before this reads as not identified. The
-- user agent itself is never stored.

-- AlterTable
ALTER TABLE "Session" ADD COLUMN     "browser" TEXT,
ADD COLUMN     "os" TEXT;
