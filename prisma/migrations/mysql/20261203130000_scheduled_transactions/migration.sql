-- Scheduled transactions a member declares (#189). A new table, so no stored row changes. Several
-- statements: a failure part way leaves an empty table or index behind, which a re-run reports
-- and a DROP of the new table clears, since nothing references it.

-- CreateTable
CREATE TABLE `ScheduledTransaction` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `label` VARCHAR(191) NOT NULL,
    `direction` VARCHAR(191) NOT NULL,
    `amountCents` BIGINT NOT NULL,
    `currency` VARCHAR(191) NOT NULL,
    `exponent` INTEGER NOT NULL,
    `cadence` VARCHAR(191) NOT NULL,
    `firstDate` DATETIME(3) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `ScheduledTransaction_userId_idx`(`userId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `ScheduledTransaction` ADD CONSTRAINT `ScheduledTransaction_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

