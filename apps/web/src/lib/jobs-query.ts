import { Prisma } from '@prisma/client';
import { prisma } from './db';
import { escapeLike, foldAccents, jobAgeCutoffIso, parseKeywords, toIso } from './format';
import {
  DEFAULT_PAGE_SIZE,
  MAX_JOB_AGE_DAYS,
  MAX_PAGE_SIZE,
  SORT_KEYS,
  parseJobsQuery,
  type JobsQueryInput,
} from './filters';
import type {
  CountOption,
  FiltersResponse,
  JobDTO,
  JobDetailDTO,
  SortKey,
  StatsResponse,
} from './types';
import {
  CATEGORIES,
  PLATFORMS,
  SENIORITIES,
  classifyJob,
  cleanDescription,
  isSyntheticDescription,
  visibleStackLabels,
} from './classification';

// Reexporta para a API e os testes continuarem importando daqui.
export { DEFAULT_PAGE_SIZE, MAX_JOB_AGE_DAYS, MAX_PAGE_SIZE, SORT_KEYS, parseJobsQuery };
export type { JobsQueryInput };/* ------------------------------------------------------------------ *
 * Busca sem acento (puro — coberto pelos testes)
 *
 * O SQLite só faz case-insensitive em ASCII, então a coluna precisa ser
 * "normalizada" (lower + remoção de acentos via replace) antes do LIKE.
 * O parser do SQLite estoura com mais de ~25 `replace` aninhados, por isso
 * a cadeia é dividida em dois níveis usando CTEs (s0 -> s1).
 * ------------------------------------------------------------------ */

/** Pares [acento, substituto] — minúsculas e maiúsculas. */
export const ACCENT_PAIRS: Array<[string, string]> = [
  ['á', 'a'], ['à', 'a'], ['ã', 'a'], ['â', 'a'], ['ä', 'a'],
  ['é', 'e'], ['è', 'e'], ['ê', 'e'], ['ë', 'e'],
  ['í', 'i'], ['ì', 'i'], ['î', 'i'], ['ï', 'i'],
  ['ó', 'o'], ['ò', 'o'], ['õ', 'o'], ['ô', 'o'], ['ö', 'o'],
  ['ú', 'u'], ['ù', 'u'], ['û', 'u'], ['ü', 'u'],
  ['ç', 'c'], ['ñ', 'n'],
  ['Á', 'a'], ['À', 'a'], ['Ã', 'a'], ['Â', 'a'], ['Ä', 'a'],
  ['É', 'e'], ['È', 'e'], ['Ê', 'e'], ['Ë', 'e'],
  ['Í', 'i'], ['Ì', 'i'], ['Î', 'i'], ['Ï', 'i'],
  ['Ó', 'o'], ['Ò', 'o'], ['Õ', 'o'], ['Ô', 'o'], ['Ö', 'o'],
  ['Ú', 'u'], ['Ù', 'u'], ['Û', 'u'], ['Ü', 'u'],
  ['Ç', 'c'], ['Ñ', 'n'],
];

/** Teto empiricamente testado no SQLite embutido do Prisma: 25 ok, 30 falha. */
export const MAX_FOLD_DEPTH = 25;

/** Campo pesquisável: título + empresa + descrição, já em minúsculas. */
export const FOLD_SOURCE = `lower(title || ' ' || company || ' ' || description)`;

/** Cadeia de `replace()` — só texto fixo (nomes de coluna/constantes), nunca input do usuário. */
export function foldChain(expression: string, pairs: Array<[string, string]>): string {
  return pairs.reduce((acc, [from, to]) => `replace(${acc},'${from}','${to}')`, expression);
}

export function splitPairs(
  pairs: Array<[string, string]>,
): [Array<[string, string]>, Array<[string, string]>] {
  const half = Math.ceil(pairs.length / 2);
  return [pairs.slice(0, half), pairs.slice(half)];
}

