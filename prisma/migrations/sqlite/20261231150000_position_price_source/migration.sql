-- Where the price of a position is read from (#1955): four nullable columns, no existing row changes.
-- Rolling back = dropping them; the price and its day stay right, as if typed by hand.

-- AlterTable
ALTER TABLE "InvestmentPosition" ADD COLUMN "priceAskedAt" DATETIME;
ALTER TABLE "InvestmentPosition" ADD COLUMN "priceCode" TEXT;
ALTER TABLE "InvestmentPosition" ADD COLUMN "priceIssue" TEXT;
ALTER TABLE "InvestmentPosition" ADD COLUMN "priceSource" TEXT;
