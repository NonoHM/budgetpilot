-- Alerts inside the app (#1458): two new tables, nothing existing changes. `AlertSettings` holds the
-- alerts a member chose (no row = the defaults) and `AlertRead` the ones already seen. Prisma's
-- statements, unchanged, so `prisma migrate diff` still matches. Rolling back = dropping both.

-- CreateTable
CREATE TABLE "AlertSettings" (
    "userId" TEXT NOT NULL,
    "consentExpiry" BOOLEAN NOT NULL,
    "weeklyDigest" BOOLEAN NOT NULL,
    "budgetLimit" BOOLEAN NOT NULL,
    "largeChargeCents" BIGINT,
    "lowBalanceCents" BIGINT,
    "currency" TEXT NOT NULL,
    "exponent" INTEGER NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AlertSettings_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "AlertRead" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "alertKey" TEXT NOT NULL,
    "readAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AlertRead_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AlertRead_userId_alertKey_key" ON "AlertRead"("userId", "alertKey");

-- AddForeignKey
ALTER TABLE "AlertSettings" ADD CONSTRAINT "AlertSettings_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AlertRead" ADD CONSTRAINT "AlertRead_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

