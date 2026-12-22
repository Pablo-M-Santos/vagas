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
  // Mesmo rótulo no filtro, no chip e no badge do card/drawer.
  GERAL: 'Outras áreas',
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

/** Rótulos legíveis das stacks gravadas em minúsculas em matchedKeywords. */
export const STACK_LABELS: Record<string, string> = {
  react: 'React',
  'react native': 'React Native',
  vue: 'Vue.js',
  'vue.js': 'Vue.js',
  angular: 'Angular',
  angularjs: 'AngularJS',
  'next.js': 'Next.js',
  nuxt: 'Nuxt',
  typescript: 'TypeScript',
  javascript: 'JavaScript',
  tailwind: 'Tailwind CSS',
  'node.js': 'Node.js',
  nodejs: 'Node.js',
  node: 'Node.js',
  java: 'Java',
  spring: 'Spring',
  'spring boot': 'Spring Boot',
  python: 'Python',
  django: 'Django',
  fastapi: 'FastAPI',
  'c#': 'C#',
  '.net': '.NET',
  php: 'PHP',
  laravel: 'Laravel',
  golang: 'Golang',
  go: 'Go',
  ruby: 'Ruby',
  rails: 'Rails',
  flutter: 'Flutter',
  kotlin: 'Kotlin',
  swift: 'Swift',
  aws: 'AWS',
  azure: 'Azure',
  gcp: 'GCP',
  docker: 'Docker',
  kubernetes: 'Kubernetes',
  sql: 'SQL',
  'sql server': 'SQL Server',
  postgresql: 'PostgreSQL',
  postgres: 'PostgreSQL',
  mysql: 'MySQL',
  mongodb: 'MongoDB',
  redis: 'Redis',
  kafka: 'Kafka',
  rabbitmq: 'RabbitMQ',
  graphql: 'GraphQL',
  html: 'HTML',
  css: 'CSS',
  sass: 'Sass',
  git: 'Git',
  github: 'GitHub',
  gitlab: 'GitLab',
  jest: 'Jest',
  cypress: 'Cypress',
  selenium: 'Selenium',
  junit: 'JUnit',
  mockito: 'Mockito',
  express: 'Express',
  nestjs: 'NestJS',
  prisma: 'Prisma',
  rest: 'REST',
};

export function stackLabel(value: string): string {
  const key = (value || '').trim().toLowerCase();
  if (!key) return '';
  return (
    STACK_LABELS[key] ??
    key.replace(/\b[a-z]/g, (letter) => letter.toUpperCase())
  );
}

/**
 * Stacks exibíveis no card/drawer: sem o genérico "Desenvolvimento"
 * (fallback do analyzer, não é tecnologia) e sem duplicatas de rótulo
 * (node.js + nodejs viram um chip só de Node.js).
 */
export function visibleStackLabels(keywords: string[]): string[] {
  const seen = new Set<string>();
  const labels: string[] = [];
  for (const keyword of keywords) {
    const key = keyword.trim().toLowerCase();
    if (!key || key === 'desenvolvimento') continue;
    const label = stackLabel(keyword);
    const dedupeKey = label.toLowerCase();
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    labels.push(label);
  }
  return labels;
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

/* ------------------------------------------------------------------ *
 * Descrição: limpeza e estrutura para exibição
 *
 * As fontes entregam a descrição de jeitos bem diferentes: HTML cru
 * (LinkedIn descriptionHtml), markdown de issue (Comunidades GitHub),
 * bullets com asterisco (Gupy) e texto com blocos colados sem espaço
 * (extração .text() do LinkedIn). A limpeza é só de exibição: o
 * resultado continua texto puro renderizado pelo React — nenhum HTML
 * da fonte é interpretado, então não há superfície de XSS.
 * Títulos de seção são normalizados como linhas "## Título" e bullets
 * como "- item", para parseDescriptionBlocks montar a estrutura.
 * ------------------------------------------------------------------ */

const NAMED_ENTITIES: Record<string, string> = {
  nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'",
  aacute: 'á', agrave: 'à', atilde: 'ã', acirc: 'â', auml: 'ä',
  eacute: 'é', egrave: 'è', ecirc: 'ê', euml: 'ë',
  iacute: 'í', igrave: 'ì', icirc: 'î', iuml: 'ï',
  oacute: 'ó', ograve: 'ò', otilde: 'õ', ocirc: 'ô', ouml: 'ö',
  uacute: 'ú', ugrave: 'ù', ucirc: 'û', uuml: 'ü',
  ccedil: 'ç', ntilde: 'ñ',
  Aacute: 'Á', Agrave: 'À', Atilde: 'Ã', Acirc: 'Â',
  Eacute: 'É', Ecirc: 'Ê', Iacute: 'Í',
  Oacute: 'Ó', Otilde: 'Õ', Ocirc: 'Ô', Uacute: 'Ú', Ccedil: 'Ç',
  hellip: '…', mdash: '—', ndash: '–', bull: '•',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”',
};

function decodeEntities(text: string): string {
  let result = text;
  // Duas passadas para entidades duplamente escapadas (&amp;nbsp;).
  for (let pass = 0; pass < 2; pass += 1) {
    result = result
      .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) =>
        String.fromCodePoint(Number.parseInt(hex, 16)),
      )
      .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number(dec)))
      .replace(/&([A-Za-z]+);/g, (match, name: string) => NAMED_ENTITIES[name] ?? match);
  }
  return result;
}

