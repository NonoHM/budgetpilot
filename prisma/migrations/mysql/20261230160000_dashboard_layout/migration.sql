-- The blocks of a member's dashboard and their order (#1882).
--
-- Additive: NULL, the value every existing row gets, is the default layout. To go back, drop the
-- column: every member sees the default layout again.

-- AlterTable
ALTER TABLE `User` ADD COLUMN `dashboardLayout` TEXT NULL;
