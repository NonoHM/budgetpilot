-- Drops the two AI preference columns of the dashboard tips removed in 1.3 (#1195, closing #1011,
-- decision record #1009). Nothing has read them since 1.3 (#1010), and the 1.4 client was built with
-- both fields `@ignore`d, so it neither reads nor writes them: GitLab's « Dropping the column
-- (release M+1) » after « Ignoring the column (release M) » (docs.gitlab.com, « Avoiding downtime in
-- migrations »). The 1.4 client still starts on this database; the 1.3 client, which writes and
-- selects both, fails with P2022. Either way, going back restores the pre-upgrade backup
-- (docs/operations.md, « Rolling back a bad release »).
--
-- No backup carried either column (never in `src/lib/server/backup/schema.ts`), so every export
-- restores as before.
--
-- One statement, so `migrate deploy` has nothing to leave half done.
ALTER TABLE `User` DROP COLUMN `aiInsightsEnabled`,
    DROP COLUMN `aiIncludeLabels`;
