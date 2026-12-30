-- The member's own thresholds for an unusual expense (#1739): two new columns, no row rewritten.
-- Every row takes what the app did before, 30 % from the default amount. An older version ignores
-- both. Rolling back = dropping them.

-- AlterTable
ALTER TABLE "AlertSettings" ADD COLUMN "unusualFromCents" BIGINT;
ALTER TABLE "AlertSettings" ADD COLUMN "unusualPercent" INTEGER DEFAULT 30;
