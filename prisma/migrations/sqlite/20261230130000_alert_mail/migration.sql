-- Alerts by mail to a confirmed address (#1735): one new table, nothing existing changes.
-- Prisma's statements, unchanged. Rolling back = dropping it.

-- CreateTable
CREATE TABLE "AlertMail" (
    "userId" TEXT NOT NULL PRIMARY KEY,
    "address" TEXT,
    "failures" INTEGER NOT NULL,
    "pendingEncrypted" TEXT,
    "codeExpiresAt" DATETIME,
    "codeTries" INTEGER NOT NULL,
    CONSTRAINT "AlertMail_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

