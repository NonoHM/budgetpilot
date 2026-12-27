-- Rows added by an access token (#1731): one new table, nothing existing changes. Prisma's statements,
-- unchanged, so `prisma migrate diff` still matches. Rolling back = dropping the table: the rows a
-- token added stay, and only their origin and the keys of past requests are lost.

-- CreateTable
CREATE TABLE `ApiCreation` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `keyHash` VARCHAR(191) NOT NULL,
    `requestHash` VARCHAR(191) NOT NULL,
    `tokenName` VARCHAR(191) NOT NULL,
    `transactionId` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `ApiCreation_transactionId_key`(`transactionId`),
    UNIQUE INDEX `ApiCreation_userId_keyHash_key`(`userId`, `keyHash`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `ApiCreation` ADD CONSTRAINT `ApiCreation_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ApiCreation` ADD CONSTRAINT `ApiCreation_transactionId_fkey` FOREIGN KEY (`transactionId`) REFERENCES `Transaction`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

