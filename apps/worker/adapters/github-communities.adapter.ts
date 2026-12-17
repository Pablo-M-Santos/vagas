/**
 * Adapter de vagas das comunidades brasileiras no GitHub (Issues).
 *
 * backend-br, frontendbr, pydevbr e soujava publicam vagas como issues,
 * com template e labels de nível/modelo. É um complemento genuinamente
 * fora do LinkedIn/InHire/Gupy, mas de volume baixo: poucas vagas
 * elegíveis frescas por mês somando os repos (validação de 17/12/2026).
 *
 * Higiene de coleta: API oficial de Issues, 1 requisição por repo/rodada
 * (rate limit sem auth é 60/h por IP; token do ambiente é usado se
 * existir, sem exigir), só issues criadas nos últimos 7 dias (janela de
 * frescor do projeto — issue aberta há anos não é vaga aberta), label
 * Stale e PRs ignorados, falha isolada por repo e parada em 403/429.
 *
 * Anti-spam: série repetida de empresa "confidencial" (caso soujava
 * "Confidencial via Sylision", 11 de 13 issues em 17/12/2026) e título
 * normalizado repetido na mesma coleta são reduzidos a no máximo 1.
 */

import { JobPlatformAdapter, NormalizedJob } from "../../../packages/domain/src/job";
import { GITHUB_COMMUNITIES, GithubCommunity } from "../data/github-communities";

const DEFAULT_TIMEOUT_MS = 15000;
const FRESH_WINDOW_DAYS = 7;

export interface GithubIssue {
  number?: number;
  title?: string;
  body?: string | null;
  html_url?: string;
  created_at?: string;
  labels?: Array<{ name?: string } | string>;
  pull_request?: unknown;
}

export interface GithubCommunitiesStats {
  requests: number;
  collected: number;
  skippedStaleOrPr: number;
  skippedOld: number;
  skippedNonRemote: number;
  skippedInvalid: number;
  spamDropped: number;
  failedRepos: string[];
  aborted: boolean;
}

type FetchLike = (
  input: string,
  init?: { headers?: Record<string, string>; signal?: AbortSignal },
) => Promise<{
  ok: boolean;
  status: number;
  json: () => Promise<unknown>;
}>;

export interface GithubCommunitiesAdapterOptions {
  fetchFn?: FetchLike;
  timeoutMs?: number;
  logger?: (message: string) => void;
  communities?: GithubCommunity[];
  now?: () => Date;
  token?: string;
}

