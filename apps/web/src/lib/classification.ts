/**
 * Classificação da vaga (nível, categoria, modelo) — módulo puro.
 *
 * Vagas novas chegam com seniority/category/workModel persistidos pelo
 * worker. Vagas antigas têm essas colunas NULL: derivamos do que já existe
 * (nível no título, prefixo "[Categoria: X]" que o scheduler grava na
 * descrição) sem inventar dado. Sem sinal confiável, retorna null e a UI
 * simplesmente não mostra o badge.
 */

export type Seniority = 'ESTAGIO' | 'TRAINEE' | 'JUNIOR' | 'PLENO';
export type Category = 'FRONTEND' | 'BACKEND' | 'FULLSTACK' | 'MOBILE' | 'GERAL';

export const SENIORITIES: Seniority[] = ['ESTAGIO', 'TRAINEE', 'JUNIOR', 'PLENO'];
export const CATEGORIES: Category[] = ['FRONTEND', 'BACKEND', 'FULLSTACK', 'MOBILE', 'GERAL'];

export const SENIORITY_LABELS: Record<Seniority, string> = {
  ESTAGIO: 'Estágio',
  TRAINEE: 'Trainee',
  JUNIOR: 'Júnior',
  PLENO: 'Pleno',
};

export const CATEGORY_LABELS: Record<Category, string> = {
  FRONTEND: 'Frontend',
  BACKEND: 'Backend',
  FULLSTACK: 'Full Stack',
  MOBILE: 'Mobile',
  GERAL: 'Geral',
};

/** Nome exibido da fonte da vaga. */
export const PLATFORM_LABELS: Record<string, string> = {
  LINKEDIN: 'LinkedIn',
  INHIRE: 'InHire',
  GUPY: 'Gupy',
  GREENHOUSE: 'Greenhouse',
  ASHBY: 'Ashby',
  GITHUB: 'Comunidades GitHub',
};

export const PLATFORMS = Object.keys(PLATFORM_LABELS);

export function platformLabel(platform: string): string {
  return PLATFORM_LABELS[platform] ?? platform;
}

function word(term: string): RegExp {
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`\\b${escaped}\\b`, 'i');
}

/**
 * Nível pelo título, na mesma ordem de precedência do analyzer do worker
 * (pleno antes de júnior: "Júnior/Pleno" conta como pleno).
 */
export function deriveSeniority(title: string): Seniority | null {
  const t = title || '';
  if (['estágio', 'estagio', 'estagiário', 'estagiario', 'intern', 'internship'].some((x) => word(x).test(t))) {
    return 'ESTAGIO';
  }
  if (word('trainee').test(t)) return 'TRAINEE';
  if (['pleno', 'pl', 'mid-level', 'mid level', 'middle', 'ii'].some((x) => word(x).test(t))) {
    return 'PLENO';
  }
  if (['junior', 'júnior', 'jr', 'entry', 'entry-level', 'associate'].some((x) => word(x).test(t))) {
    return 'JUNIOR';
  }
  return null;
}

/** Categoria pelo prefixo que o scheduler grava na descrição, ou pelo título. */
export function deriveCategory(description: string, title = ''): Category | null {
  const prefix = /^\[Categoria:\s*(FRONTEND|BACKEND|FULLSTACK|MOBILE|GERAL)\]/i.exec(
    description || '',
  );
  if (prefix) return prefix[1].toUpperCase() as Category;

  const t = title || '';
  if (word('mobile').test(t)) return 'MOBILE';
  if (['fullstack', 'full-stack', 'full stack'].some((x) => word(x).test(t))) return 'FULLSTACK';
  if (['frontend', 'front-end'].some((x) => word(x).test(t))) return 'FRONTEND';
  if (['backend', 'back-end'].some((x) => word(x).test(t))) return 'BACKEND';
  return null;
}

/** Remove o prefixo técnico "[Categoria: X]" antes de exibir a descrição. */
export function cleanDescription(description: string): string {
  return (description || '').replace(/^\[Categoria:\s*[A-Z]+\]\s*/i, '').trim();
}

export interface JobClassification {
  seniority: Seniority | null;
  category: Category | null;
  workModel: 'REMOTO' | null;
}

/** Classificação final: coluna persistida manda; antiga deriva do texto. */
export function classifyJob(row: {
  title: string;
  description: string;
  seniority?: string | null;
  category?: string | null;
  workModel?: string | null;
}): JobClassification {
  const seniority =
    row.seniority && (SENIORITIES as string[]).includes(row.seniority)
      ? (row.seniority as Seniority)
      : deriveSeniority(row.title);
  const category =
    row.category && (CATEGORIES as string[]).includes(row.category)
      ? (row.category as Category)
      : deriveCategory(row.description, row.title);
  // O catálogo só aprova vaga remota; vaga antiga sem coluna também é remota.
  const workModel = row.workModel === 'REMOTO' || !row.workModel ? 'REMOTO' : null;
  return { seniority, category, workModel };
}
