import type { Category, Seniority } from './classification';

/** Vaga exposta para a UI (espelha o model Job do Prisma, com campos derivados). */
export interface JobDTO {
  id: string;
  title: string;
  company: string;
  location: string | null;
  /** Ainda não existe coluna no schema — fica `null` até a Fase 4 (ver FRONTEND.md). */
  salary: string | null;
  jobUrl: string;
  keywords: string[];
  platform: string;
  /** ISO 8601 ou null */
  postedAt: string | null;
  createdAt: string;
  /** Classificação persistida pelo worker ou derivada (vaga antiga). */
  seniority: Seniority | null;
  category: Category | null;
  workModel: 'REMOTO' | null;
}

/** Detalhe da vaga (drawer): card + descrição completa já limpa. */
export interface JobDetailDTO extends JobDTO {
  description: string;
}

export type SortKey = 'recent' | 'company' | 'title';

export interface JobsMeta {
  total: number;
  page: number;
  pageSize: number;
  pages: number;
}

export interface JobsResponse {
  data: JobDTO[];
  meta: JobsMeta;
}

export interface CountOption {
  value: string;
  count: number;
}

export interface FiltersResponse {
  companies: CountOption[];
  platforms: CountOption[];
  seniorities: CountOption[];
  categories: CountOption[];
  keywords: CountOption[];
  total: number;
}

export interface StatsResponse {
  totalJobs: number;
  totalCompanies: number;
  jobsLast7d: number;
  topKeywords: CountOption[];
  lastJobAt: string | null;
}
