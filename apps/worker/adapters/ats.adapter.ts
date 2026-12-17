/**
 * Adapter genérico de ATS globais (Greenhouse + Ashby).
 *
 * Scale-ups BR publicam vagas em boards públicos desses ATS, com JSON sem
 * auth: Greenhouse em `boards-api.greenhouse.io/v1/boards/{token}/jobs` e
 * Ashby em `api.ashbyhq.com/posting-api/job-board/{nome}`. A lista de
 * empresas confirmadas fica em `data/ats-companies.ts` (validação de
 * 17/12/2026: 6 boards Greenhouse + Nubank no Ashby, ~580 vagas abertas).
 *
 * Expectativa honesta: volume elegível baixo. Quase tudo é sênior e/ou
 * híbrido/cidade; remoto júnior/pleno fresco é raro (na foto de
 * 17/12/2026, nenhuma candidata aprovável na janela de 7 dias). É fonte
 * complementar de qualidade — dado limpo e data de publicação real —, não
 * de volume. A janela de frescor do analyzer barra o acervo velho.
 *
 * Recorte remoto/Brasil feito aqui, antes do analyzer:
 * - Greenhouse não tem campo de modelo: o local é texto ("Brazil
 *   (Remote)", "São Paulo, Brazil", "US (Remote)"). Só passa local
 *   remoto com recorte Brasil/LATAM ou "Remote" genérico; cidade sem
 *   remoto e remoto de outro país ficam fora (o analyzer não rejeita
 *   cidade, então sem este pré-filtro vaga híbrida de SP entraria).
 * - Ashby tem `workplaceType`, mas `isRemote` é true também para Hybrid
 *   (81 das 91 vagas do Nubank): vale só `workplaceType === "Remote"`,
 *   com o mesmo recorte de local.
 *
 * Descrição: Ashby traz `descriptionPlain` no payload. No Greenhouse,
 * `?content=true` traria a descrição de centenas de vagas por board;
 * em vez disso coletamos a lista leve e buscamos o detalhe
 * (`/boards/{token}/jobs/{id}`) só das candidatas que passam no
 * pré-filtro (remoto BR + título dev + não sênior), com teto por rodada.
 * É a descrição que alimenta o fallback de nível do analyzer.
 *
 * Higiene: 1 requisição por empresa/rodada (+ detalhes limitados),
 * User-Agent identificável, timeout, falha isolada por empresa
 * (404/erro pula a empresa) e aborto do provider em 403/429 sem retry
 * agressivo — as outras fontes seguem normalmente.
 */

import type {
  JobPlatformAdapter,
  NormalizedJob,
} from "../../../packages/domain/src/job";
import { ATS_COMPANIES } from "../data/ats-companies";
import type { AtsCompany, AtsProvider } from "../data/ats-companies";

const DEFAULT_TIMEOUT_MS = 15000;
/** Teto de detalhes Greenhouse buscados por rodada (descrição). */
const MAX_GREENHOUSE_DETAIL_FETCHES = 30;

export interface GreenhouseJob {
  id?: number | string;
  title?: string;
  absolute_url?: string;
  first_published?: string;
  updated_at?: string;
  company_name?: string;
  location?: { name?: string } | null;
  content?: string;
}

export interface AshbyJob {
  id?: string;
  title?: string;
  location?: string;
  workplaceType?: string;
  isRemote?: boolean;
  employmentType?: string;
  publishedAt?: string;
  jobUrl?: string;
  applyUrl?: string;
  descriptionPlain?: string;
  descriptionHtml?: string;
}

