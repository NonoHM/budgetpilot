-- A receipt may wait for its transaction (#1759): Receipt.transactionId becomes nullable, and
-- Receipt.userId names the member it belonged to through that transaction until now.
--
-- MySQL commits each ALTER on its own. No statement changes a value stored before, so a cut leaves
-- every receipt whole and the boot refuses to start. To run the file again from the start: drop
-- `Receipt`.`userId` if it is there, then `prisma migrate resolve --rolled-back`. The last statement
-- is one ALTER, so after it nothing is left to do but `--applied`.
--
-- Going back: restore the backup made before the update. The version before this one starts on this
-- schema and reads the receipts of the transactions, but adds none.
ALTER TABLE `Receipt` ADD COLUMN `userId` VARCHAR(191) NULL;
UPDATE `Receipt` r JOIN `Transaction` t ON t.`id` = r.`transactionId` SET r.`userId` = t.`userId`;
ALTER TABLE `Receipt` MODIFY `userId` VARCHAR(191) NOT NULL,
    MODIFY `transactionId` VARCHAR(191) NULL,
    ADD INDEX `Receipt_userId_transactionId_idx`(`userId`, `transactionId`),
    ADD CONSTRAINT `Receipt_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