/** Títulos de seção comuns, para descolar do parágrafo anterior. */
const SECTION_HEADINGS = [
  'Responsabilidades e atribuições',
  'Requisitos e qualificações',
  'Principais responsabilidades',
  'Principais atividades',
  'Responsabilidades',
  'Requisitos',
  'Qualificações',
  'Diferenciais',
  'Benefícios',
  'Atividades',
  'Sobre a vaga',
  'Sobre a empresa',
  'Sobre nós',
  'O que você vai fazer',
  'O que buscamos',
  'O que esperamos',
  'Descrição da vaga',
  'Stack técnica',
  'Stack Técnica',
  'Tecnologias',
  'Como se candidatar',
  'Informações adicionais',
];

/** Marcas em camelCase que a descolagem de palavras não pode quebrar. */
const PROTECTED_WORDS = [
  'JavaScript', 'TypeScript', 'GitHub', 'GitLab', 'LinkedIn', 'DevScout',
  'FullStack', 'FrontEnd', 'BackEnd', 'PostgreSQL', 'MySQL', 'MongoDB',
  'RabbitMQ', 'FastAPI', 'GraphQL', 'AngularJS', 'NestJS', 'iPhone',
  'WhatsApp', 'YouTube', 'PowerPoint', 'WordPress',
];

function protect(text: string, pattern: RegExp, vault: string[]): string {
  return text.replace(pattern, (match) => {
    vault.push(match);
    return `\u0001${vault.length - 1}\u0002`;
  });
}

function unprotect(text: string, vault: string[]): string {
  return text.replace(/\u0001(\d+)\u0002/g, (_, index: string) => vault[Number(index)] ?? '');
}

/**
 * Limpa a descrição para exibição: remove prefixo técnico, HTML e
 * entidades, normaliza markdown (títulos "## ", bullets "- "), descola
 * palavras/frases grudadas na extração e colapsa espaços em excesso.
 */
export function cleanDescription(description: string): string {
  let text = (description || '').replace(/^\[Categoria:\s*[A-Z]+\]\s*/i, '');

  // HTML da fonte -> texto com quebras nos blocos.
  text = text
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<li[^>]*>/gi, '\n- ')
    .replace(/<\/(p|div|section|article|header|footer|ul|ol|table|blockquote|tr)>/gi, '\n\n')
    .replace(/<h[1-6][^>]*>/gi, '\n\n## ')
    .replace(/<\/h[1-6]>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  text = decodeEntities(text);

  // Markdown -> texto estruturado.
  text = text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, (match, label: string, url: string) =>
      label.trim() === url ? url : `${label} (${url})`,
    )
    .replace(/\[([^\]]+)\]\[[^\]]*\]/g, '$1')
    .replace(/^\s*\[[^\]]+\]:\s*https?:\S+\s*$/gm, '')
    .replace(/^(\s*)#{1,6}\s+/gm, '\n\n## ')
    .replace(/^(\s*)>\s?/gm, '$1')
    .replace(/^\s*(-{3,}|\*{3,}|_{3,})\s*$/gm, '')
    .replace(/(\*\*|__)(.+?)\1/g, '$2')
    // Bullets inline com asterisco antes do itálico, senão
    // "* item um * item dois" vira um itálico gigante.
    .replace(/([.!?:;])\s*\*\s+/g, '$1\n- ')
    .replace(/\s+\*\s+(?=[A-ZÁÉÍÓÚÂÊÔÃÕÇ])/g, '\n- ')
    .replace(/(^|[^*])\*([^\*\s][^\*\n]*?[^\*\s])\*(?!\*)/g, '$1$2')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/^(\s*[-*+])\s+\[[ xX]\]\s+/gm, '- ')
    .replace(/^\s*[*+]\s+/gm, '- ')
    .replace(/^\s*•\s+/gm, '- ');

  // Tabelas markdown de template de issue: "| Campo | Valor |".
  text = text
    .split('\n')
    .map((line) => {
      const trimmed = line.trim();
      if (/^\|?[\s:|-]+\|?$/.test(trimmed) && trimmed.includes('-')) return '';
      if (trimmed.startsWith('|') && trimmed.endsWith('|')) {
        return trimmed
          .slice(1, -1)
          .split('|')
          .map((cell) => cell.trim())
          .filter(Boolean)
          .join(' • ');
      }
      return line;
    })
    .join('\n');

  // Protege URLs, e-mails e marcas antes de descolar palavras/frases.
  const vault: string[] = [];
  text = protect(text, /https?:\/\/\S+/g, vault);
  text = protect(text, /[\w.+-]+@[\w-]+\.[\w.]+/g, vault);
  for (const brand of PROTECTED_WORDS) {
    text = protect(text, new RegExp(`\\b${brand}\\b`, 'g'), vault);
  }

  // Títulos de seção colados no parágrafo anterior viram seção própria.
  for (const heading of SECTION_HEADINGS) {
    const escaped = heading.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    text = text.replace(
      new RegExp(`(^|[^\\n])\\s*(${escaped})\\s*:`, 'gi'),
      (_, before: string, title: string) => `${before}\n\n## ${title}\n`,
    );
  }

  // Bullets inline com asterisco ou • (Gupy/LinkedIn colapsados).
  text = text
    .replace(/([.!?:;])\s*\*\s+/g, '$1\n- ')
    .replace(/\s+•\s+/g, '\n- ');

  // Frases e palavras coladas na extração ("negócio.Responsabilidades",
  // "MobileAtuamos", "requisitos;Executar").
  text = text
    .replace(/([a-záéíóúâêôãõç0-9])([.!?;:])([A-ZÁÉÍÓÚÂÊÔÃÕÇ])/g, '$1$2 $3')
    .replace(/;(?=[a-záéíóúâêôãõç])/g, '; ');
  for (let pass = 0; pass < 2; pass += 1) {
    text = text.replace(
      /([a-záéíóúâêôãõç]{2,})([A-ZÁÉÍÓÚÂÊÔÃÕÇ][a-záéíóúâêôãõç]{2,})/g,
      '$1 $2',
    );
  }

  text = unprotect(text, vault);

  return text
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export type DescriptionBlock =
  | { type: 'heading'; text: string }
  | { type: 'paragraph'; text: string }
  | { type: 'list'; items: string[] };