export interface AtsStats {
  requests: number;
  companiesOk: number;
  companiesFailed: number;
  collected: number;
  skippedNonRemoteOrForeign: number;
  duplicatesInSource: number;
  detailFetches: number;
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

export interface AtsAdapterOptions {
  companies?: AtsCompany[];
  fetchFn?: FetchLike;
  timeoutMs?: number;
  logger?: (message: string) => void;
}

/** Data válida ou null. */
export function parseAtsDate(value?: string | null): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Remove HTML/entidades da descrição (o analyzer trabalha com texto). */
export function stripHtml(html?: string | null): string {
  return (html || "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h[1-6])>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#0?39;|&apos;/gi, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n")
    .trim();
}

const REMOTE_PATTERN = /\b(remote|remoto|home office)\b/i;
const BRAZIL_SCOPE_PATTERN =
  /\b(brazil|brasil|latam|latin america|south america|américa latina|america latina)\b/i;

/**
 * Local remoto com recorte Brasil/LATAM (ou "Remote" genérico, sem país).
 * "Brazil (Remote)" e "Remote" passam; "São Paulo, Brazil" (sem remoto),
 * "US (Remote)" e "Spain (Remote)" não.
 */
export function isRemoteBrazilScope(location?: string | null): boolean {
  const raw = (location || "").trim();
  if (!raw || !REMOTE_PATTERN.test(raw)) return false;
  if (BRAZIL_SCOPE_PATTERN.test(raw)) return true;
  // Genérico: só o termo remoto (e pontuação), sem país/cidade junto.
  const rest = raw
    .replace(/\b(remote|remoto|home office)\b/gi, " ")
    .replace(/[^a-zà-ÿ]+/gi, " ")
    .trim();
  return rest.length === 0;
}

const DEV_TITLE_PATTERN =
  /(desenvolvedor|desenvolvedora|desenvolvimento|developer|\bdev\b|software|programador|frontend|front-end|backend|back-end|fullstack|full-stack|full stack|mobile)/i;
const SENIOR_TITLE_PATTERN =
  /(sênior|senior|\bsr\b|lead|staff|principal|specialist|especialista|manager|gerente|architect|arquiteto|arquiteta|coordenador|coordenadora)/i;

/** Título dev e não sênior: candidata a buscar descrição no Greenhouse. */
export function isDevCandidateTitle(title?: string | null): boolean {
  const raw = title || "";
  return DEV_TITLE_PATTERN.test(raw) && !SENIOR_TITLE_PATTERN.test(raw);
}

/** Converte vaga Greenhouse no NormalizedJob (null fora do recorte). */
export function mapGreenhouseJob(
  job: GreenhouseJob,
  company: AtsCompany,
): NormalizedJob | null {
  const id = job.id === undefined || job.id === null ? "" : String(job.id);
  const title = (job.title || "").trim();
  const jobUrl = (job.absolute_url || "").trim();
  const location = (job.location?.name || "").trim();
  if (!id || !title || !jobUrl) return null;
  if (!isRemoteBrazilScope(location)) return null;

  return {
    externalJobId: `${company.token}:${id}`,
    platform: "GREENHOUSE",
    title,
    company: company.displayName,
    location,
    jobUrl,
    description: stripHtml(job.content) || title,
    matchedKeywords: [],
    postedAt: parseAtsDate(job.first_published),
    tenantId: null,
  };
}

/** Converte vaga Ashby no NormalizedJob (null fora do recorte). */
export function mapAshbyJob(
  job: AshbyJob,
  company: AtsCompany,
): NormalizedJob | null {
  const id = (job.id || "").trim();
  const title = (job.title || "").trim();
  const jobUrl = (job.jobUrl || job.applyUrl || "").trim();
  const location = (job.location || "").trim();
  if (!id || !title || !jobUrl) return null;
  // isRemote é true também para Hybrid no Ashby; vale o workplaceType.
  if (job.workplaceType !== "Remote") return null;
  if (!isRemoteBrazilScope(location)) return null;

  return {
    externalJobId: `${company.token}:${id}`,
    platform: "ASHBY",
    title,
    company: company.displayName,
    location,
    jobUrl,
    description:
      (job.descriptionPlain || "").trim() ||
      stripHtml(job.descriptionHtml) ||
      title,
    matchedKeywords: [],
    postedAt: parseAtsDate(job.publishedAt),
    tenantId: null,
  };
}

export class AtsAdapter implements JobPlatformAdapter {
  readonly platformName: AtsProvider;

  private readonly companies: AtsCompany[];
  private readonly fetchFn: FetchLike;
  private readonly timeoutMs: number;
  private readonly logger: (message: string) => void;
  private lastStats: AtsStats | null = null;

  private readonly provider: AtsProvider;

  constructor(provider: AtsProvider, options: AtsAdapterOptions = {}) {
    this.provider = provider;
    this.platformName = provider;
    this.companies = (options.companies ?? ATS_COMPANIES).filter(
      (company) => company.provider === provider,
    );
    this.fetchFn = options.fetchFn ?? (fetch as unknown as FetchLike);
    this.timeoutMs =
      options.timeoutMs ??
      (Number(process.env.ATS_TIMEOUT_MS) || DEFAULT_TIMEOUT_MS);
    this.logger = options.logger ?? ((message) => console.log(message));
  }

  /** Estatísticas da última coleta (log/funil). */
  get lastRun(): AtsStats | null {
    return this.lastStats;
  }

