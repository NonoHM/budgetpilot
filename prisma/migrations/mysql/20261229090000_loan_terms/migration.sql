-- How a debt is repaid from the balance the row holds (#191): its payment, its yearly rate in millionths
-- and a due date, all three or none.
--
-- Additive, no backfill: every balance stored before this has no terms, and reads as it did. The version
-- before this one ignores the columns, and shows the balance entered instead of today's.

-- AlterTable
ALTER TABLE `NetWorthSnapshot` ADD COLUMN `loanFirstDueDate` VARCHAR(191) NULL,
    ADD COLUMN `loanPaymentCents` BIGINT NULL,
    ADD COLUMN `loanRatePpm` INTEGER NULL;
