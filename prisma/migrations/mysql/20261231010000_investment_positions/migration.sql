-- What an investment account holds (#1460): one new table and one nullable column, no existing row
-- changes. Prisma's statements, unchanged. Rolling back = dropping both.

-- AlterTable
ALTER TABLE `NetWorthAccount` ADD COLUMN `cashCents` BIGINT NULL;

-- CreateTable
CREATE TABLE `InvestmentPosition` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `accountId` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `nameKey` VARCHAR(191) NOT NULL,
    `quantity` VARCHAR(191) NOT NULL,
    `price` VARCHAR(191) NOT NULL,
    `pricedOn` VARCHAR(191) NOT NULL,
    `paidCents` BIGINT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `InvestmentPosition_userId_idx`(`userId`),
    UNIQUE INDEX `InvestmentPosition_accountId_nameKey_key`(`accountId`, `nameKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `InvestmentPosition` ADD CONSTRAINT `InvestmentPosition_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `InvestmentPosition` ADD CONSTRAINT `InvestmentPosition_accountId_fkey` FOREIGN KEY (`accountId`) REFERENCES `NetWorthAccount`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