const KNOWN_HEADINGS = new Set(
  SECTION_HEADINGS.map((heading) => heading.toLowerCase()),
);

function isHeadingLine(line: string): string | null {
  const markdown = /^##\s+(.+)$/.exec(line);
  if (markdown) return markdown[1].replace(/:$/, '').trim();
  const withoutColon = line.replace(/:$/, '').trim();
  if (KNOWN_HEADINGS.has(withoutColon.toLowerCase())) return withoutColon;
  // Linha curta terminada em ":" é título de seção na prática das fontes.
  if (line.endsWith(':') && line.length <= 60 && !line.includes('. ')) {
    return withoutColon;
  }
  // Linha curta toda em maiúsculas ("REQUISITOS").
  if (
    line.length >= 3 &&
    line.length <= 50 &&
    line === line.toUpperCase() &&
    /[A-ZÁÉÍÓÚÂÊÔÃÕÇ]/.test(line)
  ) {
    return line.charAt(0) + line.slice(1).toLowerCase();
  }
  return null;
}

/** Estrutura a descrição limpa em títulos, parágrafos e listas. */
export function parseDescriptionBlocks(description: string): DescriptionBlock[] {
  const lines = cleanDescription(description).split('\n');
  const blocks: DescriptionBlock[] = [];
  let paragraph: string[] = [];
  let list: string[] | null = null;

  const flushParagraph = () => {
    if (paragraph.length > 0) {
      blocks.push({ type: 'paragraph', text: paragraph.join('\n') });
      paragraph = [];
    }
  };
  const flushList = () => {
    if (list && list.length > 0) blocks.push({ type: 'list', items: list });
    list = null;
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      flushParagraph();
      flushList();
      continue;
    }
    const heading = isHeadingLine(line);
    if (heading) {
      flushParagraph();
      flushList();
      blocks.push({ type: 'heading', text: heading });
      continue;
    }
    const bullet = /^[-•]\s+(.+)$/.exec(line) ?? /^\d{1,2}[.)]\s+(.+)$/.exec(line);
    if (bullet) {
      flushParagraph();
      list = list ?? [];
      list.push(bullet[1].trim());
      continue;
    }
    flushList();
    paragraph.push(line);
  }
  flushParagraph();
  flushList();
  return blocks;
}

function normalizeForCompare(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * Descrição sintética gerada quando a fonte não traz o texto (ex.: InHire
 * grava "Título — vaga pública da Empresa no InHire (Remote)."). Isso não
 * é descrição: a UI deve dizer que a fonte não trouxe o texto completo
 * em vez de repetir título e empresa como se fosse conteúdo.
 */
export function isSyntheticDescription(
  description: string,
  title: string,
  company: string,
): boolean {
  const cleaned = cleanDescription(description);
  if (!cleaned) return true;
  const normalized = normalizeForCompare(cleaned);
  if (normalized.includes('vaga publica')) return true;

  const normalizedTitle = normalizeForCompare(title);
  const normalizedCompany = normalizeForCompare(company);
  if (normalized === normalizedTitle) return true;
  if (cleaned.length > 220) return false;
  if (!normalized.startsWith(normalizedTitle)) return false;
  const mentionsCompany = normalizedCompany.length > 0 && normalized.includes(normalizedCompany);
  const mentionsRemote = normalized.includes('100 remota') || normalized.includes('vaga remota');
  const hasRealContent =
    /(experiencia|conhecimento|requisitos|responsabilidades|atuacao|desenvolver|beneficios)/.test(
      normalized,
    );
  return (mentionsCompany || mentionsRemote) && !hasRealContent;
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
