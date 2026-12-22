import { AtsAdapter } from '../adapters/ats.adapter';
import { GithubCommunitiesAdapter } from '../adapters/github-communities.adapter';
import { GupyAdapter } from '../adapters/gupy.adapter';
import { InHireAdapter } from '../adapters/inhire.adapter';
import { LinkedInNativeAdapter } from '../adapters/linkedin-native.adapter';
import { analyzeJob, DEFAULT_MAX_JOB_AGE_DAYS, SeniorityLevel } from '../analyzer';
import { retryPendingNotifications } from './notification-retry';
import { sendJobNotification } from '../bot/telegram';
import {
  finishExecutionLog,
  listPendingNotificationJobs,
  markJobNotified,
  saveJob,
  startExecutionLog,
} from '../database/jobs.repository';
import { NormalizedJob } from '../../../packages/domain/src/job';
import dotenv from 'dotenv';

dotenv.config();

/** InHire pode ser desligado sem mexer no código (ex.: rodada só de LinkedIn). */
function isInHireEnabled(): boolean {
  return process.env.INHIRE_ENABLED !== 'false';
}

/** LinkedIn pode ser desligado para rodar só o InHire (ex.: validação em produção). */
function isLinkedInEnabled(): boolean {
  return process.env.LINKEDIN_ENABLED !== 'false';
}

