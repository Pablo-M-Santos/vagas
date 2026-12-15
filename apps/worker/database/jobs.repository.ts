import { NormalizedJob } from "../../../packages/domain/src/job";
import { prisma } from "./client";

export type SaveJobResult = "NEW" | "EXISTING" | "ERROR";

/**
 * Persiste a vaga normalizada.
 * - `NEW`: novidade — sinal para disparar o alerta no Telegram.
 * - `EXISTING`: já estava no banco (duplicada de rodada anterior).
 * - `ERROR`: falha ao salvar (não confundir com duplicada no funil).
 */
export async function saveJob(job: NormalizedJob): Promise<SaveJobResult> {
  try {
    const existing = await prisma.job.findFirst({
      where: {
        platform: job.platform,
        externalJobId: job.externalJobId,
      },
    });

    if (existing) {
      console.log(
        `[DB] Vaga já existe no banco: ${job.platform}_${job.externalJobId}`,
      );
      return "EXISTING";
    }

    // Trata matchedKeywords para formato String do SQLite
    const keywordsFormatted = Array.isArray(job.matchedKeywords)
      ? job.matchedKeywords.join(", ")
      : job.matchedKeywords || "";

    await prisma.job.create({
      data: {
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
      },
    });

    console.log(
      `[DB] Vaga salva com sucesso: ${job.platform}_${job.externalJobId}`,
    );
    return "NEW";
  } catch (error) {
    console.error("[DB ERROR] Erro ao salvar vaga:", error);
    return "ERROR";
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
