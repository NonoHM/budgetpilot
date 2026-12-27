-- Browsers that show a member's alerts (#1734): one new table, nothing existing changes.
-- Prisma's statements, unchanged. Rolling back = dropping it.

-- CreateTable
CREATE TABLE `AlertDevice` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `sessionId` VARCHAR(191) NOT NULL,
    `endpointHash` VARCHAR(191) NOT NULL,
    `subscriptionEncrypted` TEXT NOT NULL,
    `browser` VARCHAR(191) NULL,
    `os` VARCHAR(191) NULL,
    `failures` INTEGER NOT NULL,
    `createdAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `AlertDevice_endpointHash_key`(`endpointHash`),
    INDEX `AlertDevice_userId_idx`(`userId`),
    INDEX `AlertDevice_sessionId_idx`(`sessionId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `AlertDevice` ADD CONSTRAINT `AlertDevice_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `AlertDevice` ADD CONSTRAINT `AlertDevice_sessionId_fkey` FOREIGN KEY (`sessionId`) REFERENCES `Session`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

