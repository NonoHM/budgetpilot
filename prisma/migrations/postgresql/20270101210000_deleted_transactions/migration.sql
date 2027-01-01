-- Which bank and file transactions the member deleted, so that none comes back (#1870): one table, empty
-- until then.
--
-- Additive: no existing table or row changes. Prisma's statement, unchanged, so
-- `prisma migrate diff` still matches. To go back, drop the table: what was deleted can then come back
-- with the next sync or import, as before. An older version runs on it and ignores it.

-- CreateTable
CREATE TABLE "DeletedTransaction" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "keyHash" TEXT NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DeletedTransaction_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DeletedTransaction_userId_idx" ON "DeletedTransaction"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "DeletedTransaction_accountId_keyHash_key" ON "DeletedTransaction"("accountId", "keyHash");

-- AddForeignKey
ALTER TABLE "DeletedTransaction" ADD CONSTRAINT "DeletedTransaction_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeletedTransaction" ADD CONSTRAINT "DeletedTransaction_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