/** CTE de normalização: `s0._f0` (passe 1) -> `s1._f1` (passe 2). */
export function buildFoldCte(): Prisma.Sql {
  const [first, second] = splitPairs(ACCENT_PAIRS);

  return Prisma.sql`WITH s0 AS (
    SELECT *, ${Prisma.raw(foldChain(FOLD_SOURCE, first))} AS _f0
    FROM Job
  ), s1 AS (
    SELECT *, ${Prisma.raw(foldChain('_f0', second))} AS _f1
    FROM s0
  )`;
}

/**
 * De onde a query lê: com `q` usamos a coluna normalizada (s1);
 * sem `q` lemos a tabela direto, sem pagar o custo da normalização.
 */
export function buildSource(normalize: boolean): Prisma.Sql {
  return normalize
    ? Prisma.sql`${buildFoldCte()} SELECT * FROM s1`
    : Prisma.sql`SELECT * FROM Job`;
}

/** Mesma lógica de `buildSource`, só que já com o `COUNT(*)` no SELECT. */
export function buildCountSource(normalize: boolean): Prisma.Sql {
  return normalize
    ? Prisma.sql`${buildFoldCte()} SELECT COUNT(*) AS total FROM s1`
    : Prisma.sql`SELECT COUNT(*) AS total FROM Job`;
}

const SORT_SQL: Record<SortKey, Prisma.Sql> = {
  recent: Prisma.sql`COALESCE(postedAt, createdAt) DESC, id DESC`,
  company: Prisma.sql`company COLLATE NOCASE ASC, COALESCE(postedAt, createdAt) DESC`,
  title: Prisma.sql`title COLLATE NOCASE ASC, id DESC`,
};

/**
 * Monta o WHERE dinâmico. Valores entram sempre como parâmetros (?),
 * nunca interpolados no texto do SQL.
 */
/**
 * Classificação efetiva no SQL: coluna persistida quando existe; vaga antiga
 * (NULL) deriva do título/prefixo da descrição, na mesma precedência do
 * analyzer. Texto fixo, sem input do usuário.
 *
 * ATENÇÃO (incidente 22/12/2026): em produção a migration
 * 20261218_job_classification nunca foi aplicada ao Turso (o workflow do
 * worker só roda `prisma generate`, não `db push`), então as colunas
 * seniority/category NÃO existem lá. Referenciá-las quebrava /api/filters
 * e qualquer filtro por nível/área com "no such column", enquanto a
 * listagem sem filtro (SELECT *) funcionava. Por isso a existência das
 * colunas é detectada (pragma_table_info) e, sem elas, a classificação é
 * derivada do título/prefixo — o mesmo fallback que o badge já usa.
 * Aplicar a migration continua sendo o conserto definitivo (o worker
 * também grava nessas colunas); a web não pode ficar refém disso.
 */
export const SENIORITY_DERIVED_SQL = `CASE
  WHEN lower(title) LIKE '%estag%' OR lower(title) LIKE '%estág%' OR lower(title) LIKE '%intern%' THEN 'ESTAGIO'
  WHEN lower(title) LIKE '%trainee%' THEN 'TRAINEE'
  WHEN lower(title) LIKE '%pleno%' OR lower(title) LIKE '% pl %' OR lower(title) LIKE '%pl -%' OR lower(title) LIKE '%mid%' THEN 'PLENO'
  WHEN lower(title) LIKE '%junior%' OR lower(title) LIKE '%júnior%' OR lower(title) LIKE '% jr%' OR lower(title) LIKE '%entry%' THEN 'JUNIOR'
END`;

export const CATEGORY_DERIVED_SQL = `CASE
  WHEN description LIKE '[Categoria: FRONTEND]%' THEN 'FRONTEND'
  WHEN description LIKE '[Categoria: BACKEND]%' THEN 'BACKEND'
  WHEN description LIKE '[Categoria: FULLSTACK]%' THEN 'FULLSTACK'
  WHEN description LIKE '[Categoria: MOBILE]%' THEN 'MOBILE'
  WHEN description LIKE '[Categoria: GERAL]%' THEN 'GERAL'
  WHEN lower(title) LIKE '%mobile%' THEN 'MOBILE'
  WHEN lower(title) LIKE '%fullstack%' OR lower(title) LIKE '%full-stack%' OR lower(title) LIKE '%full stack%' THEN 'FULLSTACK'
  WHEN lower(title) LIKE '%frontend%' OR lower(title) LIKE '%front-end%' THEN 'FRONTEND'
  WHEN lower(title) LIKE '%backend%' OR lower(title) LIKE '%back-end%' THEN 'BACKEND'
END`;

