-- How PDFs look (#1722): one table, empty until someone changes the look.
--
-- Additive: no existing table or row changes. Prisma's statement, unchanged, so
-- `prisma migrate diff` still matches. To go back, drop the table: PDFs take the default look again.

-- CreateTable
CREATE TABLE "PdfStyle" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT,
    "style" TEXT NOT NULL,
    "logoPng" BLOB,
    "font" BLOB,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "PdfStyle_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "PdfStyle_userId_key" ON "PdfStyle"("userId");

