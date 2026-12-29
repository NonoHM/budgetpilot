-- How PDFs look (#1722): one table, empty until someone changes the look.
--
-- Additive: no existing table or row changes. Prisma's statement, unchanged, so
-- `prisma migrate diff` still matches. To go back, drop the table: PDFs take the default look again.

-- CreateTable
CREATE TABLE "PdfStyle" (
    "id" TEXT NOT NULL,
    "userId" TEXT,
    "face" TEXT NOT NULL,
    "ground" TEXT NOT NULL,
    "motif" TEXT NOT NULL,
    "accent" TEXT NOT NULL,
    "logo" TEXT NOT NULL,
    "totals" BOOLEAN NOT NULL,
    "categories" BOOLEAN NOT NULL,
    "logoPng" BYTEA,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PdfStyle_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PdfStyle_userId_key" ON "PdfStyle"("userId");

-- AddForeignKey
ALTER TABLE "PdfStyle" ADD CONSTRAINT "PdfStyle_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

