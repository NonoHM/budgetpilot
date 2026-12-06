-- Rule conditions and the add-tags action (#1457): nullable columns on CategoryRule, NULL meaning
-- « no condition », and a CategoryRuleTag join table.
--
-- Additive: no existing row changes and no value is stamped, so every existing rule keeps matching
-- exactly what it matched. Prisma's statements, unchanged, so `prisma migrate diff` still matches.
-- `migrate deploy` wraps nothing in a transaction: a failure between statements leaves the
-- migration marked failed and the boot refuses to start; no stored figure is touched by any
-- statement. Recovery is by hand from the statement that failed onward.

-- AlterTable
ALTER TABLE "CategoryRule" ADD COLUMN     "accountId" TEXT,
ADD COLUMN     "amountCurrency" TEXT,
ADD COLUMN     "amountExponent" INTEGER,
ADD COLUMN     "amountMaxMinor" BIGINT,
ADD COLUMN     "amountMinMinor" BIGINT,
ADD COLUMN     "direction" TEXT;

-- CreateTable
CREATE TABLE "CategoryRuleTag" (
    "ruleId" TEXT NOT NULL,
    "tagId" TEXT NOT NULL,

    CONSTRAINT "CategoryRuleTag_pkey" PRIMARY KEY ("ruleId","tagId")
);

-- CreateIndex
CREATE INDEX "CategoryRuleTag_tagId_idx" ON "CategoryRuleTag"("tagId");

-- CreateIndex
CREATE INDEX "CategoryRule_accountId_idx" ON "CategoryRule"("accountId");

-- AddForeignKey
ALTER TABLE "CategoryRule" ADD CONSTRAINT "CategoryRule_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CategoryRuleTag" ADD CONSTRAINT "CategoryRuleTag_ruleId_fkey" FOREIGN KEY ("ruleId") REFERENCES "CategoryRule"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CategoryRuleTag" ADD CONSTRAINT "CategoryRuleTag_tagId_fkey" FOREIGN KEY ("tagId") REFERENCES "Tag"("id") ON DELETE CASCADE ON UPDATE CASCADE;

