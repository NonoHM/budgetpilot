-- The member's own security activity (#1192 C1): one new table, nothing else touched.
--
-- Additive: no existing row changes. Prisma's statements, unchanged, so `prisma migrate diff` still
-- matches. `migrate deploy` wraps nothing in a transaction: a failure between statements leaves the
-- migration marked failed and the boot refuses to start; no stored figure is touched by any
-- statement. Recovery is by hand from the statement that failed onward.

-- CreateTable
CREATE TABLE `SecurityEvent` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `kind` VARCHAR(191) NOT NULL,
    `occurredAt` DATETIME(3) NOT NULL,
    `count` INTEGER NOT NULL DEFAULT 1,

    INDEX `SecurityEvent_userId_occurredAt_idx`(`userId`, `occurredAt`),
    INDEX `SecurityEvent_occurredAt_idx`(`occurredAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `SecurityEvent` ADD CONSTRAINT `SecurityEvent_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

