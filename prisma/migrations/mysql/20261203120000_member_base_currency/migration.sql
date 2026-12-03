-- The member's base currency (#1451): the ISO 4217 code every total of theirs is in. One column on
-- User, NOT NULL with a default of EUR, so every member who predates it reads exactly as before:
-- EUR was the only currency a total could be in (#313). A code, not a money pair: no amount is
-- written and no stored figure changes. One statement, so `migrate deploy` applies all or none.

-- AlterTable
ALTER TABLE `User` ADD COLUMN `baseCurrency` VARCHAR(191) NOT NULL DEFAULT 'EUR';
