-- Drops User.aiInsightsEnabled and User.aiIncludeLabels (#1195): unread since 1.3 (#1010), ignored
-- by the 1.4 client (#1011). Never in a backup file, so every export restores as before.
--
-- One statement, so `migrate deploy` has nothing to leave half done.
ALTER TABLE `User` DROP COLUMN `aiInsightsEnabled`,
    DROP COLUMN `aiIncludeLabels`;
