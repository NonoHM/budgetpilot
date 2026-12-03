-- The month a member ticked « carry unspent balance to next month » on a budget (#1456): one nullable
-- column on MonthlyBudget. Written only by the server (the /budgets actions, from its own clock) and by
-- the backup restore, never posted as a value. The carried amount is never stored: it is recomputed
-- from this month, the limit and the spend.
--
-- Additive: no existing row changes and no value is stamped, so every budget written before this
-- migration carries nothing, as before. One statement per engine, so `migrate deploy` has nothing to
-- leave half done.

-- AlterTable
ALTER TABLE `MonthlyBudget` ADD COLUMN `carryFromMonth` VARCHAR(191) NULL;
