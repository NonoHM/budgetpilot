-- A receipt may wait for its transaction (#1759): Receipt.transactionId becomes nullable, and
-- Receipt.userId names the member it belonged to through that transaction until now.
--
-- `prisma migrate deploy` wraps nothing in a transaction, so the whole is wrapped here: a failure or a
-- cut leaves the table as it was.
--
-- Going back: restore the backup made before the update. The version before this one starts on this
-- schema and reads the receipts of the transactions, but adds none.
BEGIN;
ALTER TABLE "Receipt" ADD COLUMN "userId" TEXT;
UPDATE "Receipt" r SET "userId" = t."userId" FROM "Transaction" t WHERE t."id" = r."transactionId";
ALTER TABLE "Receipt" ALTER COLUMN "userId" SET NOT NULL,
    ALTER COLUMN "transactionId" DROP NOT NULL;
CREATE INDEX "Receipt_userId_transactionId_idx" ON "Receipt"("userId", "transactionId");
ALTER TABLE "Receipt" ADD CONSTRAINT "Receipt_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
COMMIT;
