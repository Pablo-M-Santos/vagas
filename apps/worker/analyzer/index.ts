import { NormalizedJob } from '../../../packages/domain/src/job';
import { LinkedInNativeAdapter } from '../adapters/linkedin-native.adapter'; // ajuste o caminho se necessário

export type SeniorityLevel = 'ESTAGIO' | 'TRAINEE' | 'JUNIOR' | 'PLENO';

/** De onde saiu a senioridade: título (regra) ou descrição (fallback). */
export type SenioritySource = 'TITULO' | 'DESCRICAO';

export interface AnalysisResult {
  approved: boolean;
  reason: string;
  matchedKeywords: string[];
  category: 'FRONTEND' | 'BACKEND' | 'FULLSTACK' | 'MOBILE' | 'GERAL';
  seniority: SeniorityLevel;
  /** Presente quando a senioridade foi identificada (título ou descrição). */
  senioritySource?: SenioritySource;
  isRemote: boolean;
}

function safeRegex(term: string, flags = 'i'): RegExp {
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`\\b${escaped}\\b`, flags);
}

/**
 * Senioridade pela descrição — fallback conservador para quando o título
 * não traz nível (amostra LinkedIn 17/12/2026: "Dotnet Developer" com
 * entry-level na descrição era rejeitado; "Desenvolvedor Full Stack
 * Java/React" pedindo sênior na descrição também caía em
 * SENIORIDADE_NAO_ESPECIFICADA em vez de NIVEL_ACIMA_PLENO).
 *
 * Só sinais explícitos e estreitos contam:
 * - termo de nível em contexto de cargo/perfil ("desenvolvedor pleno",
 *   "nível júnior", "entry-level", "senior full stack"...);
 * - anos de experiência EXIGIDOS ("3 anos de experiência",
 *   "experiência mínima de 2 anos", "2 a 4 anos de experiência"):
 *   <=2 → JUNIOR, 3-5 → PLENO, >5 → acima de pleno.
 *
 * Fora de propósito (falso positivo clássico):
 * - "tempo pleno" / "pleno funcionamento" (não é senioridade);
 * - mentoria de outros ("mentorar desenvolvedores júnior");
 * - idade da empresa ("10 anos de mercado" não é requisito; o padrão
 *   exige "experiência" colado ao número e ignora contexto de mercado).
 *
 * Sem sinal confiável retorna null e a vaga segue rejeitada como antes.
 * A descrição sintética do InHire (título + empresa) não traz sinal novo,
 * então o comportamento InHire não muda.
 */
export type DescriptionSeniority =
  | { kind: 'LEVEL'; level: SeniorityLevel }
  | { kind: 'ABOVE_PLENO' }
  | null;

const LEVEL_RANK: Record<SeniorityLevel, number> = {
  ESTAGIO: 0,
  TRAINEE: 1,
  JUNIOR: 2,
  PLENO: 3,
};

