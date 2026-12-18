-- Migration: classificação da vaga (nível/categoria/modelo) para filtros e badges
--
-- Colunas anuláveis: vagas antigas ficam NULL e a web deriva a classificação
-- do título/descrição até o backfill (npm run worker:backfill-classification)
-- materializar os valores. Nenhum dado é apagado ou reescrito.
--
-- Equivalente ao `prisma db push` para bancos existentes. NÃO aplicar em
-- bancos que já receberam `prisma db push` com o schema novo (colunas existem).
-- Aplicar ANTES do deploy da web nova: as queries de filtro leem estas colunas.

ALTER TABLE "Job" ADD COLUMN "seniority" TEXT;
ALTER TABLE "Job" ADD COLUMN "category" TEXT;
ALTER TABLE "Job" ADD COLUMN "workModel" TEXT;

CREATE INDEX "Job_seniority_idx" ON "Job"("seniority");
CREATE INDEX "Job_category_idx" ON "Job"("category");
CREATE INDEX "Job_platform_idx" ON "Job"("platform");