export interface ClassificationColumns {
  seniority: boolean;
  category: boolean;
}

/** Padrão otimista (schema completo); a detecção em runtime corrige. */
export const CLASSIFICATION_COLUMNS_PRESENT: ClassificationColumns = {
  seniority: true,
  category: true,
};

export function senioritySql(columns: ClassificationColumns): string {
  return columns.seniority
    ? `COALESCE(seniority, ${SENIORITY_DERIVED_SQL})`
    : SENIORITY_DERIVED_SQL;
}

export function categorySql(columns: ClassificationColumns): string {
  return columns.category
    ? `COALESCE(category, ${CATEGORY_DERIVED_SQL})`
    : CATEGORY_DERIVED_SQL;
}

/** Compatibilidade: expressão com as colunas persistidas. */
export const SENIORITY_SQL = senioritySql(CLASSIFICATION_COLUMNS_PRESENT);
export const CATEGORY_SQL = categorySql(CLASSIFICATION_COLUMNS_PRESENT);

/** Lê o resultado de pragma_table_info('Job') (puro, testável). */
export function parseClassificationColumns(
  rows: Array<{ name: string }>,
): ClassificationColumns {
  const names = new Set(rows.map((row) => row.name));
  return { seniority: names.has('seniority'), category: names.has('category') };
}

let classificationColumnsCache: {
  promise: Promise<ClassificationColumns>;
  detectedAt: number;
} | null = null;

/** Re-detecta a cada 5 min: aplicar a migration não exige redeploy. */
const CLASSIFICATION_COLUMNS_TTL_MS = 5 * 60 * 1000;

/**
 * Detecta (uma vez por processo) se as colunas de classificação existem
 * no banco conectado. Se a detecção falhar, assume que não existem: o
 * caminho derivado funciona nos dois schemas, o outro quebra sem coluna.
 */
export function detectClassificationColumns(): Promise<ClassificationColumns> {
  if (
    classificationColumnsCache &&
    Date.now() - classificationColumnsCache.detectedAt < CLASSIFICATION_COLUMNS_TTL_MS
  ) {
    return classificationColumnsCache.promise;
  }
  const promise = prisma
    .$queryRaw<Array<{ name: string }>>(
      Prisma.sql`SELECT name FROM pragma_table_info('Job')`,
    )
    .then((rows) => {
      const columns = parseClassificationColumns(rows);
      if (!columns.seniority || !columns.category) {
        console.warn(
          '[jobs-query] colunas de classificação ausentes no banco; ' +
            'usando derivação por título/prefixo. Aplique a migration ' +
            '20261218_job_classification para o conserto definitivo.',
        );
      }
      return columns;
    })
    .catch((error: unknown) => {
      console.error('[jobs-query] falha ao detectar colunas; usando derivação', error);
      return { seniority: false, category: false };
    });
  classificationColumnsCache = { promise, detectedAt: Date.now() };
  return promise;
}

/**
 * Match exato de token no CSV de matchedKeywords ("java, spring"):
 * normaliza os espaços ao redor das vírgulas e cerca com vírgulas, para
 * stack=java não casar javascript, go não casar golang/mongodb e sql
 * não casar postgresql. Keywords com espaço ("react native") funcionam.
 */
export const STACK_SQL =
  "',' || replace(replace(lower(matchedKeywords), ' ,', ','), ', ', ',') || ','";

export function stackPattern(stack: string): string {
  return `%,${escapeLike(stack.trim().toLowerCase())},%`;
}

