import {
  GithubCommunitiesAdapter,
  applyAntiSpam,
  cleanIssueTitle,
  detectLabelSeniority,
  detectWorkModel,
  extractApplicationUrl,
  mapIssueToNormalizedJob,
  splitTitleAndCompany,
} from "./github-communities.adapter";
import { GITHUB_COMMUNITIES } from "../data/github-communities";

let failures = 0;
function check(name: string, actual: unknown, expected: unknown) {
  if (actual === expected) {
    console.log(`ok - ${name}`);
  } else {
    failures++;
    console.error(
      `FALHOU - ${name}: esperado ${String(expected)}, veio ${String(actual)}`,
    );
  }
}

const now = new Date("2026-12-17T16:00:00Z");
const backend = GITHUB_COMMUNITIES[0];
const soujava = GITHUB_COMMUNITIES[3];

// Exemplos realistas (formato observado em 17/12/2026).
const coodesh = {
  number: 8581,
  title: "[Remoto] Desenvolvedor(a) Full Stack – IA (Python / LangGraph) na Coodesh",
  body: "## Descrição\nVaga parceira.\n\n### Como se candidatar\nhttps://coodesh.com/jobs/full-stack-ia-123?utm_source=github",
  html_url: "https://github.com/frontendbr/vagas/issues/8581",
  created_at: "2026-12-14T12:00:00Z",
  labels: [{ name: "CLT" }, { name: "Remoto" }],
};
const mapped = mapIssueToNormalizedJob(coodesh, GITHUB_COMMUNITIES[1], now);
check("mapeia issue válida", mapped !== null, true);
check("plataforma GITHUB", mapped?.platform, "GITHUB");
check("externalJobId owner/repo#n", mapped?.externalJobId, "frontendbr/vagas#8581");
check("empresa do sufixo 'na'", mapped?.company, "Coodesh");
check(
  "título sem colchete nem empresa",
  mapped?.title,
  "Desenvolvedor(a) Full Stack – IA (Python / LangGraph)",
);
check(
  "URL de candidatura do corpo vence a issue",
  mapped?.jobUrl,
  "https://coodesh.com/jobs/full-stack-ia-123?utm_source=github",
);
check("postedAt = created_at", mapped?.postedAt?.toISOString(), "2026-12-14T12:00:00.000Z");

check("cleanIssueTitle tira colchete", cleanIssueTitle("[São Paulo - Híbrido] Dev Backend - Acme"), "Dev Backend - Acme");
check("empresa com @", splitTitleAndCompany("[Remoto] Estágio em Engenharia de IA / Python @ hsnlabs").company, "hsnlabs");
check("empresa com hífen", splitTitleAndCompany("[Remoto] Desenvolvedor Java Pleno - DB1").company, "DB1");
check(
  "sem sufixo confiável não inventa empresa",
  splitTitleAndCompany("[Remoto] Desenvolvedor Full Stack Pleno").company,
  null,
);

check("modelo híbrido da label", detectWorkModel({ title: "[Remoto] Dev", labels: [{ name: "Remoto" }, { name: "Híbrido" }] }), "HIBRIDO");
check("modelo remoto do colchete", detectWorkModel({ title: "[Remote] Backend Developer", labels: [] }), "REMOTO");
check("nível pleno da label", detectLabelSeniority({ labels: [{ name: "Pleno" }, { name: "Remoto" }] }), "Pleno");
check("nível júnior com acento", detectLabelSeniority({ labels: [{ name: "Júnior" }] }), "Júnior");
check("sênior vence pleno", detectLabelSeniority({ labels: [{ name: "Pleno" }, { name: "Sênior" }] }), "Sênior");

check(
  "link fora de seção de candidatura ainda serve",
  extractApplicationUrl("Site: https://empresa.example/vagas/1"),
  "https://empresa.example/vagas/1",
);
check("link só do GitHub não serve", extractApplicationUrl("Veja https://github.com/x/y"), null);

// Filtros: PR, Stale, antiga e não remota não entram.
check("PR é ignorado", mapIssueToNormalizedJob({ ...coodesh, pull_request: {} }, backend, now), null);
check(
  "label Stale é ignorada",
  mapIssueToNormalizedJob({ ...coodesh, labels: [{ name: "Remoto" }, { name: "Stale" }] }, backend, now),
  null,
);
check(
  "issue antiga (>7 dias) é ignorada",
  mapIssueToNormalizedJob({ ...coodesh, created_at: "2026-12-01T12:00:00Z" }, backend, now),
  null,
);
check(
  "híbrida é ignorada",
  mapIssueToNormalizedJob({ ...coodesh, labels: [{ name: "Remoto" }, { name: "Híbrido" }] }, backend, now),
  null,
);

// Anti-spam: série confidencial do soujava reduz a 1.
const spamSeries = [2001, 2000, 1999].map((number, index) =>
  mapIssueToNormalizedJob(
    {
      number,
      title: `[Remoto] Desenvolvedor Java Pleno - Spring Boot - setor ${index} | Confidencial (vaga via Sylision)`,
      body: "## Local\n100% remoto, no Brasil",
      html_url: `https://github.com/soujava/vagas-java/issues/${number}`,
      created_at: "2026-12-16T12:00:00Z",
      labels: [{ name: "Pleno" }, { name: "Remoto" }],
    },
    soujava,
    now,
  )!,
);
const deduped = applyAntiSpam(spamSeries);
check("série confidencial mantém 1", deduped.kept.length, 1);
check("série confidencial derruba 2", deduped.dropped, 2);
check(
  "título repetido mantém 1",
  applyAntiSpam([spamSeries[0], { ...spamSeries[0], externalJobId: "x#2", company: "Outra" }]).kept.length,
  1,
);

// Adapter com fetch falso: 1 chamada por repo, falha isolada, 429 aborta.
async function runAdapterChecks() {
  const calls: string[] = [];
  const adapter = new GithubCommunitiesAdapter({
    now: () => now,
    logger: () => {},
    fetchFn: async (url: string) => {
      calls.push(url);
      if (url.includes("frontendbr")) {
        return { ok: false, status: 500, json: async () => ({}) };
      }
      return { ok: true, status: 200, json: async () => [coodesh] };
    },
  });
  const jobs = await adapter.fetchJobs({ keywords: [] });
  check("uma chamada por repo", calls.length, GITHUB_COMMUNITIES.length);
  check("falha de um repo não derruba os outros", jobs.length >= 1, true);
  check("repo com falha registrado", adapter.lastRun?.failedRepos.length, 1);

  const limited = new GithubCommunitiesAdapter({
    now: () => now,
    logger: () => {},
    fetchFn: async () => ({ ok: false, status: 429, json: async () => ({}) }),
  });
  const none = await limited.fetchJobs({ keywords: [] });
  check("429 aborta sem retry", none.length, 0);
  check("429 marca aborted", limited.lastRun?.aborted, true);
  check("429 para na primeira chamada", limited.lastRun?.requests, 1);
}

runAdapterChecks().then(() => {
  if (failures > 0) {
    console.error(`${failures} teste(s) falharam`);
    process.exit(1);
  }
  console.log("Todos os testes das comunidades GitHub passaram");
});
