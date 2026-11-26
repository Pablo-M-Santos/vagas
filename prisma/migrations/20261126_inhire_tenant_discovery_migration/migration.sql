-- Migration: InHireTenant discovery
-- Esta migration adiciona o modelo InHireTenant e os campos necessários
-- para suportar a descoberta automática de tenants InHire.
-- Não aplicar manualmente sem autorização (usa `npx prisma db push` ou migration específica).

-- Adicionar colunas ao modelo Job
ALTER TABLE "Job" ADD COLUMN "firstSeenAt" TIMESTAMP;
ALTER TABLE "Job" ADD COLUMN "tenantId" TEXT;

-- Adicionar constraint FK (ON DELETE SET NULL)
ALTER TABLE "Job" ADD CONSTRAINT "Job_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "InHireTenant"("id") ON DELETE SET NULL;

-- Criar modelo InHireTenant
CREATE TABLE "InHireTenant" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "tenant" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'DISCOVERED',
  "discoveryOrigin" TEXT NOT NULL DEFAULT 'MANUAL',
  "firstSeenAt" TIMESTAMP,
  "lastValidatedAt" TIMESTAMP,
  "lastCollectedAt" TIMESTAMP,
  "collectionStatus" TEXT NOT NULL DEFAULT 'PENDING',
  "validationError" TEXT,
  "createdAt" TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE ("tenant")
);

-- Criar índice de performance na relação Job->InHireTenant
CREATE INDEX "InHireTenant_jobs_idx" ON "Job"("tenantId");