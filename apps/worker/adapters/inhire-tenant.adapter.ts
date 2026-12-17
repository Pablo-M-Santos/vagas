/**
 * Descoberta e validação de tenants InHire.
 *
 * A InHire não tem busca global nem lista pública de clientes: cada empresa é
 * um tenant (`<slug>.inhire.app`) e a única forma de saber se o tenant existe
 * é perguntar para a API pública passando o header `X-Tenant`.
 *
 * Este módulo cuida de:
 *   1. colher slugs candidatos da web aberta (Wayback CDX, urlscan, Common Crawl);
 *   2. gerar slugs prováveis a partir de nomes de empresa (chute por variações);
 *   3. validar cada slug contra a API (200 + tenantName = existe; 404 = não existe).
 *
 * A coleta das vagas de cada tenant fica em `inhire.adapter.ts`.
 */

import {
  INHIRE_API_URL,
  INHIRE_BASE_HEADERS,
  INHIRE_TENANT_HEADER,
  InHireApiResponse,
  InHireDiscoveryOrigin,
  InHireJob,
} from '../types/inhire-types';

/** Subconjunto de `fetch` usado aqui — permite injetar um mock nos testes. */
export type FetchLike = (
  url: string,
  init?: Record<string, unknown>,
) => Promise<{
  ok: boolean;
  status: number;
  text(): Promise<string>;
  json(): Promise<unknown>;
}>;

export type TenantParseOutcome = 'VALID' | 'NOT_FOUND' | 'ERROR';

export interface TenantPageResult {
  tenant: string;
  outcome: TenantParseOutcome;
  /** Nome fantasia da empresa no InHire (`tenantName`). */
  tenantName?: string;
  jobs: InHireJob[];
  status?: number;
  error?: string;
  /** Slug da career page específica consultada; ausente = página default. */
  careerPageSlug?: string;
}

export interface InHireTenantConfig {
  /** Timeout por requisição. */
  timeoutMs: number;
  /** Requisições simultâneas contra a API. */
  concurrency: number;
  /** Tentativas por tenant antes de desistir. */
  maxRetries: number;
  /** Base do backoff exponencial entre tentativas. */
  retryDelayMs: number;
  /** Idade mínima (em horas) para revalidar um tenant já validado. */
  revalidateHours: number;
  /** Quantos tenants coletar por execução (rotação por `lastCollectedAt`). */
  maxTenantsPerRun: number;
  /** Tenants explícitos (env `INHIRE_SEED_TENANTS`). */
  seedTenants: string[];
  /** Nomes de empresas para gerar slugs candidatos (env `INHIRE_SEED_COMPANIES`). */
  seedCompanies: string[];
  /** Liga a descoberta na web aberta (chave-mestra). */
  discoveryEnabled: boolean;
  /** Intervalo mínimo (horas) entre rodadas de descoberta; 0 = toda rodada. */
  discoveryEveryHours: number;
  /** Fontes individuais (permitem desligar só uma delas). */
  waybackEnabled: boolean;
  urlscanEnabled: boolean;
  commonCrawlEnabled: boolean;
  discoveryDomain: string;
  tenantSuffix: string;
  waybackLimit: number;
  waybackMaxPages: number;
  urlscanSize: number;
  urlscanMaxPages: number;
  urlscanPageDelayMs: number;
  urlscanApiKey?: string;
  commonCrawlIndexes: number;
  commonCrawlPageDelayMs: number;
  /** Teto de slugs novos validados por execução (protege a API). */
  maxNewTenantsPerRun: number;
  /** Coleta também as career pages específicas derivadas do nome do tenant. */
  careerPagesEnabled: boolean;
}

export type InHireDiscoverySource = 'WAYBACK' | 'URLSCAN' | 'COMMON_CRAWL';

export interface DiscoveredTenant {
  tenant: string;
  origin: InHireDiscoverySource;
}

