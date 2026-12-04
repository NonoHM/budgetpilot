-- Exchange rates by date (#1452): ReferenceRate holds the ECB's public reference rates, install-wide;
-- MemberRate holds the rates a member typed, cascading with the member. Two new tables and no row
-- of an existing table read or written, so an interrupted deploy leaves existing data as it was.

-- CreateTable
CREATE TABLE "ReferenceRate" (
    "date" TIMESTAMP(3) NOT NULL,
    "currency" TEXT NOT NULL,
    "rate" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReferenceRate_pkey" PRIMARY KEY ("date","currency")
);

-- CreateTable
CREATE TABLE "MemberRate" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "currency" TEXT NOT NULL,
    "rate" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MemberRate_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ReferenceRate_currency_date_idx" ON "ReferenceRate"("currency", "date");

-- CreateIndex
CREATE UNIQUE INDEX "MemberRate_userId_currency_date_key" ON "MemberRate"("userId", "currency", "date");

-- AddForeignKey
ALTER TABLE "MemberRate" ADD CONSTRAINT "MemberRate_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

