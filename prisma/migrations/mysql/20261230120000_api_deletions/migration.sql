-- What access tokens asked to delete, waiting for its day (#1804): one table, empty until then.
--
-- Additive: no existing table or row changes. Prisma's statement, unchanged, so
-- `prisma migrate diff` still matches. To go back, drop the table: what waits is then kept. An older
-- version runs on it and carries nothing out.

-- CreateTable
CREATE TABLE `ApiDeletion` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `tokenId` VARCHAR(191) NOT NULL,
    `kind` VARCHAR(191) NOT NULL,
    `targetId` VARCHAR(191) NOT NULL,
    `label` TEXT NOT NULL,
    `requestedAt` DATETIME(3) NOT NULL,
    `dueAt` DATETIME(3) NOT NULL,
    `seenAt` DATETIME(3) NULL,

    INDEX `ApiDeletion_tokenId_idx`(`tokenId`),
    INDEX `ApiDeletion_dueAt_seenAt_idx`(`dueAt`, `seenAt`),
    UNIQUE INDEX `ApiDeletion_userId_kind_targetId_key`(`userId`, `kind`, `targetId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `ApiDeletion` ADD CONSTRAINT `ApiDeletion_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ApiDeletion` ADD CONSTRAINT `ApiDeletion_tokenId_fkey` FOREIGN KEY (`tokenId`) REFERENCES `PersonalAccessToken`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