/** Janela de frescor em dias (MAX_JOB_AGE_DAYS); inválido/negativo volta ao padrão de 7. */
function maxJobAgeDays(): number {
  const parsed = Number.parseInt(process.env.MAX_JOB_AGE_DAYS ?? '', 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : DEFAULT_MAX_JOB_AGE_DAYS;
}

/** ATS globais (Greenhouse/Ashby): ligados salvo ATS_ENABLED=false. */
function isAtsEnabled(): boolean {
  return process.env.ATS_ENABLED !== 'false';
}

/** Gupy segue o mesmo padrão das outras fontes: ligada salvo GUPY_ENABLED=false. */
function isGupyEnabled(): boolean {
  return process.env.GUPY_ENABLED !== 'false';
}

/** Comunidades GitHub seguem o padrão: ligadas salvo GITHUB_COMMUNITIES_ENABLED=false. */
function isGithubCommunitiesEnabled(): boolean {
  return process.env.GITHUB_COMMUNITIES_ENABLED !== 'false';
}

interface CollectionResult {
  jobs: NormalizedJob[];
  failed: boolean;
}

/**
 * Coleta as vagas do LinkedIn (busca global).
 * Falha aqui não impede o InHire de rodar — as fontes são isoladas.
 */
async function collectLinkedIn(keywords: string[], location: string): Promise<CollectionResult> {
  try {
    const adapter = new LinkedInNativeAdapter();
    const jobs = await adapter.fetchJobs({ keywords, location });
    console.log(`[PIPELINE] LinkedIn: ${jobs.length} vagas coletadas para análise.`);
    return { jobs, failed: false };
  } catch (error) {
    console.error('[PIPELINE] LinkedIn falhou nesta rodada:', error);
    return { jobs: [], failed: true };
  }
}

/**
 * Coleta as vagas remotas das empresas que usam InHire (busca por tenant).
 * Uma falha de rede/API não pode derrubar o pipeline inteiro.
 */
async function collectInHire(keywords: string[], location: string): Promise<CollectionResult> {
  try {
    const adapter = new InHireAdapter();
    const jobs = await adapter.fetchJobs({ keywords, location });
    console.log(`[PIPELINE] InHire: ${jobs.length} vagas remotas coletadas para análise.`);
    return { jobs, failed: false };
  } catch (error) {
    console.error('[PIPELINE] InHire falhou nesta rodada:', error);
    return { jobs: [], failed: true };
  }
}

/**
 * Coleta as vagas remotas do portal global da Gupy (termos amplos; o
 * analyzer filtra nível/área). Falha isolada, como as outras fontes.
 */
async function collectGupy(keywords: string[], location: string): Promise<CollectionResult> {
  try {
    const adapter = new GupyAdapter();
    const jobs = await adapter.fetchJobs({ keywords, location });
    console.log(`[PIPELINE] Gupy: ${jobs.length} vagas remotas coletadas para análise.`);
    return { jobs, failed: adapter.lastRun?.aborted ?? false };
  } catch (error) {
    console.error('[PIPELINE] Gupy falhou nesta rodada:', error);
    return { jobs: [], failed: true };
  }
}

/**
 * Coleta vagas remotas BR dos boards públicos de ATS globais
 * (Greenhouse/Ashby; empresas em data/ats-companies.ts). Volume
 * elegível baixo, falha isolada por empresa/provider.
 */
async function collectAts(
  provider: 'GREENHOUSE' | 'ASHBY',
  keywords: string[],
  location: string,
): Promise<CollectionResult> {
  try {
    const adapter = new AtsAdapter(provider);
    const jobs = await adapter.fetchJobs({ keywords, location });
    console.log(`[PIPELINE] ${provider}: ${jobs.length} vagas remotas BR coletadas para análise.`);
    return { jobs, failed: adapter.lastRun?.aborted ?? false };
  } catch (error) {
    console.error(`[PIPELINE] ${provider} falhou nesta rodada:`, error);
    return { jobs: [], failed: true };
  }
}

/** Coleta issues frescas das comunidades BR no GitHub. Falha isolada. */
async function collectGithubCommunities(keywords: string[], location: string): Promise<CollectionResult> {
  try {
    const adapter = new GithubCommunitiesAdapter();
    const jobs = await adapter.fetchJobs({ keywords, location });
    console.log(`[PIPELINE] Comunidades GitHub: ${jobs.length} vagas remotas frescas coletadas para análise.`);
    return { jobs, failed: (adapter.lastRun?.failedRepos.length ?? 0) > 0 || (adapter.lastRun?.aborted ?? false) };
  } catch (error) {
    console.error('[PIPELINE] Comunidades GitHub falharam nesta rodada:', error);
    return { jobs: [], failed: true };
  }
}

/**
 * Funil da rodada: sem estes números não dá para saber onde as vagas são
 * perdidas (coleta, filtro, duplicada ou notificação).
 */
export interface PipelineFunnel {
  collectedBySource: Record<string, number>;
  approved: number;
  rejectedByReason: Record<string, number>;
  duplicatesInRun: number;
  existing: number;
  existingCrossSource: number;
  retryAttempted: number;
  retrySent: number;
  retryFailed: number;
  saveErrors: number;
  newJobs: number;
  notified: number;
  notifyFailed: number;
}

function logFunnel(funnel: PipelineFunnel): void {
  const totalCollected = Object.values(funnel.collectedBySource).reduce((a, b) => a + b, 0);
  const rejected = Object.entries(funnel.rejectedByReason)
    .sort((a, b) => b[1] - a[1])
    .map(([reason, count]) => `${reason}=${count}`)
    .join(' · ') || 'nenhuma';

  console.log('[FUNIL] ===== Resumo da rodada =====');
  console.log(
    `[FUNIL] Coletadas: ${totalCollected} (${Object.entries(funnel.collectedBySource)
      .map(([source, count]) => `${source}=${count}`)
      .join(' · ')})`,
  );
  console.log(`[FUNIL] Aprovadas no filtro: ${funnel.approved}`);
  console.log(`[FUNIL] Rejeitadas por motivo: ${rejected}`);
  console.log(
    `[FUNIL] Duplicadas na rodada: ${funnel.duplicatesInRun} · já existiam: ${funnel.existing} · duplicadas entre fontes: ${funnel.existingCrossSource} · erros ao salvar: ${funnel.saveErrors}`,
  );
  console.log(
    `[FUNIL] Reenvios de notificação: tentados=${funnel.retryAttempted} · enviados=${funnel.retrySent} · falhos=${funnel.retryFailed}`,
  );
  console.log(
    `[FUNIL] Novas: ${funnel.newJobs} · notificadas: ${funnel.notified} · falha de notificação: ${funnel.notifyFailed}`,
  );
}

export async function runPipeline() {
  console.log("=== INICIANDO PIPELINE DO WORKER (GRATUITO & NATIVO) ===");

  const executionLogId = await startExecutionLog();
  const funnel: PipelineFunnel = {
    collectedBySource: {},
    approved: 0,
    rejectedByReason: {},
    duplicatesInRun: 0,
    existing: 0,
    existingCrossSource: 0,
    retryAttempted: 0,
    retrySent: 0,
    retryFailed: 0,
    saveErrors: 0,
    newJobs: 0,
    notified: 0,
    notifyFailed: 0,
  };
  const failedSources: string[] = [];

  try {
    await retryPendingNotifications(funnel, {
      listPending: listPendingNotificationJobs,
      send: (job) =>
        sendJobNotification({ ...job, seniority: job.seniority as SeniorityLevel }),
      markNotified: markJobNotified,
      analyze: (job) => analyzeJob(job, [], { maxAgeDays: maxJobAgeDays() }),
    });

    const keywordsEnv = process.env.KEYWORDS_FILTER || 'Java,Vue,React,Junior,Júnior';
    const keywords = keywordsEnv.split(',').map(k => k.trim());
    const location = process.env.LOCATION_FILTER || 'Brasil';

    const sources: Array<{ name: string; promise: Promise<CollectionResult> }> = [];
    if (isLinkedInEnabled()) {
      sources.push({ name: 'LINKEDIN', promise: collectLinkedIn(keywords, location) });
    } else {
      console.log('[PIPELINE] LinkedIn desligado (LINKEDIN_ENABLED=false).');
    }
    if (isInHireEnabled()) {
      sources.push({ name: 'INHIRE', promise: collectInHire(keywords, location) });
    } else {
      console.log('[PIPELINE] InHire desligado (INHIRE_ENABLED=false).');
    }
    if (isGupyEnabled()) {
      sources.push({ name: 'GUPY', promise: collectGupy(keywords, location) });
    } else {
      console.log('[PIPELINE] Gupy desligada (GUPY_ENABLED=false).');
    }
    if (isAtsEnabled()) {
      sources.push({ name: 'GREENHOUSE', promise: collectAts('GREENHOUSE', keywords, location) });
      sources.push({ name: 'ASHBY', promise: collectAts('ASHBY', keywords, location) });
    } else {
      console.log('[PIPELINE] ATS globais desligados (ATS_ENABLED=false).');
    }
    if (isGithubCommunitiesEnabled()) {
      sources.push({ name: 'GITHUB', promise: collectGithubCommunities(keywords, location) });
    } else {
      console.log('[PIPELINE] Comunidades GitHub desligadas (GITHUB_COMMUNITIES_ENABLED=false).');
    }

    const collected = await Promise.all(sources.map(s => s.promise));
    const jobs: NormalizedJob[] = [];
    collected.forEach((result, index) => {
      funnel.collectedBySource[sources[index].name] = result.jobs.length;
      if (result.failed) failedSources.push(sources[index].name);
      jobs.push(...result.jobs);
    });
    console.log(`[PIPELINE] ${jobs.length} vagas coletadas para análise.`);

    const seenInThisRun = new Set<string>();

    for (const job of jobs) {
      const jobKey = `${job.platform}_${job.externalJobId}`;
      if (seenInThisRun.has(jobKey)) {
        funnel.duplicatesInRun++;
        continue;
      }
      seenInThisRun.add(jobKey);

      const analysis = analyzeJob(job, keywords, { maxAgeDays: maxJobAgeDays() });
      if (!analysis.approved) {
        funnel.rejectedByReason[analysis.reason] =
          (funnel.rejectedByReason[analysis.reason] || 0) + 1;
        continue;
      }
      funnel.approved++;

      job.matchedKeywords = Array.isArray(analysis.matchedKeywords)
        ? analysis.matchedKeywords.join(', ')
        : analysis.matchedKeywords || '';
      job.description = `[Categoria: ${analysis.category}] ${job.description || ''}`;
      // Persiste a classificação para filtros/badges do catálogo web.
      // O prefixo na descrição fica por compatibilidade com vagas antigas.
      job.seniority = analysis.seniority;
      job.category = analysis.category;
      job.workModel = analysis.isRemote ? 'REMOTO' : null;

      const saveResult = await saveJob(job);
      if (saveResult === 'EXISTING') {
        funnel.existing++;
        continue;
      }
      if (saveResult === 'EXISTING_CROSS_SOURCE') {
        funnel.existingCrossSource++;
        continue;
      }
      if (saveResult === 'ERROR') {
        funnel.saveErrors++;
        continue;
      }

      funnel.newJobs++;
      const sent = await sendJobNotification({
        ...job,
        category: analysis.category,
        seniority: analysis.seniority,
      });
      if (sent) {
        funnel.notified++;
        await markJobNotified(job);
      } else {
        funnel.notifyFailed++;
        console.error(
          `[PIPELINE] Vaga nova salva mas NÃO notificada: ${job.title} - ${job.company}`,
        );
      }
    }

    logFunnel(funnel);
    console.log(`=== PIPELINE FINALIZADO. Novas vagas processadas e enviadas: ${funnel.notified} ===`);

    await finishExecutionLog(executionLogId, {
      jobsFound: jobs.length,
      jobsNew: funnel.newJobs,
      error: failedSources.length > 0 ? `Fonte(s) com falha: ${failedSources.join(', ')}` : undefined,
    });
  } catch (error) {
    logFunnel(funnel);
    await finishExecutionLog(executionLogId, {
      jobsFound: Object.values(funnel.collectedBySource).reduce((a, b) => a + b, 0),
      jobsNew: funnel.newJobs,
      error: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
}