export function detectSeniorityFromDescription(rawDescription: string): DescriptionSeniority {
  // Remove expressões em que "pleno" não é senioridade.
  const description = (rawDescription || '')
    .toLowerCase()
    .replace(/\b(tempo|período|periodo)\s+pleno\b/g, ' ')
    .replace(/\bpleno\s+funcionamento\b/g, ' ');

  if (!description.trim()) return null;

  const roleContext =
    '(?:desenvolvedor|desenvolvedora|developer|dev|engenheiro|engenheira|profissional|perfil|nível|nivel|vaga|posição|posicao|cargo|oportunidade|programa)';

  // 1. Sênior/especialista/liderança como requisito na descrição → fora,
  //    mesmo que outro trecho cite nível menor.
  const abovePlenoPatterns = [
    new RegExp(`\\b${roleContext}\\b[^.\\n]{0,25}\\b(sênior|senior|sr|especialista|specialist|staff|principal)\\b`),
    /\b(sênior|senior)\b[^.\n]{0,20}\b(desenvolvedor|desenvolvedora|developer|full ?stack|backend|frontend|engenheiro|engenheira|engineer)\b/,
    /\b(buscamos|procuramos|perfil|requisito)\b[^.\n]{0,30}\b(tech lead|team lead|líder técnico|lider tecnico)\b/,
    /\b(experiência|experiencia|atuação|atuacao)\b[^.\n]{0,30}\b(liderança técnica|lideranca tecnica|tech lead|team lead)\b/,
  ];
  if (abovePlenoPatterns.some(pattern => pattern.test(description))) {
    return { kind: 'ABOVE_PLENO' };
  }

  // 2. Anos de experiência exigidos (maior valor válido encontrado).
  let requiredYears: number | null = null;
  const yearPatterns = [
    // "2 a 4 anos de experiência" → vale o teto da faixa.
    /(\d{1,2})\s*(?:a|-|–|até|ate)\s*(\d{1,2})\s*\+?\s*anos?\s+(?:de\s+)?(?:experiência|experiencia)/g,
    // "3 anos de experiência" / "3+ anos de experiência"
    /(\d{1,2})\s*\+?\s*anos?\s+(?:de\s+)?(?:experiência|experiencia)/g,
    // "experiência mínima de 2 anos" / "experiência de pelo menos 3 anos"
    /(?:experiência|experiencia)\b[^.\n]{0,30}?(\d{1,2})\s*\+?\s*anos?\b/g,
  ];
  for (const pattern of yearPatterns) {
    for (const match of description.matchAll(pattern)) {
      // Idade/experiência da empresa não é requisito da vaga.
      const around = description.slice(
        Math.max(0, (match.index ?? 0) - 40),
        (match.index ?? 0) + match[0].length + 40,
      );
      if (/\b(mercado|segmento|setor)\b/.test(around)) continue;
      const years = Math.max(...match.slice(1).filter(Boolean).map(Number));
      if (Number.isFinite(years) && (requiredYears === null || years > requiredYears)) {
        requiredYears = years;
      }
    }
  }
  if (requiredYears !== null && requiredYears > 5) {
    return { kind: 'ABOVE_PLENO' };
  }

  // 3. Termo de nível explícito em contexto de cargo/perfil.
  //    Frases de mentoria falam do nível dos OUTROS, não da vaga.
  const ownRoleText = description
    .split(/[.\n;]/)
    .filter(sentence => !/\b(mentoria|mentorar|mentorear|mentor)\b/.test(sentence))
    .join('. ');

  const explicitPatterns: Array<[SeniorityLevel, RegExp[]]> = [
    ['ESTAGIO', [
      new RegExp(`\\b${roleContext}\\b[^.\\n]{0,25}\\b(estágio|estagio|estagiário|estagiario|internship)\\b`),
    ]],
    ['TRAINEE', [
      new RegExp(`\\b${roleContext}\\b[^.\\n]{0,25}\\btrainee\\b`),
    ]],
    ['PLENO', [
      new RegExp(`\\b${roleContext}\\b[^.\\n]{0,25}\\b(pleno|mid-level|mid level|middle)\\b`),
      /\b(pleno|mid-level)\b[^.\n]{0,20}\b(desenvolvedor|desenvolvedora|developer|full ?stack|backend|frontend)\b/,
    ]],
    ['JUNIOR', [
      new RegExp(`\\b${roleContext}\\b[^.\\n]{0,25}\\b(júnior|junior|jr|entry[- ]level)\\b`),
      /\b(júnior|junior)\b[^.\n]{0,20}\b(desenvolvedor|desenvolvedora|developer|full ?stack|backend|frontend)\b/,
      /\bentry[- ]level\b/,
    ]],
  ];

  let explicitLevel: SeniorityLevel | null = null;
  for (const [level, patterns] of explicitPatterns) {
    if (patterns.some(pattern => pattern.test(ownRoleText))) {
      if (explicitLevel === null || LEVEL_RANK[level] > LEVEL_RANK[explicitLevel]) {
        explicitLevel = level;
      }
    }
  }

  const yearsLevel: SeniorityLevel | null =
    requiredYears === null ? null : requiredYears <= 2 ? 'JUNIOR' : 'PLENO';

  // Termo explícito e anos podem coexistir: vale o nível mais alto
  // (ex.: "júnior" no texto mas 4 anos exigidos → PLENO, não JUNIOR).
  const level =
    explicitLevel && yearsLevel
      ? LEVEL_RANK[explicitLevel] >= LEVEL_RANK[yearsLevel]
        ? explicitLevel
        : yearsLevel
      : explicitLevel ?? yearsLevel;

  return level ? { kind: 'LEVEL', level } : null;
}

/** Janela de frescor padrão: só vaga publicada na última semana entra. */
export const DEFAULT_MAX_JOB_AGE_DAYS = 7;

export interface AnalyzeOptions {
  /** Relógio injetável para teste; padrão: agora. */
  now?: Date;
  /** Idade máxima da publicação em dias; padrão DEFAULT_MAX_JOB_AGE_DAYS. */
  maxAgeDays?: number;
}

/**
 * Vaga antiga demais para a janela de frescor? Só bloqueia com data de
 * publicação conhecida e válida: sem postedAt (InHire nem sempre traz)
 * não bloqueia — a coleta a cada 2h + dedup cuidam, e bloquear sem data
 * derrubaria fonte inteira por falta de campo. Data futura passa.
 */
