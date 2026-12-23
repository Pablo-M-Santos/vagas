import { Prisma } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import {
  ACCENT_PAIRS,
  DEFAULT_PAGE_SIZE,
  MAX_FOLD_DEPTH,
  MAX_PAGE_SIZE,
  buildCountSql,
  buildFoldCte,
  buildJobsSql,
  buildJobsWhere,
  categorySql,
  foldChain,
  parseClassificationColumns,
  senioritySql,
  stackPattern,
  parseJobsQuery,
  splitPairs,
} from '../jobs-query';

const parse = (qs: string) => parseJobsQuery(new URLSearchParams(qs));

describe('parseJobsQuery', () => {
  it('usa padrões quando não há params', () => {
    expect(parse('')).toEqual({
      q: undefined,
      company: undefined,
      seniority: undefined,
      platform: undefined,
      category: undefined,
      stack: undefined,
      sort: 'recent',
      page: 1,
      pageSize: DEFAULT_PAGE_SIZE,
      includeOld: false,
    });
  });

  it('cai no padrão quando o sort é inválido', () => {
    expect(parse('sort=drop%20table').sort).toBe('recent');
    expect(parse('sort=title').sort).toBe('title');
    expect(parse('sort=company').sort).toBe('company');
  });

  it('limita page e pageSize', () => {
    expect(parse('page=0').page).toBe(1);
    expect(parse('page=-9').page).toBe(1);
    expect(parse('page=abc').page).toBe(1);
    expect(parse('pageSize=9999').pageSize).toBe(MAX_PAGE_SIZE);
    expect(parse('pageSize=0').pageSize).toBe(1);
    expect(parse('pageSize=abc').pageSize).toBe(DEFAULT_PAGE_SIZE);
  });

  it('lê incluirAntigas somente quando explícito', () => {
    expect(parse('incluirAntigas=1').includeOld).toBe(true);
    expect(parse('incluirAntigas=true').includeOld).toBe(true);
    expect(parse('incluirAntigas=0').includeOld).toBe(false);
    expect(parse('incluirAntigas=sim').includeOld).toBe(false);
  });

  it('lê nível, fonte, categoria e stack válidos', () => {
    const parsed = parse('nivel=PLENO&fonte=GUPY&categoria=BACKEND&stack=java');
    expect(parsed.seniority).toBe('PLENO');
    expect(parsed.platform).toBe('GUPY');
    expect(parsed.category).toBe('BACKEND');
    expect(parsed.stack).toBe('java');
  });

  it('descarta nível, fonte e categoria inválidos', () => {
    const parsed = parse('nivel=SENIOR&fonte=DROP&categoria=GERENTE');
    expect(parsed.seniority).toBeUndefined();
    expect(parsed.platform).toBeUndefined();
    expect(parsed.category).toBeUndefined();
  });

  it('normaliza q e company', () => {
    expect(parse('q=%20%20react%20%20').q).toBe('react');
    expect(parse('company=%20%20').company).toBeUndefined();
  });
});

