-- Dismissed rule suggestions (#1521): one new table, nothing existing changes. Prisma's statements,
-- unchanged, so `prisma migrate diff` still matches. Rolling back = dropping the table; a lost
-- row only shows a suggestion again.

-- CreateTable
CREATE TABLE "DismissedRuleSuggestion" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "matchText" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "DismissedRuleSuggestion_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "DismissedRuleSuggestion_userId_idx" ON "DismissedRuleSuggestion"("userId");

