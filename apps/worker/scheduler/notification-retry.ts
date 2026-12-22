import type { PendingNotificationJob } from "../database/jobs.repository";

/** Contadores do funil tocados pelo reenvio. */
export interface RetryFunnel {
  retryAttempted: number;
  retrySent: number;
  retryFailed: number;
}

export interface NotificationRetryDeps {
  listPending: () => Promise<PendingNotificationJob[]>;
  send: (job: PendingNotificationJob) => Promise<boolean>;
  markNotified: (job: PendingNotificationJob) => Promise<void>;
  analyze: (job: PendingNotificationJob) => {
    category: PendingNotificationJob['category'];
    seniority: PendingNotificationJob['seniority'];
  };
}

/**
 * Reenvia notificações que falharam em rodadas anteriores.
 *
 * A vaga é salva antes do envio ao Telegram; se o envio falha, ela fica
 * com status "NEW" e é tentada de novo aqui, no início da rodada
 * seguinte (nunca na mesma rodada em que acabou de falhar). Quem lista
 * as pendentes limita quantidade e idade para não disparar enxurrada de
 * vagas antigas. Só marca como notificada após envio confirmado; se
 * falhar de novo, continua pendente para a próxima rodada.
 */
export async function retryPendingNotifications(
  funnel: RetryFunnel,
  deps: NotificationRetryDeps,
): Promise<void> {
  const pending = await deps.listPending();
  if (pending.length === 0) return;
  console.log(`[PIPELINE] ${pending.length} notificação(ões) pendente(s) para reenvio.`);
  for (const job of pending) {
    funnel.retryAttempted++;
    const analysis = deps.analyze(job);
    const sent = await deps.send({
      ...job,
      category: analysis.category,
      seniority: analysis.seniority,
    });
    if (sent) {
      funnel.retrySent++;
      await deps.markNotified(job);
      console.log(`[PIPELINE] Notificação reenviada: ${job.title} - ${job.company}`);
    } else {
      funnel.retryFailed++;
      console.error(
        `[PIPELINE] Reenvio falhou de novo (fica pendente): ${job.title} - ${job.company}`,
      );
    }
  }
}
