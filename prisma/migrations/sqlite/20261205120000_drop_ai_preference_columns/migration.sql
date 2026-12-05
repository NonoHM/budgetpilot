-- Drops User.aiInsightsEnabled and User.aiIncludeLabels (#1195): unread since 1.3 (#1010), ignored
-- by the 1.4 client (#1011). Never in a backup file, so every export restores as before.
--
-- SQLite drops one column per ALTER TABLE, and `prisma migrate deploy` wraps nothing in a
-- transaction, so both run inside one: all or none. Neither column is indexed or in a view or
-- trigger, so DROP COLUMN applies (sqlite.org/lang_altertable.html).
BEGIN;
ALTER TABLE "User" DROP COLUMN "aiInsightsEnabled";
ALTER TABLE "User" DROP COLUMN "aiIncludeLabels";
COMMIT;
