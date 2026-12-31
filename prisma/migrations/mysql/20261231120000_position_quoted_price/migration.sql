-- The price of a position as typed, in another currency than its account's (#1460): two nullable
-- columns, no existing row changes. Rolling back = dropping both; `price` stays right.

-- AlterTable
ALTER TABLE `InvestmentPosition` ADD COLUMN `quotedCurrency` VARCHAR(191) NULL,
    ADD COLUMN `quotedPrice` VARCHAR(191) NULL;
