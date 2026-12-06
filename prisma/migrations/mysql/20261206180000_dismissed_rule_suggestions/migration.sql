-- Dismissed rule suggestions (#1521): one new table, nothing existing changes. Prisma's statements,
-- unchanged, so `prisma migrate diff` still matches. Rolling back = dropping the table; a lost
-- row only shows a suggestion again.

-- CreateTable
CREATE TABLE `DismissedRuleSuggestion` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `matchText` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `DismissedRuleSuggestion_userId_idx`(`userId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `DismissedRuleSuggestion` ADD CONSTRAINT `DismissedRuleSuggestion_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