/** Minúsculas, sem acento/emoji/pontuação — para comparar títulos/labels. */
export function normalizeText(value: string): string {
  return (value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, " ")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

export function issueLabels(issue: GithubIssue): string[] {
  return (issue.labels ?? [])
    .map((label) => (typeof label === "string" ? label : label?.name || ""))
    .map((name) => name.trim())
    .filter(Boolean);
}

/**
 * Título limpo: sai o prefixo entre colchetes ("[Remoto]", "[São Paulo -
 * Híbrido]") sem destruir o cargo. O modelo do colchete é lido à parte
 * em `detectWorkModel`.
 */
export function cleanIssueTitle(rawTitle: string): string {
  return (rawTitle || "")
    .replace(/^\s*\[[^\]]*\]\s*/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

const COMPANY_SEPARATORS = [" | ", " @ ", " na ", " no ", " - ", " – ", " — "];

/**
 * Empresa a partir do sufixo do título ("... na Coodesh", "... @ hsnlabs",
 * "... - DB1", "... | Confidencial (vaga via Sylision)"). Só aceita
 * sufixo curto e sem cara de cargo; sem sufixo confiável, devolve o
 * título limpo e empresa null (o chamador usa a comunidade, sem inventar).
 */
export function splitTitleAndCompany(rawTitle: string): {
  title: string;
  company: string | null;
} {
  const title = cleanIssueTitle(rawTitle);
  for (const separator of COMPANY_SEPARATORS) {
    const index = title.lastIndexOf(separator);
    if (index <= 0) continue;
    const suffix = title.slice(index + separator.length).trim();
    const role = title.slice(0, index).trim();
    if (!role || !suffix || suffix.split(/\s+/).length > 6) continue;
    // Sufixo com termo de cargo/tecnologia provavelmente é parte do título.
    if (/\b(desenvolvedor|developer|engenheiro|engineer|full ?stack|backend|frontend|pleno|junior|júnior|sênior|senior)\b/i.test(suffix) && !/confidencial/i.test(suffix)) {
      continue;
    }
    return { title: role, company: suffix };
  }
  return { title, company: null };
}

export type WorkModel = "REMOTO" | "HIBRIDO" | "PRESENCIAL" | null;

/** Modelo de trabalho das labels e do colchete inicial do título. */
export function detectWorkModel(issue: GithubIssue): WorkModel {
  const bracket = (issue.title || "").match(/^\s*\[([^\]]*)\]/)?.[1] || "";
  const signals = [bracket, ...issueLabels(issue)].map(normalizeText);
  const has = (term: string) => signals.some((signal) => signal.split(" ").includes(term));
  if (has("hibrido") || has("hybrid")) return "HIBRIDO";
  if (has("presencial") || has("onsite")) return "PRESENCIAL";
  if (has("remoto") || has("remote")) return "REMOTO";
  return null;
}

/** Nível das labels normalizadas (cada repo tem sua convenção). */
export function detectLabelSeniority(issue: GithubIssue): string | null {
  const labels = issueLabels(issue).map(normalizeText);
  const has = (...terms: string[]) =>
    labels.some((label) => terms.some((term) => label.split(" ").includes(term)));
  if (has("senior", "especialista", "specialist", "staff", "principal")) return "Sênior";
  if (has("pleno", "mid", "middle")) return "Pleno";
  if (has("junior", "jr")) return "Júnior";
  if (has("trainee")) return "Trainee";
  if (has("estagio", "estagiario", "intern")) return "Estágio";
  return null;
}

/**
 * Link de candidatura do corpo: primeiro link externo claro em seção de
 * candidatura ("Como se candidatar", "candidatura", "inscrição") ou, na
 * falta, primeiro link markdown/URL fora do GitHub. Sem link claro,
 * devolve null e o chamador usa a URL da issue.
 */
export function extractApplicationUrl(body?: string | null): string | null {
  const text = body || "";
  const urls = Array.from(
    text.matchAll(/https?:\/\/[^\s)\]<>"']+/gi),
    (match) => match[0].replace(/[.,;]+$/, ""),
  ).filter((url) => !/github\.com/i.test(url));
  if (urls.length === 0) return null;

  const applySection = text.search(/como se candidatar|candidatura|inscri[cç][aã]o|apply/i);
  if (applySection >= 0) {
    const inSection = urls.find((url) => text.indexOf(url) > applySection);
    if (inSection) return inSection;
  }
  return urls[0];
}

function isConfidentialCompany(company: string): boolean {
  return normalizeText(company).includes("confidencial");
}

/**
 * Converte uma issue em NormalizedJob (null se inválida, PR, Stale,
 * antiga ou não remota). Nível/modelo das labels entram no cabeçalho da
 * descrição para o analyzer decidir com o mesmo sinal que a comunidade
 * declarou.
 */
export function mapIssueToNormalizedJob(
  issue: GithubIssue,
  community: GithubCommunity,
  now: Date = new Date(),
): NormalizedJob | null {
  if (issue.pull_request) return null;
  if (issueLabels(issue).some((label) => normalizeText(label) === "stale")) return null;

  const createdAt = issue.created_at ? new Date(issue.created_at) : null;
  if (!createdAt || Number.isNaN(createdAt.getTime())) return null;
  if (now.getTime() - createdAt.getTime() > FRESH_WINDOW_DAYS * 24 * 60 * 60 * 1000) {
    return null;
  }

  const model = detectWorkModel(issue);
  if (model !== "REMOTO") return null;

  const { title, company } = splitTitleAndCompany(issue.title || "");
  if (!title || !issue.number || !issue.html_url) return null;

  const seniority = detectLabelSeniority(issue);
  const header = [
    `Comunidade: ${community.owner}/${community.repo}`,
    seniority ? `Nível da vaga: ${seniority}` : null,
    "Modelo: Remoto",
  ]
    .filter(Boolean)
    .join(" · ");
  const body = (issue.body || "").trim();

  return {
    externalJobId: `${community.owner}/${community.repo}#${issue.number}`,
    platform: "GITHUB",
    title,
    company: company || community.displayName,
    location: "BR (Remoto)",
    jobUrl: extractApplicationUrl(body) || issue.html_url,
    description: body ? `${header}\n\n${body}` : header,
    matchedKeywords: [],
    postedAt: createdAt,
    tenantId: null,
  };
}

/**
 * Anti-spam da coleta: no máximo 1 vaga de empresa confidencial e no
 * máximo 1 por título normalizado repetido. Retorna mantidas e quantas
 * caíram, para log.
 */
export function applyAntiSpam(jobs: NormalizedJob[]): {
  kept: NormalizedJob[];
  dropped: number;
} {
  const kept: NormalizedJob[] = [];
  const seenTitles = new Set<string>();
  let confidentialKept = false;
  let dropped = 0;

  for (const job of jobs) {
    const titleKey = normalizeText(job.title);
    if (seenTitles.has(titleKey)) {
      dropped++;
      continue;
    }
    if (isConfidentialCompany(job.company)) {
      if (confidentialKept) {
        dropped++;
        continue;
      }
      confidentialKept = true;
    }
    seenTitles.add(titleKey);
    kept.push(job);
  }
  return { kept, dropped };
}

export class GithubCommunitiesAdapter implements JobPlatformAdapter {
  readonly platformName = "GITHUB";

  private readonly fetchFn: FetchLike;
  private readonly timeoutMs: number;
  private readonly logger: (message: string) => void;
  private readonly communities: GithubCommunity[];
  private readonly now: () => Date;
  private readonly token?: string;
  private lastStats: GithubCommunitiesStats | null = null;

  constructor(options: GithubCommunitiesAdapterOptions = {}) {
    this.fetchFn = options.fetchFn ?? (fetch as unknown as FetchLike);
    this.timeoutMs =
      options.timeoutMs ??
      (Number(process.env.GITHUB_COMMUNITIES_TIMEOUT_MS) || DEFAULT_TIMEOUT_MS);
    this.logger = options.logger ?? ((message) => console.log(message));
    this.communities = options.communities ?? GITHUB_COMMUNITIES;
    this.now = options.now ?? (() => new Date());
    // Token opcional do ambiente (ex.: Actions); sem ele, 1 chamada por
    // repo/rodada cabe no limite público de 60/h.
    this.token = options.token ?? process.env.GITHUB_TOKEN;
  }

  get lastRun(): GithubCommunitiesStats | null {
    return this.lastStats;
  }

  async fetchJobs(_query: {
    keywords: string[];
    location?: string;
  }): Promise<NormalizedJob[]> {
    const stats: GithubCommunitiesStats = {
      requests: 0,
      collected: 0,
      skippedStaleOrPr: 0,
      skippedOld: 0,
      skippedNonRemote: 0,
      skippedInvalid: 0,
      spamDropped: 0,
      failedRepos: [],
      aborted: false,
    };
    const now = this.now();
    // `since` filtra por updated_at na API; o corte de criação é refeito
    // no mapeamento. Pedir desde 7 dias atrás reduz o payload.
    const since = new Date(
      now.getTime() - FRESH_WINDOW_DAYS * 24 * 60 * 60 * 1000,
    ).toISOString();
    const collected: NormalizedJob[] = [];

    for (const community of this.communities) {
      if (stats.aborted) break;
      const url =
        `https://api.github.com/repos/${community.owner}/${community.repo}/issues` +
        `?state=open&since=${encodeURIComponent(since)}&per_page=30&sort=created&direction=desc`;

      let issues: GithubIssue[];
      try {
        stats.requests++;
        const headers: Record<string, string> = {
          "User-Agent": "DevScout/1.0 (+https://scout-vacancyt.vercel.app)",
          Accept: "application/vnd.github+json",
        };
        if (this.token) headers.Authorization = `Bearer ${this.token}`;
        const response = await this.fetchFn(url, {
          headers,
          signal: AbortSignal.timeout(this.timeoutMs),
        });

        if (response.status === 403 || response.status === 429) {
          stats.aborted = true;
          this.logger(
            `[GITHUB] API respondeu ${response.status} em ${community.owner}/${community.repo}; abortando a fonte nesta rodada sem retry.`,
          );
          break;
        }
        if (!response.ok) {
          stats.failedRepos.push(`${community.owner}/${community.repo}`);
          this.logger(
            `[GITHUB] ${community.owner}/${community.repo}: HTTP ${response.status}, pulando o repo.`,
          );
          continue;
        }
        const payload = await response.json();
        issues = Array.isArray(payload) ? (payload as GithubIssue[]) : [];
      } catch (error) {
        stats.failedRepos.push(`${community.owner}/${community.repo}`);
        this.logger(
          `[GITHUB] ${community.owner}/${community.repo} falhou: ${(error as Error).message}`,
        );
        continue;
      }

      for (const issue of issues) {
        if (issue.pull_request || issueLabels(issue).some((l) => normalizeText(l) === "stale")) {
          stats.skippedStaleOrPr++;
          continue;
        }
        const createdAt = issue.created_at ? new Date(issue.created_at) : null;
        if (!createdAt || Number.isNaN(createdAt.getTime())) {
          stats.skippedInvalid++;
          continue;
        }
        if (now.getTime() - createdAt.getTime() > FRESH_WINDOW_DAYS * 24 * 60 * 60 * 1000) {
          stats.skippedOld++;
          continue;
        }
        if (detectWorkModel(issue) !== "REMOTO") {
          stats.skippedNonRemote++;
          continue;
        }
        const job = mapIssueToNormalizedJob(issue, community, now);
        if (!job) {
          stats.skippedInvalid++;
          continue;
        }
        collected.push(job);
      }
    }

    const { kept, dropped } = applyAntiSpam(collected);
    stats.spamDropped = dropped;
    stats.collected = kept.length;
    this.lastStats = stats;
    this.logger(
      `[GITHUB] ${stats.collected} vaga(s) remota(s) fresca(s) coletada(s) em ${stats.requests} requisição(ões)` +
        ` · ${stats.skippedOld} antiga(s) · ${stats.skippedNonRemote} não remota(s)` +
        ` · ${stats.skippedStaleOrPr} stale/PR · ${stats.spamDropped} spam/repetida(s)` +
        (stats.failedRepos.length ? ` · repos com falha: ${stats.failedRepos.join(", ")}` : "") +
        (stats.aborted ? " · coleta abortada por rate limit" : ""),
    );
    return kept;
  }
}
