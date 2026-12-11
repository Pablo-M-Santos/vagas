import { InHireAdapter } from '../adapters/inhire.adapter';
import { LinkedInNativeAdapter } from '../adapters/linkedin-native.adapter';
import { analyzeJob } from '../analyzer';
import { sendJobNotification } from '../bot/telegram';
import { saveJob } from '../database/jobs.repository';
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

/**
 * Coleta as vagas do LinkedIn (busca global).
 * Falha aqui não impede o InHire de rodar — as fontes são isoladas.
 */
async function collectLinkedIn(keywords: string[], location: string): Promise<NormalizedJob[]> {
  try {
    const adapter = new LinkedInNativeAdapter();
    const jobs = await adapter.fetchJobs({ keywords, location });
    console.log(`[PIPELINE] LinkedIn: ${jobs.length} vagas coletadas para análise.`);
    return jobs;
  } catch (error) {
    console.error('[PIPELINE] LinkedIn falhou nesta rodada:', error);
    return [];
  }
}

/**
 * Coleta as vagas remotas das empresas que usam InHire (busca por tenant).
 * Uma falha de rede/API não pode derrubar o pipeline inteiro.
 */
async function collectInHire(keywords: string[], location: string): Promise<NormalizedJob[]> {
  try {
    const adapter = new InHireAdapter();
    const jobs = await adapter.fetchJobs({ keywords, location });
    console.log(`[PIPELINE] InHire: ${jobs.length} vagas remotas coletadas para análise.`);
    return jobs;
  } catch (error) {
    console.error('[PIPELINE] InHire falhou nesta rodada:', error);
    return [];
  }
}

export async function runPipeline() {
  console.log("=== INICIANDO PIPELINE DO WORKER (GRATUITO & NATIVO) ===");

  const keywordsEnv = process.env.KEYWORDS_FILTER || 'Java,Vue,React,Junior,Júnior';
  const keywords = keywordsEnv.split(',').map(k => k.trim());
  const location = process.env.LOCATION_FILTER || 'Brasil';

  const sources: Array<Promise<NormalizedJob[]>> = [];
  if (isLinkedInEnabled()) {
    sources.push(collectLinkedIn(keywords, location));
  } else {
    console.log('[PIPELINE] LinkedIn desligado (LINKEDIN_ENABLED=false).');
  }
  if (isInHireEnabled()) {
    sources.push(collectInHire(keywords, location));
  } else {
    console.log('[PIPELINE] InHire desligado (INHIRE_ENABLED=false).');
  }

  const collected = await Promise.all(sources);
  const jobs = collected.flat();
  console.log(`[PIPELINE] ${jobs.length} vagas coletadas para análise.`);

  let newJobsCount = 0;
  const notifiedInThisRun = new Set<string>();

  for (const job of jobs) {
    const jobKey = `${job.platform}_${job.externalJobId}`;
    if (notifiedInThisRun.has(jobKey)) {
      continue;
    }

    const analysis = analyzeJob(job, keywords);
    if (analysis.approved) {
      job.matchedKeywords = Array.isArray(analysis.matchedKeywords) 
        ? analysis.matchedKeywords.join(', ') 
        : analysis.matchedKeywords || '';
      job.description = `[Categoria: ${analysis.category}] ${job.description || ''}`;
      
      const isNew = await saveJob(job);
      if (isNew) {
        await sendJobNotification(job);
        notifiedInThisRun.add(jobKey);
        newJobsCount++;
      }
    }
  }

  console.log(`=== PIPELINE FINALIZADO. Novas vagas processadas e enviadas: ${newJobsCount} ===`);
}
