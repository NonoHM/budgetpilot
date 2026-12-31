-- The label as a search compares it, so that the database finds a word itself (#1904). See the column
-- in prisma/schema.prisma.
--
-- Additive, one statement. Every existing row gets NULL, and the next start of the app fills it before
-- it serves anything (transactions/searchTextBackfill.ts). A version from before runs with the column in
-- place and does not see it, so going back needs no step here; the rows it adds are filled when this
-- version starts again.
--
-- Compared by code point: the default collation takes « é » for « e » and « ß » for « ss », and a search
-- would then find rows that the two other engines do not.

-- AlterTable
ALTER TABLE `Transaction` ADD COLUMN `labelFolded` TEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL;
