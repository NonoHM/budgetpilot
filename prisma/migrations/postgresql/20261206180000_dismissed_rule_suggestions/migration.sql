-- Dismissed rule suggestions (#1521): one new table, nothing existing changes. Prisma's statements,
-- unchanged, so `prisma migrate diff` still matches. Rolling back = dropping the table; a lost
-- row only shows a suggestion again.

-- CreateTable
CREATE TABLE "DismissedRuleSuggestion" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "matchText" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DismissedRuleSuggestion_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DismissedRuleSuggestion_userId_idx" ON "DismissedRuleSuggestion"("userId");

-- AddForeignKey
ALTER TABLE "DismissedRuleSuggestion" ADD CONSTRAINT "DismissedRuleSuggestion_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

