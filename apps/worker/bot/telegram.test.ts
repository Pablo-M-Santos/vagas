import {
  formatCategory,
  formatFreshness,
  formatJobMessage,
  formatLocation,
  formatStackHashtags,
  TelegramJob,
} from './telegram';

let failures = 0;
function check(name: string, actual: unknown, expected: unknown) {
  if (actual === expected) {
    console.log(`ok - ${name}`);
  } else {
    failures++;
    console.error(
      `FALHOU - ${name}:\n  esperado: ${String(expected)}\n  veio:     ${String(actual)}`,
    );
  }
}
function checkIncludes(name: string, text: string, fragment: string) {
  check(name, text.includes(fragment), true);
}
function checkExcludes(name: string, text: string, fragment: string) {
  check(name, text.includes(fragment), false);
}

const now = new Date('2026-12-17T16:00:00Z');

const baseJob: TelegramJob = {
  externalJobId: 'soujava/vagas-java#2001',
  platform: 'GITHUB',
  title: 'Desenvolvedor Java Pleno - Spring Boot - operacoes energia',
  company: 'Confidencial (vaga via Sylision)',
  location: 'BR (Remoto)',
  jobUrl: 'https://github.com/soujava/vagas-java/issues/2001',
  description: '...',
  matchedKeywords: ['java', 'spring', 'postgresql'],
  postedAt: new Date('2026-12-16T16:00:00Z'),
  category: 'BACKEND',
  seniority: 'PLENO',
};

// Card completo no novo visual (exemplo real do Pablo).
check(
  'card completo',
  formatJobMessage(baseJob, now),
  [
    '🛰️ <b>Desenvolvedor Java Pleno - Spring Boot - operacoes energia</b>',
    '🏢 Confidencial (vaga via Sylision)',
    '⚡ Pleno · Backend · 🌍 Remoto · publicada ontem',
    '#Java #Spring #PostgreSQL',
    'via Comunidades GitHub · Dev Scout',
  ].join('\n'),
);

// Escape de HTML em título/empresa/local/salário.
const evil = formatJobMessage(
  {
    ...baseJob,
    title: 'Dev <script>alert(1)</script> & Cia',
    company: 'A&B <Ltda>',
    location: 'São Paulo <SP>',
    salary: 'R$ 5.000 < CLT',
  },
  now,
);
checkIncludes('escapa título', evil, 'Dev &lt;script&gt;alert(1)&lt;/script&gt; &amp; Cia');
checkIncludes('escapa empresa', evil, 'A&amp;B &lt;Ltda&gt;');
checkIncludes('escapa local', evil, '📍 São Paulo &lt;SP&gt;');
checkIncludes('escapa salário', evil, '💰 R$ 5.000 &lt; CLT');
checkExcludes('sem HTML cru do título', evil, '<script>');

// Salário só quando existe.
checkExcludes('sem salário não mostra linha', formatJobMessage(baseJob, now), '💰');
checkExcludes(
  'salário null não mostra linha',
  formatJobMessage({ ...baseJob, salary: null }, now),
  '💰',
);
checkIncludes(
  'com salário mostra linha',
  formatJobMessage({ ...baseJob, salary: 'R$ 6.000 - R$ 8.000' }, now),
  '💰 R$ 6.000 - R$ 8.000',
);

// Frescor: hoje/ontem/3 dias/sem data/antiga/inválida.
check('frescor hoje', formatFreshness(new Date('2026-12-17T09:00:00Z'), now), 'publicada hoje');
check('frescor ontem', formatFreshness(new Date('2026-12-16T16:00:00Z'), now), 'publicada ontem');
check('frescor 3 dias', formatFreshness(new Date('2026-12-14T16:00:00Z'), now), 'publicada há 3 dias');
check('frescor 7 dias', formatFreshness(new Date('2026-12-10T16:00:00Z'), now), 'publicada há 7 dias');
check('frescor sem data', formatFreshness(null, now), null);
check('frescor antiga omite', formatFreshness(new Date('2026-11-01T16:00:00Z'), now), null);
check('frescor inválida omite', formatFreshness('não é data', now), null);
checkExcludes(
  'card sem data não mostra frescor',
  formatJobMessage({ ...baseJob, postedAt: null }, now),
  'publicada',
);

