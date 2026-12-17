/**
 * Adapter de vagas Gupy.
 *
 * A Gupy tem um portal global de vagas com rota JSON pública
 * (`portal.gupy.io/api/job-search/jobs`, sem chave/login). É a maior fonte
 * BR de vagas dev remotas fora do LinkedIn/InHire: na validação de
 * 17/12/2026, "desenvolvedor" + remoto retornou 163 vagas (30 pleno).
 *
 * Coletamos termos AMPLOS e deixamos o analyzer filtrar nível/área — frase
 * exata estreita demais ("desenvolvedor junior" retornou só 6). A descrição
 * completa vem no próprio payload, então o fallback de nível pela descrição
 * do analyzer funciona sem requisição de detalhe.
 *
 * Higiene de coleta: poucas requisições por rodada (teto de páginas por
 * termo), User-Agent identificável, timeout e aborto da fonte em 403/429
 * sem retry agressivo — falha aqui não derruba as outras fontes.
 */

import { JobPlatformAdapter, NormalizedJob } from "../../../packages/domain/src/job";

const GUPY_SEARCH_URL = "https://portal.gupy.io/api/job-search/jobs";
const PAGE_SIZE = 50;
const DEFAULT_TIMEOUT_MS = 15000;

/**
 * Termos coletados por rodada (todos com workplaceType=remote).
 * "desenvolvedor" pagina até o teto; os outros rendem numa página só:
 * "engenheiro de software" pega títulos que o termo amplo não traz e
 * "estágio" (tipo internship) cobre o recorte de estágio dev.
 * Total máximo: 4 + 1 + 1 = 6 requisições/rodada.
 */
export const GUPY_SEARCH_TERMS: Array<{
  term: string;
  type?: string;
  maxPages: number;
}> = [
  { term: "desenvolvedor", maxPages: 4 },
  { term: "engenheiro de software", maxPages: 1 },
  { term: "estágio", type: "vacancy_type_internship", maxPages: 1 },
];

/** Vaga crua do payload público da Gupy (só os campos que usamos). */
export interface GupyJob {
  id?: number | string;
  name?: string;
  careerPageName?: string;
  description?: string;
  workplaceType?: string;
  type?: string;
  city?: string;
  state?: string;
  publishedDate?: string;
  applicationDeadline?: string;
  jobUrl?: string;
  disabilities?: boolean;
}

export interface GupyStats {
  requests: number;
  collected: number;
  duplicatesInSource: number;
  skippedInvalid: number;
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

export interface GupyAdapterOptions {
  fetchFn?: FetchLike;
  timeoutMs?: number;
  logger?: (message: string) => void;
}

/** Data válida da Gupy ou null (deadline ausente vem como 1970). */
export function parseGupyDate(value?: string | null): Date | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime()) || date.getUTCFullYear() <= 1970) {
    return null;
  }
  return date;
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

