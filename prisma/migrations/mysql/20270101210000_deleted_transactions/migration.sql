-- Which bank and file transactions the member deleted, so that none comes back (#1870): one table, empty
-- until then.
--
-- Additive: no existing table or row changes. Prisma's statement, unchanged, so
-- `prisma migrate diff` still matches. To go back, drop the table: what was deleted can then come back
-- with the next sync or import, as before. An older version runs on it and ignores it.

-- CreateTable
CREATE TABLE `DeletedTransaction` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `accountId` VARCHAR(191) NOT NULL,
    `keyHash` VARCHAR(191) NOT NULL,
    `date` DATETIME(3) NOT NULL,

    INDEX `DeletedTransaction_userId_idx`(`userId`),
    UNIQUE INDEX `DeletedTransaction_accountId_keyHash_key`(`accountId`, `keyHash`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `DeletedTransaction` ADD CONSTRAINT `DeletedTransaction_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `DeletedTransaction` ADD CONSTRAINT `DeletedTransaction_accountId_fkey` FOREIGN KEY (`accountId`) REFERENCES `Account`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