// Stack: hashtags, duplicatas, inválidas, teto de 6, string separada por vírgula.
check(
  'hashtags básicas',
  formatStackHashtags(['java', 'spring', 'postgresql']),
  '#Java #Spring #PostgreSQL',
);
check(
  'hashtags sem duplicata (caixa/postgres)',
  formatStackHashtags(['Java', 'java', 'postgres', 'PostgreSQL']),
  '#Java #PostgreSQL',
);
check(
  'hashtags sanitiza ponto e símbolo',
  formatStackHashtags(['node.js', 'c#', '.net', 'react native', 'spring boot']),
  '#NodeJS #CSharp #DotNet #ReactNative #SpringBoot',
);
check(
  'hashtags omite inválida',
  formatStackHashtags(['', '!!!', '123', 'a', 'python']),
  '#Python',
);
check(
  'hashtags teto de 6',
  formatStackHashtags(['java', 'python', 'react', 'angular', 'vue', 'docker', 'aws', 'sql']),
  '#Java #Python #React #Angular #Vue #Docker',
);
check('hashtags de string', formatStackHashtags('java, spring; postgresql'), '#Java #Spring #PostgreSQL');
check('hashtags vazia', formatStackHashtags([]), null);
check('hashtags null', formatStackHashtags(null), null);

// Local genérico some; local informativo fica.
check('local BR (Remoto) omite', formatLocation('BR (Remoto)'), null);
check('local Remoto omite', formatLocation('Remoto'), null);
check('local Brasil omite', formatLocation('Brasil'), null);
check('local vazio omite', formatLocation(''), null);
check('local cidade fica', formatLocation('Fortaleza, CE (Remoto)'), 'Fortaleza, CE (Remoto)');

// Categoria legível.
check('categoria BACKEND', formatCategory('BACKEND'), 'Backend');
check('categoria FULLSTACK', formatCategory('FULLSTACK'), 'Full Stack');
check('categoria desconhecida title-case', formatCategory('ENGENHARIA_DE_DADOS'), 'Engenharia De Dados');
check('categoria ausente', formatCategory(undefined), null);

// Rótulo de cada fonte.
const sourceCases: Array<[TelegramJob['platform'], string]> = [
  ['LINKEDIN', 'via LinkedIn · Dev Scout'],
  ['INHIRE', 'via InHire · Dev Scout'],
  ['GUPY', 'via Gupy · Dev Scout'],
  ['GREENHOUSE', 'via Greenhouse · Dev Scout'],
  ['ASHBY', 'via Ashby · Dev Scout'],
  ['GITHUB', 'via Comunidades GitHub · Dev Scout'],
];
for (const [platform, expected] of sourceCases) {
  checkIncludes(
    `fonte ${platform}`,
    formatJobMessage({ ...baseJob, platform }, now),
    expected,
  );
}

// Sem senioridade/categoria/stack: card continua curto e legível.
check(
  'card mínimo',
  formatJobMessage(
    { ...baseJob, seniority: undefined, category: undefined, matchedKeywords: [], postedAt: null },
    now,
  ),
  [
    '🛰️ <b>Desenvolvedor Java Pleno - Spring Boot - operacoes energia</b>',
    '🏢 Confidencial (vaga via Sylision)',
    '💻 Dev · 🌍 Remoto',
    'via Comunidades GitHub · Dev Scout',
  ].join('\n'),
);

if (failures > 0) {
  console.error(`\n${failures} teste(s) falharam`);
  process.exit(1);
}
console.log('\nTodos os testes do card do Telegram passaram');