describe('foldChain / splitPairs', () => {
  it('mantém as duas metades abaixo do limite do SQLite', () => {
    const [first, second] = splitPairs(ACCENT_PAIRS);
    expect(first.length + second.length).toBe(ACCENT_PAIRS.length);
    expect(first.length).toBeLessThanOrEqual(MAX_FOLD_DEPTH);
    expect(second.length).toBeLessThanOrEqual(MAX_FOLD_DEPTH);
  });

  it('gera exatamente um replace por par de acento', () => {
    const chain = foldChain('lower(title)', ACCENT_PAIRS.slice(0, 4));
    expect(chain.match(/replace\(/g)).toHaveLength(4);
    expect(chain).toContain('lower(title)');
  });

  it('contém os acentos do português nos dois casos', () => {
    const flat = ACCENT_PAIRS.flat().join('');
    for (const char of ['á', 'Á', 'ç', 'Ç', 'ê', 'Ê', 'õ', 'Õ']) {
      expect(flat).toContain(char);
    }
  });
});

describe('buildFoldCte', () => {
  it('cria os dois níveis de CTE com a coluna final _f1', () => {
    const sql = buildFoldCte().sql;
    expect(sql).toContain('WITH s0 AS');
    expect(sql).toContain('s1 AS');
    expect(sql).toContain('AS _f0');
    expect(sql).toContain('AS _f1');
    expect(sql).toContain('FROM Job');
    expect(sql).toContain("lower(title || ' ' || company || ' ' || description)");
  });
});

describe('buildJobsWhere', () => {
  const now = new Date('2026-12-17T12:00:00.000Z');

  it('aplica o corte de 7 dias por padrão', () => {
    const where = buildJobsWhere({}, now);
    expect(where.sql).toBe('WHERE COALESCE(postedAt, createdAt) >= ?');
    // 17/12/2026 12:00Z menos 7 dias = 10/12/2026 12:00Z
    expect(where.values).toEqual(['2026-12-10T12:00:00.000Z']);
  });

  it('retorna SQL vazio sem filtros quando incluirAntigas está ligado', () => {
    expect(buildJobsWhere({ includeOld: true }, now).sql).toBe('');
    expect(buildJobsWhere({ includeOld: true }, now).values).toHaveLength(0);
  });

  it('parametiza a busca (nunca interpola o input no SQL)', () => {
    const where = buildJobsWhere({ q: "react' OR 1=1 --", includeOld: true });
    expect(where.sql).toContain('_f1 LIKE ? ESCAPE ?');
    expect(where.sql).not.toContain("react' OR 1=1 --");
    // a entrada é normalizada (lowercase + sem acento) antes de virar pattern
    expect(where.values).toEqual(["%react' or 1=1 --%", '\\']);
  });

  it('normaliza acentos e curingas na busca', () => {
    expect(buildJobsWhere({ q: 'Estágio', includeOld: true }).values[0]).toBe('%estagio%');
    expect(buildJobsWhere({ q: '100%_x', includeOld: true }).values[0]).toBe('%100\\%\\_x%');
  });

  it('filtra por empresa exatamente', () => {
    const where = buildJobsWhere({ company: 'CI&T', includeOld: true });
    expect(where.sql).toBe('WHERE company = ?');
    expect(where.values).toEqual(['CI&T']);
  });

  it('filtra por nível, fonte, categoria e stack parametrizados', () => {
    const where = buildJobsWhere(
      { seniority: 'PLENO', platform: 'GUPY', category: 'BACKEND', stack: 'Java', includeOld: true },
      now,
    );
    expect(where.sql).toContain('COALESCE(seniority, CASE');
    expect(where.sql).toContain('platform = ?');
    expect(where.sql).toContain('COALESCE(category, CASE');
    expect(where.sql).toContain('matchedKeywords');
    expect(where.values).toEqual(['PLENO', 'GUPY', 'BACKEND', '%,java,%', '\\']);
  });

  it('combina busca e empresa com AND', () => {
    const where = buildJobsWhere({ q: 'java', company: 'CI&T', includeOld: true });
    expect(where.sql).toContain(' AND ');
    expect(where.values).toEqual(['% java %', '\\', 'CI&T']);
  });
});

describe('buildJobsSql / buildCountSql', () => {
  it('pagina com LIMIT/OFFSET parametrizados', () => {
    const sql = buildJobsSql({
      q: 'java',
      sort: 'recent',
      page: 3,
      pageSize: 10,
    });
    expect(sql.sql).toContain('LIMIT ? OFFSET ?');
    expect(sql.values.slice(-2)).toEqual([10, 20]);
  });

  it('ordena por empresa sem diferenciar maiúsculas', () => {
    const sql = buildJobsSql({ sort: 'company', page: 1, pageSize: 20 });
    expect(sql.sql).toContain('company COLLATE NOCASE ASC');
  });

  it('ordena por título quando pedido', () => {
    const sql = buildJobsSql({ sort: 'title', page: 1, pageSize: 20 });
    expect(sql.sql).toContain('title COLLATE NOCASE ASC');
  });

  it('sem busca, lê a tabela direto (sem CTE)', () => {
    const sql = buildJobsSql({ sort: 'recent', page: 1, pageSize: 20 });
    expect(sql.sql).not.toContain('WITH s0 AS');
    expect(sql.sql).toContain('FROM Job');
  });

  it('com busca, usa a coluna normalizada', () => {
    const sql = buildJobsSql({ q: 'java', sort: 'recent', page: 1, pageSize: 20 });
    expect(sql.sql).toContain('WITH s0 AS');
    expect(sql.sql).toContain('FROM s1');
  });

  it('conta com os mesmos filtros da listagem', () => {
    const count = buildCountSql({ q: 'java', company: 'CI&T', includeOld: true });
    expect(count.sql).toContain('COUNT(*) AS total');
    expect(count.sql).toContain('replace(_f1');
    expect(count.values).toEqual(['% java %', '\\', 'CI&T']);
  });

  it('contagem padrão também respeita o corte de 7 dias', () => {
    const now = new Date('2026-12-17T12:00:00.000Z');
    const count = buildCountSql({}, now);
    expect(count.sql).toContain('COALESCE(postedAt, createdAt) >= ?');
    expect(count.values).toEqual(['2026-12-10T12:00:00.000Z']);
    expect(buildCountSql({ includeOld: true }, now).values).toHaveLength(0);
  });
});

describe('segurança do SQL', () => {
  it('todo valor de usuário vira parâmetro, não texto', () => {
    const inputs = ['"; DROP TABLE Job; --', "' OR ''='", '%_%', '\\'];
    for (const q of inputs) {
      const sql = buildJobsSql({ q, sort: 'recent', page: 1, pageSize: 10 });
      // o input nunca aparece no texto do SQL — sempre em values
      expect(sql.sql).not.toContain('DROP TABLE');
      expect(sql.sql).not.toContain(q);
      expect(sql.values.length).toBeGreaterThan(0);
    }
  });

  it('a expressão de normalização não recebe input do usuário', () => {
    const cte = buildFoldCte();
    const text = (cte as { sql: string }).sql;
    expect(text).not.toContain('?');
    expect(cte.values).toHaveLength(0);
    expect(Prisma.sql`SELECT 1`.values).toHaveLength(0);
  });
});


describe('colunas de classificação ausentes (produção sem migration)', () => {
  const semColunas = { seniority: false, category: false };
  const now = new Date('2026-12-22T12:00:00.000Z');

  it('sem as colunas, a SQL de nível/área não referencia seniority/category', () => {
    // Reproduz o incidente: com a referência, o SQLite/Turso responde
    // "no such column: seniority" e /api/filters + filtro por nível quebram.
    expect(senioritySql(semColunas)).not.toMatch(/\bseniority\b/);
    expect(categorySql(semColunas)).not.toMatch(/\bcategory\b/);
    expect(senioritySql(semColunas)).toContain("THEN 'PLENO'");
    expect(categorySql(semColunas)).toContain("'[Categoria: BACKEND]%'");
  });

  it('com as colunas, a coluna persistida manda (COALESCE)', () => {
    const comColunas = { seniority: true, category: true };
    expect(senioritySql(comColunas)).toContain('COALESCE(seniority,');
    expect(categorySql(comColunas)).toContain('COALESCE(category,');
  });

  it('buildJobsWhere sem colunas filtra nível/área só por derivação', () => {
    const where = buildJobsWhere(
      { seniority: 'PLENO', category: 'BACKEND', includeOld: true },
      now,
      semColunas,
    );
    expect(where.sql).not.toContain('COALESCE(seniority');
    expect(where.sql).not.toContain('COALESCE(category');
    expect(where.values).toEqual(['PLENO', 'BACKEND']);
  });

  it('parseClassificationColumns lê o pragma_table_info', () => {
    expect(
      parseClassificationColumns([{ name: 'id' }, { name: 'title' }]),
    ).toEqual({ seniority: false, category: false });
    expect(
      parseClassificationColumns([
        { name: 'id' },
        { name: 'seniority' },
        { name: 'category' },
        { name: 'workModel' },
      ]),
    ).toEqual({ seniority: true, category: true });
  });
});

describe('stack com match exato de token', () => {
  it('cerca o token com vírgulas (java não casa javascript)', () => {
    expect(stackPattern('java')).toBe('%,java,%');
    expect(stackPattern('Java')).toBe('%,java,%');
    expect(stackPattern('go')).toBe('%,go,%');
    expect(stackPattern('sql')).toBe('%,sql,%');
    expect(stackPattern('react native')).toBe('%,react native,%');
    expect(stackPattern('c#')).toBe('%,c#,%');
  });

  it('escapa curingas do LIKE', () => {
    expect(stackPattern('100%_x')).toBe('%,100\\%\\_x,%');
  });
});

describe('busca com fronteira de palavra para tecnologia ambígua', () => {
  it('java/go/sql exigem fronteira (não trazem javascript/golang/postgresql)', () => {
    for (const term of ['java', 'go', 'sql']) {
      const where = buildJobsWhere({ q: term, includeOld: true });
      expect(where.values[0]).toBe(`% ${term} %`);
      expect(where.sql).toContain('replace(_f1');
    }
  });

  it('busca livre comum continua substring', () => {
    const where = buildJobsWhere({ q: 'react', includeOld: true });
    expect(where.values[0]).toBe('%react%');
    expect(where.sql).toContain('_f1 LIKE ?');
  });
});
