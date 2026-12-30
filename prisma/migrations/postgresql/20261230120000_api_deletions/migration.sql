-- What access tokens asked to delete, waiting for its day (#1804): one table, empty until then.
--
-- Additive: no existing table or row changes. Prisma's statement, unchanged, so
-- `prisma migrate diff` still matches. To go back, drop the table: what waits is then kept. An older
-- version runs on it and carries nothing out.

-- CreateTable
CREATE TABLE "ApiDeletion" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "tokenId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "targetId" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "requestedAt" TIMESTAMP(3) NOT NULL,
    "dueAt" TIMESTAMP(3) NOT NULL,
    "seenAt" TIMESTAMP(3),

    CONSTRAINT "ApiDeletion_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ApiDeletion_tokenId_idx" ON "ApiDeletion"("tokenId");

-- CreateIndex
CREATE INDEX "ApiDeletion_dueAt_seenAt_idx" ON "ApiDeletion"("dueAt", "seenAt");

-- CreateIndex
CREATE UNIQUE INDEX "ApiDeletion_userId_kind_targetId_key" ON "ApiDeletion"("userId", "kind", "targetId");

-- AddForeignKey
ALTER TABLE "ApiDeletion" ADD CONSTRAINT "ApiDeletion_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApiDeletion" ADD CONSTRAINT "ApiDeletion_tokenId_fkey" FOREIGN KEY ("tokenId") REFERENCES "PersonalAccessToken"("id") ON DELETE CASCADE ON UPDATE CASCADE;