/** Slugs que existem em `*.inhire.app` mas não são carreiras de cliente. */
export const INHIRE_INFRA_SLUGS = new Set([
  'www', 'api', 'auth', 'app', 'status', 'mcp', 'mcp-dev', 'inhub', 'login',
  'admin', 'inhire-admin', 'saml-setup', 'sso-setup', 'preview', 'senior',
  'files', 'portal', 'board', 'people', 'new', 'novo', 'conteudo', 'docs',
  'email', 'lp', 'hub', 'webinar', 'analytics', 'analytics-ss',
]);

/** Palavras genéricas que não identificam uma empresa sozinhas. */
const GENERIC_TOKENS = new Set([
  'sa', 's', 'a', 'ltda', 'me', 'eireli', 'group', 'grupo', 'the', 'company',
  'co', 'tecnologia', 'tech', 'brasil', 'brazil', 'do', 'de', 'da', 'dos',
  'das', 'and', 'solutions', 'software', 'digital', 'inc', 'holding',
  'participacoes', 'banco', 'consultoria', 'consulting', 'saude', 'educacao',
  'servicos', 'sistemas', 'seguros', 'energia', 'capital', 'ventures', 'labs',
  'lab', 'data', 'dados', 'technology', 'solucoes', 'engenharia', 'industria',
  'comercio', 'comercial', 'agro', 'pay', 'app', 'cloud', 'global', 'partners',
  'advogados', 'advocacia', 'corporate', 'gov', 'store', 'it', 'rh',
]);

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function parseIntEnv(value: string | undefined, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

function parseBoolEnv(value: string | undefined, fallback = false): boolean {
  if (value === undefined || value.trim() === '') return fallback;
  return value === 'true' || value === '1';
}

function parseListEnv(value: string | undefined): string[] {
  return (value || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

/**
 * Aceita também os nomes usados na primeira tentativa de integração
 * (`INHIRE_MANUAL_TENANTS`, `INHIRE_SOURCE_TIMEOUT_MS`, etc.) para que um
 * `.env` antigo continue valendo.
 */
function envAlias(env: NodeJS.ProcessEnv, ...names: string[]): string | undefined {
  for (const name of names) {
    const value = env[name];
    if (value !== undefined && value.trim() !== '') return value;
  }
  return undefined;
}

export function normalizeTenant(tenant: string): string {
  return tenant.trim().toLowerCase();
}

/**
 * A descoberta de empresas novas não precisa rodar a cada rodada do worker
 * (2h): empresa nova não surge nessa velocidade e cada rodada de descoberta
 * custa requisições às fontes abertas + validações na API do InHire.
 *
 * Determinístico pelo relógio UTC, sem estado persistido: com
 * `everyHours=12` e rodadas a cada 2h no minuto :23 UTC, a descoberta roda
 * nas janelas das 00h e 12h UTC (2x/dia). `everyHours<=0` = toda rodada.
 */
export function shouldRunDiscovery(now: Date, everyHours: number): boolean {
  if (!Number.isFinite(everyHours) || everyHours <= 0) return true;
  const epochHours = Math.floor(now.getTime() / 3_600_000);
  return epochHours % Math.floor(everyHours) === 0;
}

export function loadInHireTenantConfig(
  env: NodeJS.ProcessEnv = process.env,
): InHireTenantConfig {
  const discoveryDomain = (env.INHIRE_DISCOVERY_DOMAIN || 'inhire.app')
    .trim()
    .toLowerCase()
    .replace(/^\./, '');
  const rawSuffix = env.INHIRE_TENANT_SUFFIX?.trim().toLowerCase();
  const tenantSuffix = rawSuffix
    ? rawSuffix.startsWith('.')
      ? rawSuffix
      : `.${rawSuffix}`
    : `.${discoveryDomain}`;

  // Descoberta ligada por INHIRE_DISCOVERY_ENABLED ou por qualquer fonte antiga ligada.
  const legacyDiscovery =
    parseBoolEnv(env.INHIRE_WAYBACK_ENABLED) ||
    parseBoolEnv(env.INHIRE_URLSCAN_ENABLED) ||
    parseBoolEnv(env.INHIRE_COMMONCRAWL_ENABLED);
  const discoveryEnabled = parseBoolEnv(
    env.INHIRE_DISCOVERY_ENABLED,
    legacyDiscovery,
  );
  // As fontes seguem a chave-mestra por padrão: o workflow só passa
  // INHIRE_DISCOVERY_ENABLED, então sem isso ligar a descoberta não
  // ligaria fonte nenhuma. Env individual ainda pode desligar uma fonte.
  const sourceDefault = discoveryEnabled || legacyDiscovery;

  return {
    timeoutMs:
      parseIntEnv(envAlias(env, 'INHIRE_TIMEOUT_MS', 'INHIRE_SOURCE_TIMEOUT_MS'), 15000) || 15000,
    concurrency: parseIntEnv(env.INHIRE_CONCURRENCY, 8) || 8,
    maxRetries:
      parseIntEnv(envAlias(env, 'INHIRE_MAX_RETRIES', 'INHIRE_SOURCE_MAX_RETRIES'), 2) || 2,
    retryDelayMs: parseIntEnv(
      envAlias(env, 'INHIRE_BASE_BACKOFF_MS', 'INHIRE_SOURCE_RETRY_DELAY_MS'),
      500,
    ),
    revalidateHours: parseIntEnv(env.INHIRE_REVALIDATE_HOURS, 24),
    maxTenantsPerRun: parseIntEnv(env.INHIRE_MAX_TENANTS_PER_RUN, 200) || 200,
    seedTenants: parseListEnv(
      envAlias(env, 'INHIRE_SEED_TENANTS', 'INHIRE_MANUAL_TENANTS'),
    ).map(normalizeTenant),
    seedCompanies: parseListEnv(env.INHIRE_SEED_COMPANIES),
    discoveryEnabled,
    // Sem `|| 12`: 0 é valor válido (descoberta em toda rodada).
    discoveryEveryHours: parseIntEnv(env.INHIRE_DISCOVERY_EVERY_HOURS, 12),
    waybackEnabled: parseBoolEnv(env.INHIRE_WAYBACK_ENABLED, sourceDefault),
    urlscanEnabled: parseBoolEnv(env.INHIRE_URLSCAN_ENABLED, sourceDefault),
    commonCrawlEnabled: parseBoolEnv(env.INHIRE_COMMONCRAWL_ENABLED, sourceDefault),
    discoveryDomain,
    tenantSuffix,
    waybackLimit: parseIntEnv(env.INHIRE_WAYBACK_LIMIT, 20000) || 20000,
    waybackMaxPages: parseIntEnv(env.INHIRE_WAYBACK_MAX_PAGES, 1) || 1,
    urlscanSize: parseIntEnv(env.INHIRE_URLSCAN_SIZE, 100) || 100,
    urlscanMaxPages: parseIntEnv(env.INHIRE_URLSCAN_MAX_PAGES, 2) || 2,
    urlscanPageDelayMs: parseIntEnv(env.INHIRE_URLSCAN_PAGE_DELAY_MS, 1500),
    urlscanApiKey: env.INHIRE_URLSCAN_API_KEY?.trim() || undefined,
    commonCrawlIndexes: parseIntEnv(env.INHIRE_COMMONCRAWL_INDEXES, 3) || 3,
    commonCrawlPageDelayMs: parseIntEnv(env.INHIRE_COMMONCRAWL_DELAY_MS, 300),
    maxNewTenantsPerRun: parseIntEnv(env.INHIRE_MAX_NEW_TENANTS_PER_RUN, 30) || 30,
    careerPagesEnabled: parseBoolEnv(env.INHIRE_CAREER_PAGES_ENABLED, true),
  };
}

/**
 * Extrai o slug de um host/URL de tenant InHire.
 * Devolve `null` para hosts fora do domínio ou que são infraestrutura.
 */
export function extractTenantSlug(input: string, tenantSuffix = '.inhire.app'): string | null {
  if (typeof input !== 'string') return null;
  const raw = input.trim();
  if (!raw) return null;

  let host = raw;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) || raw.includes('/')) {
    try {
      host = new URL(raw.includes('://') ? raw : `https://${raw}`).hostname;
    } catch {
      return null;
    }
  }

  host = host.toLowerCase().replace(/\.$/, '');
  const suffix = (tenantSuffix.startsWith('.') ? tenantSuffix : `.${tenantSuffix}`).toLowerCase();
  if (!host.endsWith(suffix)) return null;

  const slug = host.slice(0, host.length - suffix.length);
  if (!slug || slug.includes('.') || !/^[a-z0-9-]+$/.test(slug)) return null;
  if (slug.length < 2 || INHIRE_INFRA_SLUGS.has(slug)) return null;
  return slug;
}

/** Normaliza para comparação: sem acento, minúsculo, só [a-z0-9]. */
function compact(value: string): string {
  return String(value)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' e ')
    .replace(/[^a-z0-9]+/g, '');
}

