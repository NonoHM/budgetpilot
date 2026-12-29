-- How PDFs look (#1722): one table, empty until someone changes the look.
--
-- Additive: no existing table or row changes. Prisma's statement, unchanged, so
-- `prisma migrate diff` still matches. To go back, drop the table: PDFs take the default look again.

-- CreateTable
CREATE TABLE `PdfStyle` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NULL,
    `face` VARCHAR(191) NOT NULL,
    `ground` VARCHAR(191) NOT NULL,
    `motif` VARCHAR(191) NOT NULL,
    `accent` VARCHAR(191) NOT NULL,
    `logo` VARCHAR(191) NOT NULL,
    `totals` BOOLEAN NOT NULL,
    `categories` BOOLEAN NOT NULL,
    `logoPng` LONGBLOB NULL,
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `PdfStyle_userId_key`(`userId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `PdfStyle` ADD CONSTRAINT `PdfStyle_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

