import { retryPendingNotifications } from "./notification-retry";
import type { PendingNotificationJob } from "../database/jobs.repository";

function pendingJob(id: string, title: string): PendingNotificationJob {
  return {
    id,
    externalJobId: id,
    platform: "INHIRE",
    title,
    company: "Alura",
    location: "BR (Remoto)",
    jobUrl: "https://example.com/vaga",
    description: title,
    matchedKeywords: "java",
    postedAt: new Date(),
    tenantId: null,
    createdAt: new Date(),
  };
}

async function main() {
  const funnel = { retryAttempted: 0, retrySent: 0, retryFailed: 0 };
  const marked: string[] = [];
  const jobs = [
    pendingJob("1", "Pessoa Desenvolvedora Java Pleno"),
    pendingJob("2", "Desenvolvedor Backend Junior"),
  ];

  await retryPendingNotifications(funnel, {
    listPending: async () => jobs,
    // Primeira envia, segunda falha de novo.
    send: async (job) => job.id === "1",
    markNotified: async (job) => {
      marked.push(job.id);
    },
    analyze: () => ({ category: "BACKEND", seniority: "PLENO" }),
  });

  const ok =
    funnel.retryAttempted === 2 &&
    funnel.retrySent === 1 &&
    funnel.retryFailed === 1 &&
    marked.length === 1 &&
    marked[0] === "1";
  if (!ok) {
    console.error("FALHOU - retry", funnel, marked);
    process.exit(1);
  }

  // Sem pendentes: nada é tentado.
  const empty = { retryAttempted: 0, retrySent: 0, retryFailed: 0 };
  await retryPendingNotifications(empty, {
    listPending: async () => [],
    send: async () => true,
    markNotified: async () => undefined,
    analyze: () => ({ category: "GERAL", seniority: "JUNIOR" }),
  });
  if (empty.retryAttempted !== 0) {
    console.error("FALHOU - retry vazio", empty);
    process.exit(1);
  }

  console.log("Todos os testes de reenvio de notificação passaram");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
