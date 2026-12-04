-- Exchange rates by date (#1452): ReferenceRate holds the ECB's public reference rates, install-wide;
-- MemberRate holds the rates a member typed, cascading with the member. Two new tables and no row
-- of an existing table read or written, so an interrupted deploy leaves existing data as it was.

-- CreateTable
CREATE TABLE "ReferenceRate" (
    "date" DATETIME NOT NULL,
    "currency" TEXT NOT NULL,
    "rate" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY ("date", "currency")
);

-- CreateTable
CREATE TABLE "MemberRate" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "date" DATETIME NOT NULL,
    "currency" TEXT NOT NULL,
    "rate" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "MemberRate_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "ReferenceRate_currency_date_idx" ON "ReferenceRate"("currency", "date");

-- CreateIndex
CREATE UNIQUE INDEX "MemberRate_userId_currency_date_key" ON "MemberRate"("userId", "currency", "date");

