-- Exchange rates by date (#1452): ReferenceRate holds the ECB's public reference rates, install-wide;
-- MemberRate holds the rates a member typed, cascading with the member. Two new tables and no row
-- of an existing table read or written, so an interrupted deploy leaves existing data as it was.

-- CreateTable
CREATE TABLE `ReferenceRate` (
    `date` DATETIME(3) NOT NULL,
    `currency` VARCHAR(191) NOT NULL,
    `rate` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `ReferenceRate_currency_date_idx`(`currency`, `date`),
    PRIMARY KEY (`date`, `currency`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `MemberRate` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `date` DATETIME(3) NOT NULL,
    `currency` VARCHAR(191) NOT NULL,
    `rate` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `MemberRate_userId_currency_date_key`(`userId`, `currency`, `date`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `MemberRate` ADD CONSTRAINT `MemberRate_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

