-- Alerts by mail to a confirmed address (#1735): one new table, nothing existing changes.
-- Prisma's statements, unchanged. Rolling back = dropping it.

-- CreateTable
CREATE TABLE `AlertMail` (
    `userId` VARCHAR(191) NOT NULL,
    `address` VARCHAR(254) NULL,
    `failures` INTEGER NOT NULL,
    `pendingEncrypted` TEXT NULL,
    `codeExpiresAt` DATETIME(3) NULL,
    `codeTries` INTEGER NOT NULL,

    PRIMARY KEY (`userId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `AlertMail` ADD CONSTRAINT `AlertMail_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

