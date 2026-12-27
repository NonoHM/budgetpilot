-- Browsers that show a member's alerts (#1734): one new table, nothing existing changes.
-- Prisma's statements, unchanged. Rolling back = dropping it.

-- CreateTable
CREATE TABLE "AlertDevice" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "endpointHash" TEXT NOT NULL,
    "subscriptionEncrypted" TEXT NOT NULL,
    "browser" TEXT,
    "os" TEXT,
    "failures" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AlertDevice_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AlertDevice_endpointHash_key" ON "AlertDevice"("endpointHash");

-- CreateIndex
CREATE INDEX "AlertDevice_userId_idx" ON "AlertDevice"("userId");

-- CreateIndex
CREATE INDEX "AlertDevice_sessionId_idx" ON "AlertDevice"("sessionId");

-- AddForeignKey
ALTER TABLE "AlertDevice" ADD CONSTRAINT "AlertDevice_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AlertDevice" ADD CONSTRAINT "AlertDevice_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "Session"("id") ON DELETE CASCADE ON UPDATE CASCADE;

