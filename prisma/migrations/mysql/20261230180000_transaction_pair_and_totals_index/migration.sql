-- Lets the transactions page find transfer pairs and add up its totals from an index alone, instead
-- of reading the member's whole history on every visit (#1900). See the comments on both indexes
-- in prisma/schema.prisma.
--
-- The second index finds the newest rows the member filed by hand, read for the suggestions.
--
-- Neither statement changes a row, so a cut between the two loses nothing: drop the first index and
-- follow « If a migration fails partway » in docs/operations.md. A version from before runs with both
-- indexes in place, so going back needs no step here.

-- CreateIndex
CREATE INDEX `Transaction_userId_type_amountCents_date_currency_exponent_idx` ON `Transaction`(`userId`, `type`, `amountCents`, `date`, `currency`, `exponent`);

-- CreateIndex
CREATE INDEX `Transaction_userId_manualCategorySource_date_idx` ON `Transaction`(`userId`, `manualCategorySource`, `date`);