const CAMPAIGN_PATTERN =
  /^(venha ser|vem ser|vem pra|trabalhe conosco|faça parte|faca parte|junte-se|carreiras?|#)/i;

/**
 * Nome de empresa exibível. `careerPageName` às vezes é nome de campanha
 * ("VENHA SER #SANGUELARANJA 🧡🚀"); nesse caso usamos o subdomínio da
 * página da empresa no `jobUrl` (fcamara.gupy.io → "Fcamara"), que é dado
 * da própria vaga — sem inventar empresa. Nome normal só perde emoji/#.
 */
export function cleanCompanyName(
  careerPageName?: string | null,
  jobUrl?: string | null,
): string {
  const raw = (careerPageName || "").trim();
  const withoutEmoji = raw
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, "")
    .replace(/#\S+/g, "")
    .replace(/\s+/g, " ")
    .trim();

  if (raw && !CAMPAIGN_PATTERN.test(raw) && withoutEmoji) {
    return withoutEmoji;
  }

  const subdomain = (jobUrl || "").match(
    /^https?:\/\/([a-z0-9-]+)\.gupy\.io\//i,
  )?.[1];
  if (subdomain) {
    return subdomain
      .split("-")
      .filter(Boolean)
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join(" ");
  }

  return withoutEmoji || "Empresa não informada";
}

/** Converte uma vaga Gupy no `NormalizedJob` do projeto (null se inválida). */
export function mapGupyJobToNormalizedJob(job: GupyJob): NormalizedJob | null {
  const id = job.id === undefined || job.id === null ? "" : String(job.id);
  const title = (job.name || "").trim();
  const jobUrl = (job.jobUrl || "").trim();
  if (!id || !title || !jobUrl) return null;

  // A busca já filtra remoto; se o campo vier diferente, não confiamos.
  if ((job.workplaceType || "").toLowerCase() !== "remote") return null;

  const cityState = [job.city?.trim(), job.state?.trim()]
    .filter(Boolean)
    .join(" - ");
  const description = stripHtml(job.description);

  return {
    externalJobId: id,
    platform: "GUPY",
    title,
    company: cleanCompanyName(job.careerPageName, jobUrl),
    location: cityState ? `${cityState} (Remoto)` : "BR (Remoto)",
    jobUrl,
    description: description || title,
    matchedKeywords: [],
    postedAt: parseGupyDate(job.publishedDate),
    tenantId: null,
  };
}

export class GupyAdapter implements JobPlatformAdapter {
  readonly platformName = "GUPY";

  private readonly fetchFn: FetchLike;
  private readonly timeoutMs: number;
  private readonly logger: (message: string) => void;
  private lastStats: GupyStats | null = null;

  constructor(options: GupyAdapterOptions = {}) {
    this.fetchFn = options.fetchFn ?? (fetch as unknown as FetchLike);
    this.timeoutMs =
      options.timeoutMs ??
      (Number(process.env.GUPY_TIMEOUT_MS) || DEFAULT_TIMEOUT_MS);
    this.logger = options.logger ?? ((message) => console.log(message));
  }

  /** Estatísticas da última coleta (log/funil). */
  get lastRun(): GupyStats | null {
    return this.lastStats;
  }

  async fetchJobs(_query: {
    keywords: string[];
    location?: string;
  }): Promise<NormalizedJob[]> {
    const stats: GupyStats = {
      requests: 0,
      collected: 0,
      duplicatesInSource: 0,
      skippedInvalid: 0,
      aborted: false,
    };
    const jobs: NormalizedJob[] = [];
    const seen = new Set<string>();

    for (const search of GUPY_SEARCH_TERMS) {
      if (stats.aborted) break;

      for (let page = 0; page < search.maxPages; page++) {
        const params = new URLSearchParams({
          jobName: search.term,
          workplaceType: "remote",
          limit: String(PAGE_SIZE),
          offset: String(page * PAGE_SIZE),
        });
        if (search.type) params.set("type", search.type);

        let payload: { data?: GupyJob[] };
        try {
          stats.requests++;
          const response = await this.fetchFn(
            `${GUPY_SEARCH_URL}?${params.toString()}`,
            {
              headers: {
                "User-Agent":
                  "DevScout/1.0 (+https://scout-vacancyt.vercel.app)",
                Accept: "application/json",
              },
              signal: AbortSignal.timeout(this.timeoutMs),
            },
          );

          // Bloqueio/rate limit: aborta a fonte sem insistir; as outras
          // fontes da rodada seguem normalmente.
          if (response.status === 403 || response.status === 429) {
            stats.aborted = true;
            this.logger(
              `[GUPY] Portal respondeu ${response.status}; abortando a fonte nesta rodada sem retry.`,
            );
            break;
          }
          if (!response.ok) {
            this.logger(
              `[GUPY] Termo "${search.term}" página ${page + 1}: HTTP ${response.status}, pulando.`,
            );
            break;
          }

          payload = (await response.json()) as { data?: GupyJob[] };
        } catch (error) {
          this.logger(
            `[GUPY] Termo "${search.term}" página ${page + 1} falhou: ${(error as Error).message}`,
          );
          break;
        }

        const pageJobs = Array.isArray(payload.data) ? payload.data : [];
        for (const raw of pageJobs) {
          const job = mapGupyJobToNormalizedJob(raw);
          if (!job) {
            stats.skippedInvalid++;
            continue;
          }
          if (seen.has(job.externalJobId)) {
            stats.duplicatesInSource++;
            continue;
          }
          seen.add(job.externalJobId);
          jobs.push(job);
        }

        // `pagination.total` mente com limit grande; página incompleta é
        // o sinal confiável de fim da lista.
        if (pageJobs.length < PAGE_SIZE) break;
      }
    }

    stats.collected = jobs.length;
    this.lastStats = stats;
    this.logger(
      `[GUPY] ${stats.collected} vaga(s) remota(s) coletada(s) em ${stats.requests} requisição(ões)` +
        ` · ${stats.duplicatesInSource} duplicada(s) entre termos · ${stats.skippedInvalid} inválida(s)` +
        (stats.aborted ? " · coleta abortada por bloqueio" : ""),
    );
    return jobs;
  }
}