/** Tokens significativos do nome (sem acento/stopwords genéricas). */
function meaningfulTokens(value: string): string[] {
  return String(value)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .split(/\s+/)
    .filter((token) => token && !GENERIC_TOKENS.has(token));
}

/** Slugs prováveis para o nome de uma empresa (chute, não descoberta). */
export function slugCandidates(companyName: string): string[] {
  const tokens = meaningfulTokens(companyName);
  const all = String(companyName)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  const variants = new Set<string>();
  const add = (candidate: string) => {
    const value = candidate.trim();
    if (value.length >= 2 && value.length <= 40) variants.add(value);
  };

  add(compact(companyName));
  add(all.join(''));
  add(tokens.join(''));
  add(all.join('-'));
  add(tokens.join('-'));
  if (tokens[0]) add(tokens[0]);
  if (all[0]) add(all[0]);

  return Array.from(variants);
}

/** Teto de career pages tentadas por tenant (protege a API e a rodada). */
export const MAX_CAREER_PAGE_CANDIDATES = 4;

/**
 * Slugs candidatos de career pages específicas a partir do nome do tenant.
 *
 * A API não lista as páginas de um tenant, mas tenants multimarca costumam
 * anunciar as marcas no próprio `tenantName` (ex.: "FIAP/Alura/PM3", cujas
 * páginas são `alura`, `pm3`, ...). Derivamos um candidato por segmento
 * separado por `/`, `|`, `&` ou vírgula, slugificado. Nome sem separador
 * retorna []: sem sinal de multimarca, não gastamos requisição extra —
 * são centenas de tenants por rodada.
 */