/**
 * Termos de busca que são substring de outra tecnologia: buscar "java"
 * não pode trazer vaga só de JavaScript (idem go/golang, sql/postgresql).
 * Para esses, a busca exige fronteira de palavra; busca livre comum
 * continua substring, como antes.
 */
export const WORD_BOUNDARY_SEARCH_TERMS = new Set(['java', 'go', 'sql']);

/** _f1 com pontuação virando espaço, cercado de espaços p/ fronteira. */
export const SEARCH_BOUNDARY_SQL =
  "' ' || replace(replace(replace(replace(replace(replace(replace(_f1, ',', ' '), '.', ' '), ';', ' '), ':', ' '), '(', ' '), ')', ' '), '/', ' ') || ' '";

type WhereInput = Pick<
  JobsQueryInput,
  'q' | 'company' | 'seniority' | 'platform' | 'category' | 'stack' | 'includeOld'
>;

export function buildJobsWhere(
  input: WhereInput,
  now: Date = new Date(),
  columns: ClassificationColumns = CLASSIFICATION_COLUMNS_PRESENT,
): Prisma.Sql {
  const conditions: Prisma.Sql[] = [];

  // Expiração visual: sem incluirAntigas, só vagas dentro do corte de idade
  // (mesma data de referência da ordenação "recent").
  if (!input.includeOld) {
    conditions.push(
      Prisma.sql`COALESCE(postedAt, createdAt) >= ${jobAgeCutoffIso(now, MAX_JOB_AGE_DAYS)}`,
    );
  }

  if (input.q) {
    const folded = foldAccents(input.q);
    if (WORD_BOUNDARY_SEARCH_TERMS.has(folded)) {
      const pattern = `% ${escapeLike(folded)} %`;
      conditions.push(
        Prisma.sql`${Prisma.raw(SEARCH_BOUNDARY_SQL)} LIKE ${pattern} ESCAPE ${'\\'}`,
      );
    } else {
      const pattern = `%${escapeLike(folded)}%`;
      // ESCAPE como parâmetro: o SQLite exige uma string de exatamente 1 caractere.
      conditions.push(Prisma.sql`_f1 LIKE ${pattern} ESCAPE ${'\\'}`);
    }
  }

  if (input.company) {
    conditions.push(Prisma.sql`company = ${input.company}`);
  }

  if (input.seniority) {
    conditions.push(Prisma.sql`${Prisma.raw(senioritySql(columns))} = ${input.seniority}`);
  }

  if (input.platform) {
    conditions.push(Prisma.sql`platform = ${input.platform}`);
  }

  if (input.category) {
    conditions.push(Prisma.sql`${Prisma.raw(categorySql(columns))} = ${input.category}`);
  }

  if (input.stack) {
    conditions.push(
      Prisma.sql`${Prisma.raw(STACK_SQL)} LIKE ${stackPattern(input.stack)} ESCAPE ${'\\'}`,
    );
  }

  if (conditions.length === 0) return Prisma.empty;
  return Prisma.sql`WHERE ${Prisma.join(conditions, ' AND ')}`;
}

export function buildJobsSql(
  input: JobsQueryInput,
  now: Date = new Date(),
  columns: ClassificationColumns = CLASSIFICATION_COLUMNS_PRESENT,
): Prisma.Sql {
  const where = buildJobsWhere(input, now, columns);
  const offset = (input.page - 1) * input.pageSize;

  return Prisma.sql`${buildSource(Boolean(input.q))}
    ${where}
    ORDER BY ${SORT_SQL[input.sort]}
    LIMIT ${input.pageSize} OFFSET ${offset}
  `;
}

export function buildCountSql(
  input: WhereInput,
  now: Date = new Date(),
  columns: ClassificationColumns = CLASSIFICATION_COLUMNS_PRESENT,
): Prisma.Sql {
  const where = buildJobsWhere(input, now, columns);
  return Prisma.sql`${buildCountSource(Boolean(input.q))} ${where}`;
}

