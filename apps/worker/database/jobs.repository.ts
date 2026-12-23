import { NormalizedJob } from "../../../packages/domain/src/job";
import { prisma } from "./client";
import { DedupCandidate, isCrossSourceDuplicate } from "./job-dedup";

export type SaveJobResult =
  | "NEW"
  | "EXISTING"
  | "EXISTING_CROSS_SOURCE"
  | "ERROR";

/**
 * Quantas vagas recentes da outra plataforma varrer no dedup entre
 * fontes. A comparação é em memória (título normalizado), então a janela
 * limita o custo por vaga aprovada; duplicada antiga fora da janela pode
 * passar, o que é preferível a varrer a tabela inteira a cada vaga.
 */
const CROSS_SOURCE_SCAN_LIMIT = 2000;

/** Teto de reenvios de notificação por rodada (anti-enxurrada). */
export const NOTIFICATION_RETRY_LIMIT = 20;

/**
 * Idade máxima (horas) para reenviar notificação pendente. Vagas antigas
 * com status NEW de antes desta fatia (quando o status não era usado)
 * ficam fora: sem isso, a primeira rodada reenviaria o histórico inteiro.
 */
export const NOTIFICATION_RETRY_MAX_AGE_HOURS = 48;

/** Linha da tabela Job como devolvida pelo Prisma (campos usados aqui). */
interface JobRow {
  id: string;
  externalJobId: string;
  platform: string;
  title: string;
  company: string;
  location: string | null;
  jobUrl: string;
  description: string;
  matchedKeywords: string;
  seniority: string | null;
  category: string | null;
  workModel: string | null;
  postedAt: Date | null;
  tenantId: string | null;
  createdAt: Date;
}

export interface PendingNotificationJob extends NormalizedJob {
  id: string;
  createdAt: Date;
}

/**
 * Persiste a vaga normalizada.
 * - `NEW`: novidade — sinal para disparar o alerta no Telegram.
 * - `EXISTING`: já estava no banco (mesma plataforma + externalJobId).
 * - `EXISTING_CROSS_SOURCE`: mesma vaga já catalogada por outra fonte
 *   (título normalizado idêntico + empresa compatível); não salva de novo
 *   nem apaga o registro existente.
 * - `ERROR`: falha ao salvar (não confundir com duplicada no funil).
 *
 * A vaga nasce com status "NEW" = notificação pendente. Quem envia deve
 * chamar `markJobNotified` após o envio confirmado; se o envio falhar, a
 * vaga continua "NEW" e entra no reenvio da rodada seguinte.
 */
export async function saveJob(job: NormalizedJob): Promise<SaveJobResult> {
  try {
    const existing = await prisma.job.findFirst({
      where: {
        platform: job.platform,
        externalJobId: job.externalJobId,
      },
      select: { id: true },
    });

    if (existing) {
      console.log(
        `[DB] Vaga já existe no banco: ${job.platform}_${job.externalJobId}`,
      );
      return "EXISTING";
    }

    const crossSource = await findCrossSourceDuplicate(job);
    if (crossSource) {
      console.log(
        `[DB] Duplicada entre fontes: "${job.title}" (${job.company}, ${job.platform}) ` +
          `já catalogada como ${crossSource.platform}_${crossSource.externalJobId} (${crossSource.company})`,
      );
      return "EXISTING_CROSS_SOURCE";
    }

    // Trata matchedKeywords para formato String do SQLite
    const keywordsFormatted = Array.isArray(job.matchedKeywords)
      ? job.matchedKeywords.join(", ")
      : job.matchedKeywords || "";

    const baseData = {
      externalJobId: job.externalJobId,
      platform: job.platform,
      title: job.title,
      company: job.company,
      location: job.location || "Brasil",
      jobUrl: job.jobUrl,
      description:
        job.description || `${job.title} na empresa ${job.company}`,
      matchedKeywords: keywordsFormatted,
      postedAt: job.postedAt || new Date(),
      firstSeenAt: new Date(),
      tenantId: job.tenantId ?? null,
      status: "NEW",
    };
    try {
      await prisma.job.create({
        data: {
          ...baseData,
          seniority: job.seniority ?? null,
          category: job.category ?? null,
          workModel: job.workModel ?? null,
        },
      });
    } catch (error) {
      // Banco sem a migration 20261218_job_classification (colunas
      // seniority/category/workModel ausentes): salva sem classificação
      // em vez de perder a vaga. A web deriva nível/área do título.
      if (!isMissingClassificationColumn(error)) throw error;
      console.warn(
        "[DB] Colunas de classificação ausentes; salvando vaga sem elas.",
      );
      await prisma.job.create({ data: baseData as never });
    }

    console.log(
      `[DB] Vaga salva com sucesso: ${job.platform}_${job.externalJobId}`,
    );
    return "NEW";
  } catch (error) {
    console.error("[DB ERROR] Erro ao salvar vaga:", error);
    return "ERROR";
  }
}


