-- What an access token adds besides transactions (#1731): two nullable columns, nothing existing changes.
-- Rolling back = dropping their foreign keys and indexes, then the columns: the budgets and net worth accounts a token added stay, and only the
-- keys of those requests are lost.
--
-- Columns added in place: SQLite takes a foreign key on a new column that is NULL, so the table is not
-- rebuilt as Prisma would, and `prisma migrate diff` still matches.

-- AlterTable
ALTER TABLE "ApiCreation" ADD COLUMN "budgetId" TEXT CONSTRAINT "ApiCreation_budgetId_fkey" REFERENCES "MonthlyBudget" ("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ApiCreation" ADD COLUMN "netWorthAccountId" TEXT CONSTRAINT "ApiCreation_netWorthAccountId_fkey" REFERENCES "NetWorthAccount" ("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- CreateIndex
CREATE UNIQUE INDEX "ApiCreation_budgetId_key" ON "ApiCreation"("budgetId");

-- CreateIndex
CREATE UNIQUE INDEX "ApiCreation_netWorthAccountId_key" ON "ApiCreation"("netWorthAccountId");
