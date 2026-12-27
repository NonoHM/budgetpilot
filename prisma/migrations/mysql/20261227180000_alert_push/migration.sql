-- Alerts sent outside the app (#1458): two new tables, nothing existing changes. `AlertPush` holds
-- where a member has them sent (no address = nowhere) and `AlertSent` the ones already announced.
-- Prisma's statements, unchanged. Rolling back = dropping both.

-- CreateTable
CREATE TABLE `AlertPush` (
    `userId` VARCHAR(191) NOT NULL,
    `addressEncrypted` TEXT NULL,
    `topicSeed` VARCHAR(191) NOT NULL,
    `details` BOOLEAN NOT NULL,
    `locale` VARCHAR(191) NOT NULL,
    `primed` BOOLEAN NOT NULL,
    `failures` INTEGER NOT NULL,
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`userId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `AlertSent` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `alertKey` VARCHAR(191) NOT NULL,
    `sentAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `AlertSent_userId_alertKey_key`(`userId`, `alertKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `AlertPush` ADD CONSTRAINT `AlertPush_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `AlertSent` ADD CONSTRAINT `AlertSent_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
