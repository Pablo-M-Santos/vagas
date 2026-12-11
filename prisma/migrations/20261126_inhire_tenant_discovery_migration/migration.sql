-- Migration: InHire tenant discovery (SQLite / Turso)
--
-- Equivalente ao `prisma db push` para um banco criado ANTES da integração InHire.
-- Gerada com:
--   npx prisma migrate diff --from-url "file:./prisma/dev.db" \
--     --to-schema-datamodel prisma/schema.prisma --script
--
-- Ordem importa: InHireTenant precisa existir antes da FK em Job, e o SQLite não
-- suporta ADD CONSTRAINT — por isso a tabela Job é reconstruída (RedefineTables).
--
-- NÃO aplicar em bancos que já receberam `npx prisma db push` (as colunas existem).

-- CreateTable
CREATE TABLE "InHireTenant" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenant" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DISCOVERED',
    "discoveryOrigin" TEXT NOT NULL DEFAULT 'MANUAL',
    "firstSeenAt" DATETIME,
    "lastValidatedAt" DATETIME,
    "lastCollectedAt" DATETIME,
    "collectionStatus" TEXT NOT NULL DEFAULT 'PENDING',
    "validationError" TEXT,
    "jobsCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- RedefineTables (adiciona firstSeenAt/tenantId + FK para InHireTenant)
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Job" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "externalJobId" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "company" TEXT NOT NULL,
    "location" TEXT,
    "jobUrl" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "matchedKeywords" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'NEW',
    "postedAt" DATETIME,
    "firstSeenAt" DATETIME,
    "tenantId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Job_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "InHireTenant" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_Job" ("company", "createdAt", "description", "externalJobId", "id", "jobUrl", "location", "matchedKeywords", "platform", "postedAt", "status", "title", "updatedAt")
SELECT "company", "createdAt", "description", "externalJobId", "id", "jobUrl", "location", "matchedKeywords", "platform", "postedAt", "status", "title", "updatedAt" FROM "Job";
DROP TABLE "Job";
ALTER TABLE "new_Job" RENAME TO "Job";
CREATE INDEX "Job_tenantId_idx" ON "Job"("tenantId");
CREATE UNIQUE INDEX "Job_platform_externalJobId_key" ON "Job"("platform", "externalJobId");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE UNIQUE INDEX "InHireTenant_tenant_key" ON "InHireTenant"("tenant");
