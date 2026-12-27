-- What an access token adds besides transactions (#1731): two nullable columns, nothing existing changes.
-- Rolling back = dropping their foreign keys and indexes, then the columns: the budgets and net worth accounts a token added stay, and only the
-- keys of those requests are lost.

-- AlterTable
ALTER TABLE `ApiCreation` ADD COLUMN `budgetId` VARCHAR(191) NULL,
    ADD COLUMN `netWorthAccountId` VARCHAR(191) NULL;

-- CreateIndex
CREATE UNIQUE INDEX `ApiCreation_budgetId_key` ON `ApiCreation`(`budgetId`);

-- CreateIndex
CREATE UNIQUE INDEX `ApiCreation_netWorthAccountId_key` ON `ApiCreation`(`netWorthAccountId`);

-- AddForeignKey
ALTER TABLE `ApiCreation` ADD CONSTRAINT `ApiCreation_budgetId_fkey` FOREIGN KEY (`budgetId`) REFERENCES `MonthlyBudget`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ApiCreation` ADD CONSTRAINT `ApiCreation_netWorthAccountId_fkey` FOREIGN KEY (`netWorthAccountId`) REFERENCES `NetWorthAccount`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
