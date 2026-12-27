-- The settings an administrator changes on /admin (#1737): one table, empty until the first change.
--
-- Additive: no existing table or row changes. Prisma's statement, unchanged, so
-- `prisma migrate diff` still matches.

-- CreateTable
CREATE TABLE "InstanceSetting" (
    "name" TEXT NOT NULL,
    "value" TEXT NOT NULL,

    CONSTRAINT "InstanceSetting_pkey" PRIMARY KEY ("name")
);
