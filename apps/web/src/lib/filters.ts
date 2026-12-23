/**
 * Filtros das vagas — módulo puro, seguro para o client (sem Prisma).
 * A API e a UI leem/escrevem os mesmos params, então o estado do filtro
 * vive sempre na URL (/vagas?q=react&company=CI%26T&sort=recent).
 */
import type { SortKey } from './types';
import {
  CATEGORIES,
  CATEGORY_LABELS,
  PLATFORMS,
  SENIORITIES,
  SENIORITY_LABELS,
  platformLabel,
  stackLabel,
  type Category,
  type Seniority,
} from './classification';

export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 50;

/**
 * Expiração visual do catálogo: por padrão só aparecem vagas cuja data de
 * referência (postedAt, ou createdAt quando não há postedAt) tem até 7
 * dias — catálogo sempre com vaga da semana (decisão 17/12/2026; era 45).
 * O registro continua no banco; `incluirAntigas=1` mostra tudo.
 */
export const MAX_JOB_AGE_DAYS = 7;
export const SORT_KEYS: SortKey[] = ['recent', 'company', 'title'];

export interface JobsQueryInput {
  q?: string;
  company?: string;
  /** Nível: ESTAGIO | TRAINEE | JUNIOR | PLENO (param `nivel`). */
  seniority?: Seniority;
  /** Fonte/plataforma (param `fonte`). */
  platform?: string;
  /** Categoria (param `categoria`). */
  category?: Category;
  /** Tecnologia/stack (param `stack`). */
  stack?: string;
  sort: SortKey;
  page: number;
  pageSize: number;
  /** true = inclui vagas além do corte de MAX_JOB_AGE_DAYS. */
  includeOld?: boolean;
}

function toInt(value: string | null, fallback: number): number {
  if (value === null || value.trim() === '') return fallback;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

/** Lê e valida os query params da URL (ou da API). Nunca lança. */
export function parseJobsQuery(params: URLSearchParams): JobsQueryInput {
  const sortRaw = params.get('sort');
  const sort: SortKey =
    sortRaw && (SORT_KEYS as string[]).includes(sortRaw) ? (sortRaw as SortKey) : 'recent';

  const seniorityRaw = params.get('nivel')?.trim().toUpperCase();
  const categoryRaw = params.get('categoria')?.trim().toUpperCase();
  const platformRaw = params.get('fonte')?.trim().toUpperCase();

  return {
    q: params.get('q')?.trim() || undefined,
    company: params.get('company')?.trim() || undefined,
    seniority:
      seniorityRaw && (SENIORITIES as string[]).includes(seniorityRaw)
        ? (seniorityRaw as Seniority)
        : undefined,
    platform: platformRaw && PLATFORMS.includes(platformRaw) ? platformRaw : undefined,
    category:
      categoryRaw && (CATEGORIES as string[]).includes(categoryRaw)
        ? (categoryRaw as Category)
        : undefined,
    stack: params.get('stack')?.trim() || undefined,
    sort,
    page: Math.max(1, toInt(params.get('page'), 1)),
    pageSize: Math.min(
      MAX_PAGE_SIZE,
      Math.max(1, toInt(params.get('pageSize'), DEFAULT_PAGE_SIZE)),
    ),
    includeOld: ['1', 'true'].includes(params.get('incluirAntigas') ?? ''),
  };
}

/**
 * Serializa os filtros para a URL omitindo valores padrão — assim
 * `/vagas` e `/vagas?sort=recent` não viram URLs duplicadas.
 */
export function toSearchParams(filters: JobsQueryInput): URLSearchParams {
  const params = new URLSearchParams();

  if (filters.q) params.set('q', filters.q);
  if (filters.company) params.set('company', filters.company);
  if (filters.seniority) params.set('nivel', filters.seniority);
  if (filters.platform) params.set('fonte', filters.platform);
  if (filters.category) params.set('categoria', filters.category);
  if (filters.stack) params.set('stack', filters.stack);
  if (filters.sort !== 'recent') params.set('sort', filters.sort);
  if (filters.page > 1) params.set('page', String(filters.page));
  if (filters.pageSize !== DEFAULT_PAGE_SIZE) params.set('pageSize', String(filters.pageSize));
  if (filters.includeOld) params.set('incluirAntigas', '1');

  return params;
}

/** Chave de identidade dos filtros (usada como dependência de efeito e para casar com o dado do servidor). */
export function queryKey(filters: JobsQueryInput): string {
  return toSearchParams(filters).toString();
}

/** Lista de filtros ativos (para exibir como chips removíveis). */
export type ActiveFilterKey =
  | 'q'
  | 'company'
  | 'seniority'
  | 'platform'
  | 'category'
  | 'stack'
  | 'sort'
  | 'includeOld';

export function activeFilters(
  filters: JobsQueryInput,
): Array<{ key: ActiveFilterKey; label: string; value: string }> {
  const active: Array<{ key: ActiveFilterKey; label: string; value: string }> = [];

  if (filters.q) active.push({ key: 'q', label: 'Busca', value: filters.q });
  if (filters.seniority) {
    active.push({ key: 'seniority', label: 'Nível', value: SENIORITY_LABELS[filters.seniority] });
  }
  if (filters.category) {
    active.push({ key: 'category', label: 'Área', value: CATEGORY_LABELS[filters.category] });
  }
  if (filters.platform) {
    active.push({ key: 'platform', label: 'Fonte', value: platformLabel(filters.platform) });
  }
  if (filters.stack) active.push({ key: 'stack', label: 'Stack', value: stackLabel(filters.stack) });
  if (filters.company) active.push({ key: 'company', label: 'Empresa', value: filters.company });
  if (filters.sort !== 'recent') active.push({ key: 'sort', label: 'Ordenação', value: filters.sort });
  if (filters.includeOld) {
    active.push({ key: 'includeOld', label: 'Período', value: `mais de ${MAX_JOB_AGE_DAYS} dias` });
  }

  return active;
}
