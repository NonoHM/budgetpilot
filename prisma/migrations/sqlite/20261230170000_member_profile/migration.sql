-- What a member says about themselves (#1905): three nullable columns on User, typed in the settings.
--
-- Additive: no existing row changes and no value is stamped. An older version keeps running on this
-- schema and ignores the columns. Rolling back = dropping them.
-- Prisma's statements, unchanged, so `prisma migrate diff` still matches.

-- AlterTable
ALTER TABLE "User" ADD COLUMN "birthDate" DATETIME;
ALTER TABLE "User" ADD COLUMN "firstName" TEXT;
ALTER TABLE "User" ADD COLUMN "lastName" TEXT;
