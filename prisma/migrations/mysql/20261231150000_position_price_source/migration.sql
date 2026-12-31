-- Where the price of a position is read from (#1955): four nullable columns, no existing row changes.
-- Rolling back = dropping them; the price and its day stay right, as if typed by hand.

-- AlterTable
ALTER TABLE `InvestmentPosition` ADD COLUMN `priceAskedAt` DATETIME(3) NULL,
    ADD COLUMN `priceCode` VARCHAR(191) NULL,
    ADD COLUMN `priceIssue` VARCHAR(191) NULL,
    ADD COLUMN `priceSource` VARCHAR(191) NULL;