export function careerPageSlugCandidates(tenantName: string, tenant: string): string[] {
  const name = String(tenantName || '');
  if (!/[/|&,]/.test(name)) return [];

  const tenantSlug = normalizeTenant(tenant || '');
  const candidates: string[] = [];

  for (const segment of name.split(/[/|&,]/)) {
    const slug = segment
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');

    if (slug.length < 2 || slug.length > 40) continue;
    if (slug === 'default' || slug === tenantSlug) continue;
    if (GENERIC_TOKENS.has(slug)) continue;
    if (candidates.includes(slug)) continue;

    candidates.push(slug);
    if (candidates.length >= MAX_CAREER_PAGE_CANDIDATES) break;
  }

  return candidates;
}

/**
 * O nome do tenant corresponde ao nome da empresa?
 * Evita falso positivo de slug curto (ex.: "lopes" -> "bix").
 */
export function tenantNameMatches(companyName: string, tenantName: string): boolean {
  const a = compact(companyName);
  const b = compact(tenantName);
  if (!a || !b) return false;
  if (a === b) return true;
  if (a.length >= 5 && b.includes(a)) return true;
  if (b.length >= 5 && a.includes(b)) return true;

  const tokensA = new Set(meaningfulTokens(companyName));
  const tokensB = new Set(meaningfulTokens(tenantName));
  for (const token of tokensA) {
    if (token.length >= 3 && tokensB.has(token)) return true;
  }
  return false;
}

