-- Two indexes of the transactions gain the text a search compares, so that SQLite answers it from an
-- index alone (#1904). SQLite only: see SQLITE_INDEXES in src/lib/server/database/schemaGenerator.ts.
--
-- No statement changes a row, and each can run again: after a cut, follow « If a migration fails
-- partway » in docs/operations.md with --rolled-back. A version from before runs with these indexes,
-- which begin with the columns of the two they replace.

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Transaction_userId_date_id_labelFolded_idx" ON "Transaction"("userId", "date", "id", "labelFolded");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Transaction_userId_type_amountCents_date_currency_exponent_labelFolded_idx" ON "Transaction"("userId", "type", "amountCents", "date", "currency", "exponent", "labelFolded");

-- DropIndex
DROP INDEX IF EXISTS "Transaction_userId_date_idx";

-- DropIndex
DROP INDEX IF EXISTS "Transaction_userId_type_amountCents_date_currency_exponent_idx";
