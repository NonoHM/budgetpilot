-- Lets the categories page count the transactions of each category from an index alone, instead of
-- opening every row of the member (#1907). See the comment on the index in prisma/schema.prisma.
--
-- It replaces the index on its first two columns, which it serves as well: one index more would slow
-- every write for nothing. The new one comes first, so no query is ever left without either.
--
-- Neither statement changes a row, so a cut between the two loses nothing: drop the new index and
-- follow « If a migration fails partway » in docs/operations.md. A version from before runs with the
-- new index, so going back needs no step for this one.

-- CreateIndex
CREATE INDEX `Transaction_userId_manualCategoryKey_categoryId_idx` ON `Transaction`(`userId`, `manualCategoryKey`, `categoryId`);

-- DropIndex
DROP INDEX `Transaction_userId_manualCategoryKey_idx` ON `Transaction`;
