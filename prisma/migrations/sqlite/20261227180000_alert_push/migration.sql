-- Alerts sent outside the app (#1458): two new tables, nothing existing changes. `AlertPush` holds
-- where a member has them sent (no address = nowhere) and `AlertSent` the ones already announced.
-- Prisma's statements, unchanged. Rolling back = dropping both.

-- CreateTable
CREATE TABLE "AlertPush" (
    "userId" TEXT NOT NULL PRIMARY KEY,
    "addressEncrypted" TEXT,
    "topicSeed" TEXT NOT NULL,
    "details" BOOLEAN NOT NULL,
    "locale" TEXT NOT NULL,
    "primed" BOOLEAN NOT NULL,
    "failures" INTEGER NOT NULL,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "AlertPush_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "AlertSent" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "alertKey" TEXT NOT NULL,
    "sentAt" DATETIME NOT NULL,
    CONSTRAINT "AlertSent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "AlertSent_userId_alertKey_key" ON "AlertSent"("userId", "alertKey");
