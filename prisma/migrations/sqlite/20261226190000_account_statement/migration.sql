-- The statement of an account (#187): six nullable columns on Account. The starting balance and its
-- day, the last statement the member stated, and the last booked balance the bank sent (prefill
-- only). Every column is read and written through src/lib/server/accounts/reconciliation.ts, the
-- sync and the restore.
--
-- Additive: no existing row changes and no value is stamped, so every account reads « no statement
-- yet » until its member states one. An older version keeps running on this schema and ignores the
-- columns.
-- Prisma's statements, unchanged, so `prisma migrate diff` still matches.

-- AlterTable
ALTER TABLE "Account" ADD COLUMN "openingBalanceCents" BIGINT;
ALTER TABLE "Account" ADD COLUMN "openingDate" DATETIME;
ALTER TABLE "Account" ADD COLUMN "statementBalanceCents" BIGINT;
ALTER TABLE "Account" ADD COLUMN "statementDate" DATETIME;
ALTER TABLE "Account" ADD COLUMN "syncedBalanceCents" BIGINT;
ALTER TABLE "Account" ADD COLUMN "syncedBalanceDate" DATETIME;