/** Erro de coluna de classificação inexistente (migration não aplicada). */
function isMissingClassificationColumn(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /no such column|does not exist/i.test(message) &&
    /seniority|category|workModel/i.test(message);
}

/** Procura a mesma vaga já catalogada por outra plataforma. */
async function findCrossSourceDuplicate(job: NormalizedJob) {
  const others = await prisma.job.findMany({
    where: { platform: { not: job.platform } },
    orderBy: { createdAt: "desc" },
    take: CROSS_SOURCE_SCAN_LIMIT,
    select: { platform: true, externalJobId: true, title: true, company: true },
  });
  const candidates = others as Array<DedupCandidate & { externalJobId: string }>;
  return candidates.find((other) => isCrossSourceDuplicate(job, other)) ?? null;
}

/**
 * Marca a vaga como notificada (só após envio confirmado ao Telegram).
 * Aceita o `id` do banco (reenvio) ou `platform + externalJobId`
 * (vaga recém-salva, cujo id o scheduler não conhece).
 */
export async function markJobNotified(job: {
  id?: string;
  platform: string;
  externalJobId: string;
}): Promise<void> {
  try {
    await prisma.job.updateMany({
      where: job.id
        ? { id: job.id }
        : { platform: job.platform, externalJobId: job.externalJobId },
      data: { status: "NOTIFIED" },
    });
  } catch (error) {
    // Se marcar falhar, a vaga pode ser reenviada na próxima rodada
    // (at-least-once) — melhor do que perder a notificação.
    console.error("[DB ERROR] Erro ao marcar vaga como notificada:", error);
  }
}

/**
 * Vagas salvas e ainda não notificadas, para reenvio na rodada seguinte.
 * Limitadas por quantidade e idade (anti-enxurrada), mais antigas primeiro.
 */
export async function listPendingNotificationJobs(
  limit: number = NOTIFICATION_RETRY_LIMIT,
  maxAgeHours: number = NOTIFICATION_RETRY_MAX_AGE_HOURS,
): Promise<PendingNotificationJob[]> {
  try {
    const since = new Date(Date.now() - maxAgeHours * 60 * 60 * 1000);
    const rows = await prisma.job.findMany({
      where: { status: "NEW", createdAt: { gte: since } },
      orderBy: { createdAt: "asc" },
      take: limit,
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
        postedAt: true,
        tenantId: true,
        createdAt: true,
      },
    });
    return (rows as JobRow[]).map((row) => ({
      id: row.id,
      externalJobId: row.externalJobId,
      platform: row.platform as PendingNotificationJob["platform"],
      title: row.title,
      company: row.company,
      location: row.location,
      jobUrl: row.jobUrl,
      description: row.description,
      matchedKeywords: row.matchedKeywords,
      seniority: null,
      category: null,
      workModel: null,
      postedAt: row.postedAt,
      tenantId: row.tenantId,
      createdAt: row.createdAt,
    }));
  } catch (error) {
    console.error("[DB ERROR] Erro ao listar notificações pendentes:", error);
    return [];
  }
}

/**
 * Abre o registro da rodada em `ExecutionLog` (funil/observabilidade).
 * Retorna o id ou `null` se o banco estiver indisponível — log não pode
 * derrubar o pipeline.
 */
export async function startExecutionLog(): Promise<string | null> {
  try {
    const log = await prisma.executionLog.create({ data: {} });
    return log.id;
  } catch (error) {
    console.error("[DB ERROR] Erro ao abrir ExecutionLog:", error);
    return null;
  }
}

/** Fecha o registro da rodada com os totais do funil. */
export async function finishExecutionLog(
  id: string | null,
  totals: { jobsFound: number; jobsNew: number; error?: string },
): Promise<void> {
  if (!id) return;
  try {
    await prisma.executionLog.update({
      where: { id },
      data: {
        finishedAt: new Date(),
        jobsFound: totals.jobsFound,
        jobsNew: totals.jobsNew,
        error: totals.error ?? null,
      },
    });
  } catch (error) {
    console.error("[DB ERROR] Erro ao fechar ExecutionLog:", error);
  }
}
