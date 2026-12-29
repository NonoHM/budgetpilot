-- The permissions of an access token no longer fit in 191 characters (#1799). SQLite and PostgreSQL
-- already store them as unbounded text, so only this engine has a migration. No value changes, and
-- running it twice gives the same column.
-- Rolling back = MODIFY `scopes` VARCHAR(191) NOT NULL, once every token whose list is longer is
-- deleted (its script then needs a new one): strict mode refuses to shorten a longer value.
-- Then delete this migration's row in `_prisma_migrations`, or a later update would not widen it again.
-- An older version of the app runs on the wider column as it is, so going back rarely needs this.

-- AlterTable
ALTER TABLE `PersonalAccessToken` MODIFY `scopes` TEXT NOT NULL;
