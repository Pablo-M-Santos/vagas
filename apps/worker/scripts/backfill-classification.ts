/**
 * Backfill de classificação (seniority/category/workModel) das vagas antigas.
 *
 * Uso: npm run worker:backfill-classification [-- --dry-run]
 *
 * Só preenche colunas NULL, derivando do título/descrição com as mesmas
 * regras do analyzer. Não apaga nem reescreve nenhum outro campo e pode
 * rodar quantas vezes for preciso (idempotente). A web já deriva esses
 * valores na leitura, então o backfill é materialização, não requisito.
 */
import { prisma } from '../database/client';
import { analyzeJob, detectSeniorityFromDescription } from '../analyzer';

const dryRun = process.argv.includes('--dry-run');

async function main() {
  const pending = await prisma.job.findMany({
    where: { OR: [{ seniority: null }, { category: null }, { workModel: null }] },
    select: {
      id: true,
      externalJobId: true,
      platform: true,
      title: true,
      company: true,
      location: true,
      jobUrl: true,
      description: true,
      matchedKeywords: true,
      seniority: true,
      category: true,
      workModel: true,
    },
  });

  console.log(`[BACKFILL] ${pending.length} vagas com classificação incompleta${dryRun ? ' (dry-run)' : ''}.`);

  let updated = 0;
  let withoutSignal = 0;

  for (const job of pending) {
    // maxAgeDays gigante: backfill classifica o acervo, não reaplica o funil.
    const analysis = analyzeJob(
      {
        externalJobId: job.externalJobId,
        platform: job.platform as never,
        title: job.title,
        company: job.company,
        location: job.location,
        jobUrl: job.jobUrl,
        description: job.description,
        matchedKeywords: job.matchedKeywords,
      },
      [],
      { maxAgeDays: Number.MAX_SAFE_INTEGER },
    );

    const categoryPrefix = /^\[Categoria:\s*(FRONTEND|BACKEND|FULLSTACK|MOBILE|GERAL)\]/i.exec(
      job.description || '',
    );

    const seniority =
      job.seniority ??
      (analysis.approved
        ? analysis.seniority
        : (() => {
            const fromDescription = detectSeniorityFromDescription(job.description || '');
            return fromDescription?.kind === 'LEVEL' ? fromDescription.level : null;
          })());
    const category =
      job.category ??
      (categoryPrefix
        ? categoryPrefix[1].toUpperCase()
        : analysis.approved
          ? analysis.category
          : null);
    // O catálogo só aprova vaga remota.
    const workModel = job.workModel ?? 'REMOTO';

    if (!seniority && !category) withoutSignal++;
    if (dryRun) continue;

    await prisma.job.update({
      where: { id: job.id },
      data: { seniority, category, workModel },
    });
    updated++;
  }

  console.log(
    `[BACKFILL] ${dryRun ? 'Nada gravado.' : `${updated} vagas atualizadas.`} ` +
      `${withoutSignal} sem sinal confiável de nível/categoria (ficam NULL, sem badge).`,
  );
}

main()
  .catch((error) => {
    console.error('[BACKFILL] Falhou:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