/* ------------------------------------------------------------------ *
 * Consultas (IO)
 * ------------------------------------------------------------------ */

interface JobRow {
  id: string;
  title: string;
  company: string;
  location: string | null;
  jobUrl: string;
  description: string;
  matchedKeywords: string;
  seniority: string | null;
  category: string | null;
  workModel: string | null;
  platform: string;
  postedAt: string | number | null;
  createdAt: string | number;
}

export function mapJobRow(row: JobRow): JobDTO {
  const classification = classifyJob(row);
  return {
    ...classification,
    id: row.id,
    title: row.title,
    company: row.company,
    location: row.location,
    salary: null,
    jobUrl: row.jobUrl,
    keywords: visibleStackLabels(parseKeywords(row.matchedKeywords)),
    platform: row.platform,
    postedAt: toIso(row.postedAt),
    createdAt: toIso(row.createdAt) ?? new Date().toISOString(),
  };
}

export function mapJobDetailRow(row: JobRow): JobDetailDTO {
  // Descrição sintética da fonte (só título+empresa) vira vazia: o drawer
  // mostra "a fonte não trouxe descrição completa" em vez de repetir o título.
  const description = isSyntheticDescription(row.description, row.title, row.company)
    ? ''
    : cleanDescription(row.description);
  return { ...mapJobRow(row), description };
}

/** Detalhe de uma vaga para o drawer (descrição completa, sem prefixo técnico). */
export async function fetchJobById(id: string): Promise<JobDetailDTO | null> {
  const rows = await prisma.$queryRaw<JobRow[]>(
    Prisma.sql`SELECT * FROM Job WHERE id = ${id} LIMIT 1`,
  );
  return rows[0] ? mapJobDetailRow(rows[0]) : null;
}

