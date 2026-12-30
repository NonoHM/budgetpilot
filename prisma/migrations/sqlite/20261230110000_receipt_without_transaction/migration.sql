-- A receipt may wait for its transaction (#1759): Receipt.transactionId becomes nullable, and
-- Receipt.userId names the member it belonged to through that transaction until now.
--
-- SQLite changes a column's nullability by rebuilding the table. Nothing references "Receipt", so no
-- foreign key pragma is needed. `prisma migrate deploy` wraps nothing in a transaction, so the whole
-- is wrapped here: a failure or a cut leaves the table as it was.
--
-- Going back: restore the copy made before the update. The version before this one starts on this
-- schema and reads the receipts of the transactions, but adds none.
BEGIN;
CREATE TABLE "new_Receipt" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "transactionId" TEXT,
    "fileId" TEXT,
    "fileName" TEXT NOT NULL,
    "format" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Receipt_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Receipt_transactionId_fkey" FOREIGN KEY ("transactionId") REFERENCES "Transaction" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_Receipt" ("id", "userId", "transactionId", "fileId", "fileName", "format", "sizeBytes", "sha256", "createdAt")
SELECT r."id", t."userId", r."transactionId", r."fileId", r."fileName", r."format", r."sizeBytes", r."sha256", r."createdAt"
FROM "Receipt" r JOIN "Transaction" t ON t."id" = r."transactionId";
DROP TABLE "Receipt";
ALTER TABLE "new_Receipt" RENAME TO "Receipt";
CREATE UNIQUE INDEX "Receipt_fileId_key" ON "Receipt"("fileId");
CREATE INDEX "Receipt_transactionId_idx" ON "Receipt"("transactionId");
CREATE INDEX "Receipt_userId_transactionId_idx" ON "Receipt"("userId", "transactionId");
COMMIT;
