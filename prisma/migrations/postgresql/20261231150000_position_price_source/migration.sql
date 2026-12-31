-- Where the price of a position is read from (#1955): four nullable columns, no existing row changes.
-- Rolling back = dropping them; the price and its day stay right, as if typed by hand.

-- AlterTable
ALTER TABLE "InvestmentPosition" ADD COLUMN     "priceAskedAt" TIMESTAMP(3),
ADD COLUMN     "priceCode" TEXT,
ADD COLUMN     "priceIssue" TEXT,
ADD COLUMN     "priceSource" TEXT;
