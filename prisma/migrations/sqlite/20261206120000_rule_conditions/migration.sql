-- Rule conditions and the add-tags action (#1457): nullable columns on CategoryRule, NULL meaning
-- « no condition », and a CategoryRuleTag join table.
--
-- Additive: no existing row changes and no value is stamped, so every existing rule keeps matching
-- exactly what it matched. Prisma's statements, unchanged, so `prisma migrate diff` still matches.
-- `migrate deploy` wraps nothing in a transaction: a failure between statements leaves the
-- migration marked failed and the boot refuses to start; no stored figure is touched by any
-- statement. Recovery is by hand from the statement that failed onward.

-- CreateTable
CREATE TABLE "CategoryRuleTag" (
    "ruleId" TEXT NOT NULL,
    "tagId" TEXT NOT NULL,

    PRIMARY KEY ("ruleId", "tagId"),
    CONSTRAINT "CategoryRuleTag_ruleId_fkey" FOREIGN KEY ("ruleId") REFERENCES "CategoryRule" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "CategoryRuleTag_tagId_fkey" FOREIGN KEY ("tagId") REFERENCES "Tag" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_CategoryRule" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "matchText" TEXT NOT NULL,
    "targetCategory" TEXT NOT NULL,
    "targetNature" TEXT,
    "isRegex" BOOLEAN NOT NULL DEFAULT false,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "defaultRuleKey" TEXT,
    "accountId" TEXT,
    "direction" TEXT,
    "amountMinMinor" BIGINT,
    "amountMaxMinor" BIGINT,
    "amountCurrency" TEXT,
    "amountExponent" INTEGER,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "CategoryRule_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "CategoryRule_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_CategoryRule" ("createdAt", "defaultRuleKey", "enabled", "id", "isRegex", "matchText", "name", "targetCategory", "targetNature", "updatedAt", "userId") SELECT "createdAt", "defaultRuleKey", "enabled", "id", "isRegex", "matchText", "name", "targetCategory", "targetNature", "updatedAt", "userId" FROM "CategoryRule";
DROP TABLE "CategoryRule";
ALTER TABLE "new_CategoryRule" RENAME TO "CategoryRule";
CREATE INDEX "CategoryRule_userId_idx" ON "CategoryRule"("userId");
CREATE INDEX "CategoryRule_userId_enabled_idx" ON "CategoryRule"("userId", "enabled");
CREATE INDEX "CategoryRule_userId_targetCategory_idx" ON "CategoryRule"("userId", "targetCategory");
CREATE INDEX "CategoryRule_accountId_idx" ON "CategoryRule"("accountId");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE INDEX "CategoryRuleTag_tagId_idx" ON "CategoryRuleTag"("tagId");