export function isJobTooOld(
  postedAt: Date | string | null | undefined,
  now: Date,
  maxAgeDays: number,
): boolean {
  if (!postedAt) return false;
  const posted = postedAt instanceof Date ? postedAt : new Date(postedAt);
  const postedMs = posted.getTime();
  if (!Number.isFinite(postedMs)) return false;
  return now.getTime() - postedMs > maxAgeDays * 24 * 60 * 60 * 1000;
}

export function analyzeJob(
  job: NormalizedJob,
  keywords: string[],
  options: AnalyzeOptions = {},
): AnalysisResult {
  const title = (job.title || '').toLowerCase();
  const description = (job.description || '').toLowerCase();
  const location = (job.location || '').toLowerCase();
  const company = (job.company || '').toLowerCase();
  const fullContext = `${title} ${description} ${location}`;

  // 0. Janela de frescor (decisão 17/12/2026): vaga com publicação
  //    conhecida há mais de MAX_JOB_AGE_DAYS dias não entra nem é
  //    notificada, em todas as fontes — a estreia da Gupy catalogou
  //    vaga de novembro porque a fonte traz o acervo inteiro. Sem data
  //    conhecida não bloqueia (ver isJobTooOld).
  const maxAgeDays = options.maxAgeDays ?? DEFAULT_MAX_JOB_AGE_DAYS;
  if (isJobTooOld(job.postedAt, options.now ?? new Date(), maxAgeDays)) {
    return { approved: false, reason: 'VAGA_ANTIGA', matchedKeywords: [], category: 'GERAL', seniority: 'JUNIOR', isRemote: true };
  }

  // 1. Blacklist de Empresas
  const isIgnoredCompany = LinkedInNativeAdapter.BLOCKED_COMPANIES.some(
    blocked => company.includes(blocked) || safeRegex(blocked).test(company)
  );

  if (isIgnoredCompany) {
    return { approved: false, reason: 'EMPRESA_BLOQUEADA', matchedKeywords: [], category: 'GERAL', seniority: 'JUNIOR', isRemote: false };
  }

  // 2. Validação de Trabalho Remoto (Rejeita apenas se houver menção explícita a presencial/híbrido)
  const nonRemoteTerms = ['presencial', 'híbrido', 'hibrido', 'on-site', 'onsite', 'hybrid'];
  if (nonRemoteTerms.some(term => safeRegex(term).test(`${title} ${location}`))) {
    return { approved: false, reason: 'PRESENCIAL_OU_HIBRIDO', matchedKeywords: [], category: 'GERAL', seniority: 'JUNIOR', isRemote: false };
  }

  // 3. Bloqueio de Níveis Sênior / Liderança / Especialista
  const blockedHighLevel = [
    'sênior', 'senior', 'sr', 'lead', 'tech lead', 'team lead',
    'architect', 'arquiteto', 'arquiteta', 'manager', 'gerente',
    'coordenador', 'coordenadora', 'especialista', 'specialist', 'principal', 'staff', 'iii', 'iv'
  ];
  if (blockedHighLevel.some(level => safeRegex(level).test(title))) {
    return { approved: false, reason: 'NIVEL_ACIMA_PLENO', matchedKeywords: [], category: 'GERAL', seniority: 'PLENO', isRemote: true };
  }

  // 4. Garante que é uma vaga de Desenvolvimento de Software (evita Suporte N1, Engenharia Elétrica, Alimentos, etc.)
  const nonDevRoles = [
    'suporte', 'support', 'help desk', 'service desk', 'infraestrutura', 'redes',
    'elétrica', 'eletrica', 'mecânica', 'alimentos', 'embalagens', 'marketing',
    'vendas', 'comercial', 'rh', 'recursos humanos', 'financeiro', 'manutenção', 'aprendiz'
  ];
  if (nonDevRoles.some(role => safeRegex(role).test(title))) {
    return { approved: false, reason: 'FORA_AREA_DEV', matchedKeywords: [], category: 'GERAL', seniority: 'JUNIOR', isRemote: true };
  }

  const devRoleIndicators = [
    // 'desenvolvimento': caso real "Desenvolvimento FICO Pleno" (DBC,
    // 17/12/2026) era rejeitado como TITULO_NAO_DEV.
    'desenvolvedor', 'desenvolvedora', 'desenvolvimento', 'developer', 'dev', 'software', 'programador',
    'programadora', 'frontend', 'front-end', 'backend', 'back-end', 'fullstack',
    'full-stack', 'full stack', 'mobile', 'web', 'engenheiro de software', 'software engineer'
  ];
  if (!devRoleIndicators.some(ind => safeRegex(ind).test(title))) {
    return { approved: false, reason: 'TITULO_NAO_DEV', matchedKeywords: [], category: 'GERAL', seniority: 'JUNIOR', isRemote: true };
  }

  // 5. Identificação de Senioridade (Estágio, Trainee, Júnior, Pleno)
  //    O título manda quando traz nível. Sem nível no título, fallback
  //    conservador pela descrição (detectSeniorityFromDescription):
  //    sinal explícito aprova no nível detectado, sênior/>5 anos na
  //    descrição rejeita como NIVEL_ACIMA_PLENO, sem sinal rejeita como antes.
  let seniority: SeniorityLevel | null = null;
  let senioritySource: SenioritySource = 'TITULO';

  if (['estágio', 'estagio', 'estagiário', 'estagiario', 'intern', 'internship'].some(t => safeRegex(t).test(title))) {
    seniority = 'ESTAGIO';
  } else if (['trainee'].some(t => safeRegex(t).test(title))) {
    seniority = 'TRAINEE';
  } else if (['pleno', 'pl', 'mid-level', 'mid level', 'middle', 'ii'].some(t => safeRegex(t).test(title))) {
    seniority = 'PLENO';
  } else if (['junior', 'júnior', 'jr', 'entry', 'entry-level', 'associate'].some(t => safeRegex(t).test(title))) {
    seniority = 'JUNIOR';
  }

  if (!seniority) {
    const fromDescription = detectSeniorityFromDescription(description);
    if (fromDescription?.kind === 'ABOVE_PLENO') {
      return { approved: false, reason: 'NIVEL_ACIMA_PLENO', matchedKeywords: [], category: 'GERAL', seniority: 'PLENO', senioritySource: 'DESCRICAO', isRemote: true };
    }
    if (fromDescription?.kind === 'LEVEL') {
      seniority = fromDescription.level;
      senioritySource = 'DESCRICAO';
    }
  }

  if (!seniority) {
    return { approved: false, reason: 'SENIORIDADE_NAO_ESPECIFICADA', matchedKeywords: [], category: 'GERAL', seniority: 'JUNIOR', isRemote: true };
  }

  // 6. Extração automática de tecnologias (para tags no Telegram e filtros no Site)
  const techDictionary = [
    'react', 'vue', 'angular', 'next.js', 'nuxt', 'typescript', 'javascript', 'tailwind',
    'node.js', 'nodejs', 'java', 'spring', 'python', 'django', 'fastapi', 'c#', '.net',
    'php', 'laravel', 'golang', 'go', 'ruby', 'rails', 'flutter', 'react native',
    'kotlin', 'swift', 'aws', 'docker', 'sql', 'postgresql', 'mongodb'
  ];

  const matchedKeywords = Array.from(
    new Set(techDictionary.filter(tech => safeRegex(tech).test(`${title} ${description}`)))
  );

  // Classificação de Categoria
  const isFront = ['react', 'vue', 'angular', 'next.js', 'nuxt', 'frontend', 'front-end'].some(t => safeRegex(t).test(`${title} ${description}`));
  const isBack = ['node.js', 'nodejs', 'java', 'spring', 'python', 'c#', '.net', 'php', 'golang', 'backend', 'back-end'].some(t => safeRegex(t).test(`${title} ${description}`));
  const isMobile = ['flutter', 'react native', 'kotlin', 'swift', 'android', 'ios', 'mobile'].some(t => safeRegex(t).test(`${title} ${description}`));

  let category: 'FRONTEND' | 'BACKEND' | 'FULLSTACK' | 'MOBILE' | 'GERAL' = 'GERAL';
  if (isMobile) category = 'MOBILE';
  else if ((isFront && isBack) || safeRegex('fullstack').test(title) || safeRegex('full-stack').test(title)) category = 'FULLSTACK';
  else if (isFront) category = 'FRONTEND';
  else if (isBack) category = 'BACKEND';

  console.log(`[ANALYZER] ✅ Aprovada [${seniority} via ${senioritySource} | ${category}]: ${job.title} - ${job.company}`);
  return {
    approved: true,
    // Motivo distinguível para o funil medir quanto o fallback aprova.
    reason: senioritySource === 'DESCRICAO'
      ? 'VAGA_REMOTA_DEV_APROVADA_NIVEL_DESCRICAO'
      : 'VAGA_REMOTA_DEV_APROVADA',
    matchedKeywords: matchedKeywords.length > 0 ? matchedKeywords : ['Desenvolvimento'],
    category,
    seniority,
    senioritySource,
    isRemote: true
  };
}