  private async fetchJson(
    url: string,
    stats: AtsStats,
  ): Promise<{ status: number; payload: unknown }> {
    stats.requests++;
    const response = await this.fetchFn(url, {
      headers: {
        "User-Agent": "DevScout/1.0 (+https://scout-vacancyt.vercel.app)",
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!response.ok) return { status: response.status, payload: null };
    return { status: response.status, payload: await response.json() };
  }

  async fetchJobs(_query: {
    keywords: string[];
    location?: string;
  }): Promise<NormalizedJob[]> {
    const stats: AtsStats = {
      requests: 0,
      companiesOk: 0,
      companiesFailed: 0,
      collected: 0,
      skippedNonRemoteOrForeign: 0,
      duplicatesInSource: 0,
      detailFetches: 0,
      aborted: false,
    };
    const jobs: NormalizedJob[] = [];
    const seen = new Set<string>();

    for (const company of this.companies) {
      if (stats.aborted) break;

      const url =
        this.provider === "GREENHOUSE"
          ? `https://boards-api.greenhouse.io/v1/boards/${company.token}/jobs`
          : `https://api.ashbyhq.com/posting-api/job-board/${company.token}`;

      let payload: { jobs?: unknown[] } | null = null;
      try {
        const result = await this.fetchJson(url, stats);
        if (result.status === 403 || result.status === 429) {
          stats.aborted = true;
          stats.companiesFailed++;
          this.logger(
            `[${this.provider}] ${company.displayName} respondeu ${result.status}; abortando o provider nesta rodada sem retry.`,
          );
          break;
        }
        if (result.status !== 200) {
          stats.companiesFailed++;
          this.logger(
            `[${this.provider}] ${company.displayName}: HTTP ${result.status}, pulando a empresa.`,
          );
          continue;
        }
        payload = result.payload as { jobs?: unknown[] };
      } catch (error) {
        stats.companiesFailed++;
        this.logger(
          `[${this.provider}] ${company.displayName} falhou: ${(error as Error).message}`,
        );
        continue;
      }

      stats.companiesOk++;
      const rawJobs = Array.isArray(payload?.jobs) ? payload.jobs : [];
      for (const raw of rawJobs) {
        const job =
          this.provider === "GREENHOUSE"
            ? mapGreenhouseJob(raw as GreenhouseJob, company)
            : mapAshbyJob(raw as AshbyJob, company);
        if (!job) {
          stats.skippedNonRemoteOrForeign++;
          continue;
        }
        if (seen.has(job.externalJobId)) {
          stats.duplicatesInSource++;
          continue;
        }
        seen.add(job.externalJobId);
        jobs.push(job);
      }
    }

    // Greenhouse: descrição só das candidatas dev (detalhe por vaga),
    // com teto — a lista leve não traz content.
    if (this.provider === "GREENHOUSE" && !stats.aborted) {
      for (const job of jobs) {
        if (stats.detailFetches >= MAX_GREENHOUSE_DETAIL_FETCHES) break;
        if (!isDevCandidateTitle(job.title)) continue;
        const [token, id] = job.externalJobId.split(":");
        try {
          stats.detailFetches++;
          const result = await this.fetchJson(
            `https://boards-api.greenhouse.io/v1/boards/${token}/jobs/${id}`,
            stats,
          );
          if (result.status === 403 || result.status === 429) {
            stats.aborted = true;
            this.logger(
              `[GREENHOUSE] Detalhe respondeu ${result.status}; parando os detalhes nesta rodada.`,
            );
            break;
          }
          const detail = result.payload as GreenhouseJob | null;
          const description = stripHtml(detail?.content);
          if (description) job.description = description;
        } catch (error) {
          this.logger(
            `[GREENHOUSE] Detalhe de ${job.externalJobId} falhou: ${(error as Error).message}`,
          );
        }
      }
    }

    stats.collected = jobs.length;
    this.lastStats = stats;
    this.logger(
      `[${this.provider}] ${stats.collected} vaga(s) remota(s) BR coletada(s) de ${stats.companiesOk}/${this.companies.length} empresa(s) em ${stats.requests} requisição(ões)` +
        ` · ${stats.skippedNonRemoteOrForeign} fora do recorte remoto/BR · ${stats.duplicatesInSource} duplicada(s)` +
        (stats.detailFetches ? ` · ${stats.detailFetches} detalhe(s)` : "") +
        (stats.aborted ? " · coleta abortada por bloqueio" : ""),
    );
    return jobs;
  }
}
