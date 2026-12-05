-- Drops the two AI preference columns of the dashboard tips removed in 1.3 (#1195, closing #1011,
-- decision record #1009). Nothing has read them since 1.3 (#1010), and the 1.4 client was built with
-- both fields `@ignore`d, so it neither reads nor writes them: GitLab's « Dropping the column
-- (release M+1) » after « Ignoring the column (release M) » (docs.gitlab.com, « Avoiding downtime in
-- migrations »). A rollback to 1.4 keeps working on this database; a rollback to 1.3, whose client
-- still writes and selects both, does not (P2022 on sign-up and on a whole-row read).
--
-- No backup carried either column (never in `src/lib/server/backup/schema.ts`), so every export
-- restores as before.
--
-- SQLite drops one column per ALTER TABLE, and `prisma migrate deploy` wraps nothing in a
-- transaction, so both statements run inside one: all or none. Neither column is indexed or used
-- by a view or trigger, so DROP COLUMN needs no table rebuild (sqlite.org/lang_altertable.html).
BEGIN;
ALTER TABLE "User" DROP COLUMN "aiInsightsEnabled";
ALTER TABLE "User" DROP COLUMN "aiIncludeLabels";
COMMIT;
