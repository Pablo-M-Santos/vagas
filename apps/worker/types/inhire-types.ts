/**
 * Tipos e helpers da integração InHire.
 *
 * A InHire é um ATS: cada empresa-cliente é um "tenant" isolado em
 * `https://<tenant>.inhire.app`. Não existe busca global — a API pública
 * devolve as vagas de UM tenant por vez:
 *
 *   GET https://api.inhire.app/job-posts/public/pages
 *   Header: X-Tenant: <slug>
 *
 * Sem segmento extra, a API devolve só a career page "default" do tenant.
 * Tenants com páginas específicas por marca (ex.: tenant `alun` com a página
 * da Alura) exigem o slug da página no caminho:
 *
 *   GET https://api.inhire.app/job-posts/public/pages/careerPage/<slug>
 *
 * Slug inexistente responde 404 { message: "Career page not found" }.
 * Validado ao vivo em 17/12/2026 (tenant alun, página alura).
 *
 * Respostas observadas (validadas em 27/11/2026):
 *   - tenant real  -> 200 + { tenantName, jobsPage: [...], logo, about, ... }
 *   - tenant errado -> 404 + { message: "..." }
 *
 * Referência da abordagem: vonrondow/busca-vagas-gupy-inhire (busca_vagas/).
 */

import { NormalizedJob } from '../../../packages/domain/src/job';

/** Endpoint público que lista as vagas publicadas de um tenant. */
export const INHIRE_API_URL = 'https://api.inhire.app/job-posts/public/pages';

/** Header que seleciona o tenant; sem ele a API responde erro. */
export const INHIRE_TENANT_HEADER = 'X-Tenant';

/** Headers que replicam o site público (a API não exige autenticação). */
export const INHIRE_BASE_HEADERS: Record<string, string> = {
  'X-Inhire-Client': 'web-inhire',
  Accept: 'application/json',
  'Content-Type': 'application/json',
};

// --- Origens de descoberta ---
export enum InHireDiscoveryOrigin {
  WAYBACK = 'WAYBACK',
  URLSCAN = 'URLSCAN',
  COMMON_CRAWL = 'COMMON_CRAWL',
  API_DIRECT = 'API_DIRECT',
  MANUAL = 'MANUAL',
}

// --- Status do tenant no banco ---
export enum InHireTenantStatus {
  DISCOVERED = 'DISCOVERED',
  VALIDATED = 'VALIDATED',
  MONITORED = 'MONITORED',
  INACTIVE = 'INACTIVE',
}

// --- Status da coleta de vagas do tenant ---
export enum InHireCollectionStatus {
  PENDING = 'PENDING',
  COLLECTING = 'COLLECTING',
  DONE = 'DONE',
  ERROR = 'ERROR',
}

export type InHireWorkplaceType = 'On-site' | 'Hybrid' | 'Remote';

/** Item de `jobsPage` (formato observado na API pública). */
export interface InHireJob {
  jobId: string;
  displayName: string;
  status?: string; // "published" | ...
  workplaceType?: InHireWorkplaceType | string;
  location?: string;
  careerPageId?: string;
  careerPageIds?: string[];
}

/** Envelope devolvido para um tenant válido (campos extras são ignorados). */
export interface InHireApiResponse {
  tenantName: string;
  jobsPage?: InHireJob[];
  logo?: string;
  about?: string;
  visibility?: string;
}

/** Registro persistido em `InHireTenant`. */
export interface InHireTenant {
  id: string;
  tenant: string;
  status: InHireTenantStatus | string;
  discoveryOrigin: InHireDiscoveryOrigin | string;
  firstSeenAt: Date | null;
  lastValidatedAt: Date | null;
  lastCollectedAt: Date | null;
  collectionStatus: InHireCollectionStatus | string;
  validationError: string | null;
  jobsCount: number;
}

/** Vaga InHire já normalizada + o tenant que a publicou. */
export interface InHireNormalizedJob extends NormalizedJob {
  platform: 'INHIRE';
  tenantId: string;
}

/** Remove acentos, baixa caixa e troca não-alfanuméricos por hífen. */
export function slugifyTitle(title: string): string {
  const slug = String(title)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'vaga';
}

/**
 * URL pública da vaga.
 *
 * A rota do SPA é `/vagas/:jobId/:slug` — sem o segmento de slug o router
 * client-side não resolve e a página fica em branco (o servidor responde 200
 * com a mesma casca). O slug é cosmético: o `jobId` é quem carrega a vaga.
 */
export function buildInHireJobUrl(
  tenant: string,
  jobId: string,
  title: string,
  careerPageSlug?: string,
): string {
  const pageSegment = careerPageSlug ? `${careerPageSlug}/` : '';
  return `https://${tenant}.inhire.app/${pageSegment}vagas/${jobId}/${slugifyTitle(title)}`;
}

/** Vaga ainda publicada? (itens sem status são considerados publicados) */
export function isPublished(job: InHireJob): boolean {
  if (!job.status) return true;
  return String(job.status).toLowerCase() === 'published';
}

/** `workplaceType` remoto — a API usa "Remote" (e às vezes "Remoto"). */
export function isRemoteWorkplace(job: InHireJob): boolean {
  const value = String(job.workplaceType || '').toLowerCase();
  return value.includes('remote') || value.includes('remoto');
}

/**
 * Converte uma vaga InHire no `NormalizedJob` do projeto.
 *
 * - `jobUrl`: montada com o slug do título (a API não expõe o slug real).
 * - `postedAt`: a API não informa data de publicação; usa `null` para que o
 *   banco/dashboard usem `firstSeenAt`/`createdAt` como referência de novidade.
 * - `matchedKeywords`: preenchido depois pelo analyzer.
 */
export function mapInHireJobToNormalizedJob(
  job: InHireJob,
  context: {
    tenant: string;
    tenantName: string;
    tenantId: string;
    /** Slug da career page específica de onde a vaga veio, se houver. */
    careerPageSlug?: string;
  },
): InHireNormalizedJob {
  const location = job.location?.trim() || 'BR';

  return {
    externalJobId: job.jobId,
    platform: 'INHIRE',
    tenantId: context.tenantId,
    title: job.displayName.trim(),
    company: context.tenantName,
    location: `${location} (Remoto)`,
    jobUrl: buildInHireJobUrl(
      context.tenant,
      job.jobId,
      job.displayName,
      context.careerPageSlug,
    ),
    description: `${job.displayName.trim()} — vaga pública da ${context.tenantName} no InHire (${job.workplaceType || 'Remote'}).`,
    matchedKeywords: [],
    postedAt: null,
  };
}
