export type JobPlatform = 'LINKEDIN' | 'INHIRE' | 'GUPY' | 'GREENHOUSE' | 'ASHBY' | 'GITHUB';

export interface NormalizedJob {
  externalJobId: string;
  platform: JobPlatform;
  title: string;
  company: string;
  location?: string | null;
  jobUrl: string;
  description: string;
  matchedKeywords: string | string[];
  postedAt?: Date | null;
  /** Salário/faixa quando a fonte informa (texto livre); ausente/null na maioria. */
  salary?: string | null;
  /** Tenant InHire que publicou a vaga (null/ausente para LinkedIn e demais fontes). */
  tenantId?: string | null;
  /** Classificação do analyzer, persistida para filtros/badges do catálogo. */
  seniority?: 'ESTAGIO' | 'TRAINEE' | 'JUNIOR' | 'PLENO' | null;
  category?: 'FRONTEND' | 'BACKEND' | 'FULLSTACK' | 'MOBILE' | 'GERAL' | null;
  workModel?: 'REMOTO' | null;
}

export interface JobPlatformAdapter {
  readonly platformName: string;
  fetchJobs(query: { keywords: string[]; location?: string }): Promise<NormalizedJob[]>;
}
