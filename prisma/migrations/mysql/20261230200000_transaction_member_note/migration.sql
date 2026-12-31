-- What a member writes on a transaction that a bank or a file brought (#1939).
--
-- Additive: NULL, the value every existing row gets, is no note. To go back, drop the column: only
-- the notes written on those transactions are lost, the text of the bank stays in `notes`.
-- A backup made meanwhile holds the field, and a version without it refuses that file.

-- AlterTable
ALTER TABLE `Transaction` ADD COLUMN `memberNote` TEXT NULL;