async function withRetry<T>(
  fn: () => Promise<T>,
  attempts: number,
  delayMs: number,
): Promise<T> {
  let lastError: unknown;
  const total = Math.max(1, attempts);
  for (let attempt = 1; attempt <= total; attempt++) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      if (attempt < total) await sleep(delayMs * Math.pow(2, attempt - 1));
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

/** Pool de concorrência simples (mantém a ordem do array de entrada). */
export async function runPool<T, R>(
  items: T[],
  worker: (item: T, index: number) => Promise<R>,
  concurrency = 8,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let cursor = 0;
  const runners = Array.from(
    { length: Math.min(Math.max(1, concurrency), Math.max(1, items.length)) },
    async () => {
      while (cursor < items.length) {
        const index = cursor++;
        results[index] = await worker(items[index], index);
      }
    },
  );
  await Promise.all(runners);
  return results;
}

/**
 * Consulta a API pública para UM tenant.
 * Retorna as vagas quando o tenant existe; `NOT_FOUND` quando é 404.
 *
 * Com `careerPageSlug`, consulta a career page específica da marca
 * (`/pages/careerPage/<slug>`); sem ele, a página default do tenant.
 * Nesse caso o 404 significa apenas "página inexistente" — quem chama
 * não deve marcar o tenant como inválido por isso.
 */
export async function fetchTenantPage(
  tenant: string,
  config: InHireTenantConfig,
  fetchFn: FetchLike = fetch as unknown as FetchLike,
  careerPageSlug?: string,
): Promise<TenantPageResult> {
  const slug = normalizeTenant(tenant);
  if (!slug) {
    return { tenant, outcome: 'NOT_FOUND', jobs: [], error: 'tenant vazio', careerPageSlug };
  }

  const url = careerPageSlug
    ? `${INHIRE_API_URL}/careerPage/${encodeURIComponent(careerPageSlug)}`
    : INHIRE_API_URL;

  try {
    const response = await withRetry(async () => {
      const res = await fetchFn(url, {
        headers: { ...INHIRE_BASE_HEADERS, [INHIRE_TENANT_HEADER]: slug },
        signal: typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal
          ? AbortSignal.timeout(config.timeoutMs)
          : undefined,
      });
      if (res.status === 429 || (res.status >= 500 && res.status < 600)) {
        throw new Error(`HTTP ${res.status}`);
      }
      return res;
    }, config.maxRetries, config.retryDelayMs);

    if (response.status === 404) {
      return { tenant: slug, outcome: 'NOT_FOUND', jobs: [], status: 404, careerPageSlug };
    }

    if (!response.ok) {
      return {
        tenant: slug,
        outcome: 'ERROR',
        jobs: [],
        status: response.status,
        error: `HTTP ${response.status}`,
        careerPageSlug,
      };
    }

    const payload = (await response.json()) as InHireApiResponse | unknown;
    if (Array.isArray(payload) || !payload || typeof payload !== 'object') {
      // Formato antigo: array vazio = tenant inexistente.
      return { tenant: slug, outcome: 'NOT_FOUND', jobs: [], status: response.status, careerPageSlug };
    }

    const data = payload as InHireApiResponse;
    if (typeof data.tenantName !== 'string') {
      return {
        tenant: slug,
        outcome: 'ERROR',
        jobs: [],
        status: response.status,
        error: 'resposta sem tenantName',
        careerPageSlug,
      };
    }

    return {
      tenant: slug,
      outcome: 'VALID',
      tenantName: data.tenantName,
      jobs: Array.isArray(data.jobsPage) ? data.jobsPage : [],
      status: response.status,
      careerPageSlug,
    };
  } catch (error) {
    return {
      tenant: slug,
      outcome: 'ERROR',
      jobs: [],
      error: (error as Error).message,
      careerPageSlug,
    };
  }
}

/** Valida vários slugs em paralelo (respeitando o limite da config). */
export async function validateTenants(
  tenants: string[],
  config: InHireTenantConfig,
  fetchFn: FetchLike = fetch as unknown as FetchLike,
): Promise<TenantPageResult[]> {
  const unique = Array.from(new Set(tenants.map(normalizeTenant).filter(Boolean)));
  return runPool(unique, (tenant) => fetchTenantPage(tenant, config, fetchFn), config.concurrency);
}

/** Recorte defensivo das linhas devolvidas pelo Wayback CDX. */
function tenantsFromWaybackRows(rows: unknown, tenantSuffix: string): string[] {
  if (!Array.isArray(rows)) return [];
  const found: string[] = [];
  for (const row of rows) {
    const original = Array.isArray(row) ? row[0] : row;
    if (typeof original !== 'string' || original === 'original') continue;
    const tenant = extractTenantSlug(original, tenantSuffix);
    if (tenant) found.push(tenant);
  }
  return found;
}

/** Wayback Machine CDX — maior rendimento de hosts reais. */
export async function discoverViaWayback(
  config: InHireTenantConfig,
  fetchFn: FetchLike = fetch as unknown as FetchLike,
): Promise<string[]> {
  const tenants = new Set<string>();
  const wildcard = `*.${config.discoveryDomain}`;
  const base =
    `https://web.archive.org/cdx/search/cdx?url=${encodeURIComponent(wildcard)}` +
    `&output=json&fl=original&collapse=urlkey&limit=${config.waybackLimit}`;

  let totalPages = 1;
  try {
    const info = await fetchFn(`${base}&showNumPages=true`, {
      signal: AbortSignal.timeout(config.timeoutMs),
    });
    if (info.ok) {
      const parsed = parseInt((await info.text()).trim(), 10);
      if (Number.isFinite(parsed) && parsed > 0) totalPages = parsed;
    }
  } catch {
    // segue com uma página
  }

  const pages = Math.max(1, Math.min(totalPages, config.waybackMaxPages));
  for (let page = 0; page < pages; page++) {
    try {
      const res = await fetchFn(`${base}&page=${page}`, {
        signal: AbortSignal.timeout(config.timeoutMs),
      });
      if (!res.ok) continue;
      for (const tenant of tenantsFromWaybackRows(await res.json(), config.tenantSuffix)) {
        tenants.add(tenant);
      }
    } catch {
      // página indisponível: segue
    }
  }

  return Array.from(tenants);
}

/** urlscan.io — busca pública por domínio, paginada com `search_after`. */
export async function discoverViaUrlscan(
  config: InHireTenantConfig,
  fetchFn: FetchLike = fetch as unknown as FetchLike,
): Promise<string[]> {
  const tenants = new Set<string>();
  const base =
    `https://urlscan.io/api/v1/search?q=${encodeURIComponent(`domain:${config.discoveryDomain}`)}` +
    `&size=${config.urlscanSize}`;
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (config.urlscanApiKey) headers['api-key'] = config.urlscanApiKey;

  let after = '';
  const maxPages = Math.max(1, config.urlscanMaxPages);

  for (let page = 0; page < maxPages; page++) {
    const url = after ? `${base}&search_after=${encodeURIComponent(after)}` : base;
    let data: { results?: Array<{ sort?: unknown; page?: { domain?: string; url?: string }; task?: { url?: string }; url?: string }> };
    try {
      const res = await fetchFn(url, { headers, signal: AbortSignal.timeout(config.timeoutMs) });
      if (!res.ok) break;
      data = (await res.json()) as typeof data;
    } catch {
      break;
    }

    const results = Array.isArray(data?.results) ? data.results : [];
    for (const result of results) {
      for (const candidate of [result.page?.domain, result.page?.url, result.task?.url, result.url]) {
        if (typeof candidate !== 'string') continue;
        const tenant = extractTenantSlug(candidate, config.tenantSuffix);
        if (tenant) tenants.add(tenant);
      }
    }

    if (results.length < config.urlscanSize) break;
    const lastSort = results[results.length - 1]?.sort;
    if (!Array.isArray(lastSort) || lastSort.length === 0) break;
    after = lastSort.join(',');
    if (page < maxPages - 1) await sleep(config.urlscanPageDelayMs);
  }

  return Array.from(tenants);
}

/** Common Crawl — varre os índices mais recentes atrás de `*.inhire.app`. */
export async function discoverViaCommonCrawl(
  config: InHireTenantConfig,
  fetchFn: FetchLike = fetch as unknown as FetchLike,
): Promise<string[]> {
  const tenants = new Set<string>();

  let info: unknown;
  try {
    const res = await fetchFn('https://index.commoncrawl.org/collinfo.json', {
      signal: AbortSignal.timeout(config.timeoutMs),
    });
    if (!res.ok) return [];
    info = await res.json();
  } catch {
    return [];
  }
  if (!Array.isArray(info)) return [];

  const indexes = info
    .slice(0, Math.max(1, config.commonCrawlIndexes))
    .map((entry) =>
      entry && typeof entry === 'object' && typeof (entry as { id?: unknown }).id === 'string'
        ? (entry as { id: string }).id
        : null,
    )
    .filter((id): id is string => Boolean(id));

  for (let i = 0; i < indexes.length; i++) {
    const index = indexes[i];
    const url =
      `https://index.commoncrawl.org/${encodeURIComponent(index)}-index` +
      `?url=${encodeURIComponent(`*.${config.discoveryDomain}`)}&output=json&fl=url`;

    try {
      const res = await fetchFn(url, { signal: AbortSignal.timeout(config.timeoutMs) });
      if (!res.ok) continue;
      const text = await res.text();
      for (const line of text.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const row = JSON.parse(trimmed) as { url?: unknown };
          if (typeof row.url === 'string') {
            const tenant = extractTenantSlug(row.url, config.tenantSuffix);
            if (tenant) tenants.add(tenant);
          }
        } catch {
          // linha inválida (mensagem de erro do índice)
        }
      }
    } catch {
      // índice indisponível
    }

    if (i < indexes.length - 1) await sleep(config.commonCrawlPageDelayMs);
  }

  return Array.from(tenants);
}

