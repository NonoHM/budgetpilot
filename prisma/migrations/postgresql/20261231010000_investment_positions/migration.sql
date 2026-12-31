-- What an investment account holds (#1460): one new table and one nullable column, no existing row
-- changes. Prisma's statements, unchanged. Rolling back = dropping both.

-- AlterTable
ALTER TABLE "NetWorthAccount" ADD COLUMN     "cashCents" BIGINT;

-- CreateTable
CREATE TABLE "InvestmentPosition" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "nameKey" TEXT NOT NULL,
    "quantity" TEXT NOT NULL,
    "price" TEXT NOT NULL,
    "pricedOn" TEXT NOT NULL,
    "paidCents" BIGINT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InvestmentPosition_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "InvestmentPosition_userId_idx" ON "InvestmentPosition"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "InvestmentPosition_accountId_nameKey_key" ON "InvestmentPosition"("accountId", "nameKey");

-- AddForeignKey
ALTER TABLE "InvestmentPosition" ADD CONSTRAINT "InvestmentPosition_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvestmentPosition" ADD CONSTRAINT "InvestmentPosition_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "NetWorthAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

