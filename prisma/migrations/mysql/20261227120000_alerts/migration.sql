-- Alerts inside the app (#1458): two new tables, nothing existing changes. `AlertSettings` holds the
-- alerts a member chose (no row = the defaults) and `AlertRead` the ones already seen. Prisma's
-- statements, unchanged, so `prisma migrate diff` still matches. Rolling back = dropping both.

-- CreateTable
CREATE TABLE `AlertSettings` (
    `userId` VARCHAR(191) NOT NULL,
    `consentExpiry` BOOLEAN NOT NULL,
    `weeklyDigest` BOOLEAN NOT NULL,
    `budgetLimit` BOOLEAN NOT NULL,
    `largeChargeCents` BIGINT NULL,
    `lowBalanceCents` BIGINT NULL,
    `currency` VARCHAR(191) NOT NULL,
    `exponent` INTEGER NOT NULL,
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`userId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `AlertRead` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `alertKey` VARCHAR(191) NOT NULL,
    `readAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `AlertRead_userId_alertKey_key`(`userId`, `alertKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `AlertSettings` ADD CONSTRAINT `AlertSettings_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `AlertRead` ADD CONSTRAINT `AlertRead_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