/** Colhe slugs das três fontes abertas suportadas. */
export async function discoverTenantSlugs(
  config: InHireTenantConfig,
  fetchFn: FetchLike = fetch as unknown as FetchLike,
): Promise<DiscoveredTenant[]> {
  const byTenant = new Map<string, DiscoveredTenant>();

  const collect = (tenants: string[], origin: InHireDiscoverySource) => {
    for (const tenant of tenants) {
      if (INHIRE_INFRA_SLUGS.has(tenant)) continue;
      if (!byTenant.has(tenant)) byTenant.set(tenant, { tenant, origin });
    }
  };

  if (config.waybackEnabled) collect(await discoverViaWayback(config, fetchFn), 'WAYBACK');
  if (config.urlscanEnabled) collect(await discoverViaUrlscan(config, fetchFn), 'URLSCAN');
  if (config.commonCrawlEnabled) {
    collect(await discoverViaCommonCrawl(config, fetchFn), 'COMMON_CRAWL');
  }

  return Array.from(byTenant.values());
}

/** Origem de descoberta no formato persistido em `InHireTenant.discoveryOrigin`. */
export function toDiscoveryOrigin(origin: string): InHireDiscoveryOrigin {
  switch (origin) {
    case 'WAYBACK':
      return InHireDiscoveryOrigin.WAYBACK;
    case 'URLSCAN':
      return InHireDiscoveryOrigin.URLSCAN;
    case 'COMMON_CRAWL':
      return InHireDiscoveryOrigin.COMMON_CRAWL;
    case 'API_DIRECT':
      return InHireDiscoveryOrigin.API_DIRECT;
    default:
      return InHireDiscoveryOrigin.MANUAL;
  }
}
