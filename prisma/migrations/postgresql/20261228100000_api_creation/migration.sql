-- Rows added by an access token (#1731): one new table, nothing existing changes. Prisma's statements,
-- unchanged, so `prisma migrate diff` still matches. Rolling back = dropping the table: the rows a
-- token added stay, and only their origin and the keys of past requests are lost.

-- CreateTable
CREATE TABLE "ApiCreation" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "keyHash" TEXT NOT NULL,
    "requestHash" TEXT NOT NULL,
    "tokenName" TEXT NOT NULL,
    "transactionId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ApiCreation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ApiCreation_transactionId_key" ON "ApiCreation"("transactionId");

-- CreateIndex
CREATE UNIQUE INDEX "ApiCreation_userId_keyHash_key" ON "ApiCreation"("userId", "keyHash");

-- AddForeignKey
ALTER TABLE "ApiCreation" ADD CONSTRAINT "ApiCreation_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApiCreation" ADD CONSTRAINT "ApiCreation_transactionId_fkey" FOREIGN KEY ("transactionId") REFERENCES "Transaction"("id") ON DELETE SET NULL ON UPDATE CASCADE;