function toCount(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

export async function fetchJobsPage(input: JobsQueryInput): Promise<{
  jobs: JobDTO[];
  total: number;
  /** Página efetivamente servida (clampada ao total de páginas). */
  page: number;
}> {
  const now = new Date();
  // Só paga a detecção quando o filtro referencia as colunas.
  const columns =
    input.seniority || input.category
      ? await detectClassificationColumns()
      : CLASSIFICATION_COLUMNS_PRESENT;

  const countRows = await prisma.$queryRaw<Array<{ total: unknown }>>(
    buildCountSql(input, now, columns),
  );
  const total = toCount(countRows[0]?.total);
  const pages = Math.max(1, Math.ceil(total / input.pageSize));
  const page = Math.min(input.page, pages);

  const rows = await prisma.$queryRaw<JobRow[]>(
    buildJobsSql({ ...input, page }, now, columns),
  );

  return { jobs: rows.map(mapJobRow), total, page };
}

/**
 * Opções de filtro com contagem, no mesmo corte de idade da listagem:
 * a sidebar nunca promete um filtro cuja única vaga já expirou visualmente.
 */
export async function fetchFilterOptions(includeOld = false): Promise<FiltersResponse> {
  const columns = await detectClassificationColumns();
  const cutoff = jobAgeCutoffIso(new Date(), MAX_JOB_AGE_DAYS);
  const ageWhere = includeOld
    ? Prisma.empty
    : Prisma.sql`WHERE COALESCE(postedAt, createdAt) >= ${cutoff}`;

  const group = (expression: Prisma.Sql) =>
    prisma.$queryRaw<Array<{ value: string; count: unknown }>>(
      Prisma.sql`SELECT ${expression} AS value, COUNT(*) AS count FROM Job ${ageWhere}
        GROUP BY value HAVING value IS NOT NULL
        ORDER BY count DESC, value COLLATE NOCASE ASC`,
    );

  const [companies, platforms, seniorities, categories, keywordRows] = await Promise.all([
    group(Prisma.sql`company`),
    group(Prisma.sql`platform`),
    group(Prisma.raw(senioritySql(columns))),
    group(Prisma.raw(categorySql(columns))),
    prisma.$queryRaw<Array<{ matchedKeywords: string }>>(
      Prisma.sql`SELECT matchedKeywords FROM Job ${ageWhere}`,
    ),
  ]);

  const toOptions = (rows: Array<{ value: string; count: unknown }>): CountOption[] =>
    rows.map((r) => ({ value: r.value, count: toCount(r.count) }));

  const counter = new Map<string, number>();
  for (const row of keywordRows) {
    for (const keyword of parseKeywords(row.matchedKeywords)) {
      const key = keyword.trim().toLowerCase();
      if (!key || key === 'desenvolvimento') continue;
      counter.set(key, (counter.get(key) ?? 0) + 1);
    }
  }
  const keywords: CountOption[] = [...counter.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 16)
    .map(([value, count]) => ({ value, count }));

  // Ordem estável e lógica (não por contagem): nível do menor para o
  // maior, áreas/fontes na ordem conhecida, empresas alfabéticas.
  const byKnownOrder = (options: CountOption[], order: string[]): CountOption[] =>
    [...options].sort((a, b) => {
      const indexA = order.indexOf(a.value);
      const indexB = order.indexOf(b.value);
      if (indexA !== -1 || indexB !== -1) {
        return (indexA === -1 ? order.length : indexA) - (indexB === -1 ? order.length : indexB);
      }
      return a.value.localeCompare(b.value, 'pt-BR');
    });

  const companyOptions = toOptions(companies).sort((a, b) =>
    a.value.localeCompare(b.value, 'pt-BR'),
  );
  return {
    companies: companyOptions,
    platforms: byKnownOrder(toOptions(platforms), PLATFORMS),
    seniorities: byKnownOrder(toOptions(seniorities), SENIORITIES),
    categories: byKnownOrder(toOptions(categories), CATEGORIES),
    keywords,
    total: companyOptions.reduce((sum, c) => sum + c.count, 0),
  };
}

/** Compatibilidade: opções de empresa (usado em testes/rotas antigas). */
export async function fetchCompanyOptions(includeOld = false): Promise<CountOption[]> {
  return (await fetchFilterOptions(includeOld)).companies;
}

export async function fetchStats(): Promise<StatsResponse> {
  const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  // Stats do catálogo ativo: mesmo corte de expiração visual da listagem.
  const cutoff = jobAgeCutoffIso(new Date(), MAX_JOB_AGE_DAYS);

  const [summary, keywordRows, lastJob] = await Promise.all([
    prisma.$queryRaw<Array<{ total: unknown; companies: unknown; recent: unknown }>>(
      Prisma.sql`
        SELECT
          COUNT(*) AS total,
          COUNT(DISTINCT company) AS companies,
          SUM(CASE WHEN createdAt >= ${sevenDaysAgo} THEN 1 ELSE 0 END) AS recent
        FROM Job
        WHERE COALESCE(postedAt, createdAt) >= ${cutoff}
      `,
    ),
    prisma.$queryRaw<Array<{ matchedKeywords: string }>>(
      Prisma.sql`SELECT matchedKeywords FROM Job WHERE COALESCE(postedAt, createdAt) >= ${cutoff}`,
    ),
    prisma.$queryRaw<Array<{ createdAt: string | number }>>(
      Prisma.sql`SELECT createdAt FROM Job ORDER BY createdAt DESC LIMIT 1`,
    ),
  ]);

  const totals = summary[0] ?? { total: 0, companies: 0, recent: 0 };

  const counter = new Map<string, number>();
  for (const row of keywordRows) {
    for (const keyword of parseKeywords(row.matchedKeywords)) {
      const key = keyword.trim();
      if (!key) continue;
      counter.set(key, (counter.get(key) ?? 0) + 1);
    }
  }

  const topKeywords: CountOption[] = [...counter.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 12)
    .map(([value, count]) => ({ value, count }));

  return {
    totalJobs: toCount(totals.total),
    totalCompanies: toCount(totals.companies),
    jobsLast7d: toCount(totals.recent),
    topKeywords,
    lastJobAt: toIso(lastJob[0]?.createdAt ?? null),
  };
}
