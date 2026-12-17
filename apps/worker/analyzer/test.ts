import { analyzeJob } from './index';
import { NormalizedJob } from '../../../packages/domain/src/job';

const job: NormalizedJob = {
    externalJobId: '1',
    platform: 'LINKEDIN',
    title: 'Desenvolvedor Java Júnior',
    company: 'TechCorp',
    jobUrl: 'http://test.com',
    description: 'Vaga para Java Júnior com React.',
    matchedKeywords: []
};

const result = analyzeJob(job, ['Java', 'React']);
console.log('Análise:', result);
if (result.approved) {
    console.log('Teste #5 (Analyzer) aprovado!');
} else {
    process.exit(1);
}

// --- Nível pela descrição quando o título não traz senioridade ---
// Casos da amostra LinkedIn de 17/12/2026 + falsos positivos clássicos.
interface Case {
    name: string;
    title: string;
    company: string;
    platform?: NormalizedJob['platform'];
    description: string;
    approved: boolean;
    seniority?: string;
    reason?: string;
    source?: string;
}

const cases: Case[] = [
    {
        name: 'FCamara: sênior na descrição continua fora',
        title: 'Desenvolvedor Full Stack Java/React',
        company: 'FCamara',
        description: 'Buscamos Senior Full Stack Developer com experiência em Java e React.',
        approved: false,
        reason: 'NIVEL_ACIMA_PLENO',
        source: 'DESCRICAO',
    },
    {
        name: 'Perform: sênior na descrição continua fora',
        title: 'Full Stack Web Developer',
        company: 'Perform',
        description: 'We are looking for a Senior Full Stack Developer to join our team.',
        approved: false,
        reason: 'NIVEL_ACIMA_PLENO',
        source: 'DESCRICAO',
    },
    {
        name: 'HiredBuddy: entry-level na descrição aprova JUNIOR',
        title: 'Dotnet Developer',
        company: 'HiredBuddy',
        description: 'Entry-level .NET developer position, fully remote. Great for junior developers.',
        approved: true,
        seniority: 'JUNIOR',
        reason: 'VAGA_REMOTA_DEV_APROVADA_NIVEL_DESCRICAO',
        source: 'DESCRICAO',
    },
    {
        name: 'Foursys: sem sinal na descrição rejeita como antes',
        title: 'Desenvolvedor Java Backend - REMOTO',
        company: 'Foursys',
        description: 'Atuação com Java, Spring Boot e microsserviços em ambiente remoto.',
        approved: false,
        reason: 'SENIORIDADE_NAO_ESPECIFICADA',
    },
    {
        name: '3 anos de experiência exigidos aprova PLENO',
        title: 'Desenvolvedor Java Backend',
        company: 'TechCorp',
        description: 'Requisitos: 3 anos de experiência com Java e Spring Boot.',
        approved: true,
        seniority: 'PLENO',
        source: 'DESCRICAO',
    },
    {
        name: 'faixa 2 a 4 anos de experiência aprova PLENO (teto)',
        title: 'Desenvolvedor Backend',
        company: 'TechCorp',
        description: 'Experiência de 2 a 4 anos de experiência com APIs REST.',
        approved: true,
        seniority: 'PLENO',
        source: 'DESCRICAO',
    },
    {
        name: 'mais de 5 anos exigidos rejeita acima de pleno',
        title: 'Desenvolvedor Backend',
        company: 'TechCorp',
        description: 'Requisito: 7 anos de experiência em desenvolvimento backend.',
        approved: false,
        reason: 'NIVEL_ACIMA_PLENO',
        source: 'DESCRICAO',
    },
    {
        name: 'idade da empresa não vira requisito',
        title: 'Desenvolvedor Java Backend',
        company: 'TechCorp',
        description: 'Somos uma empresa com 10 anos de mercado e 15 anos de experiência no segmento financeiro. Venha construir APIs Java conosco.',
        approved: false,
        reason: 'SENIORIDADE_NAO_ESPECIFICADA',
    },
    {
        name: 'tempo pleno / pleno funcionamento não é senioridade',
        title: 'Desenvolvedor Frontend',
        company: 'TechCorp',
        description: 'Contratação em tempo pleno para manter o produto em pleno funcionamento.',
        approved: false,
        reason: 'SENIORIDADE_NAO_ESPECIFICADA',
    },
    {
        name: 'mentoria de júnior não é o nível da vaga',
        title: 'Desenvolvedor Backend',
        company: 'TechCorp',
        description: 'Você vai mentorar desenvolvedores júnior do time e revisar código.',
        approved: false,
        reason: 'SENIORIDADE_NAO_ESPECIFICADA',
    },
    {
        name: 'nível pleno explícito na descrição aprova PLENO',
        title: 'Engenheiro de Software Full Stack / Mobile',
        company: 'SODITECH',
        description: 'Buscamos profissional de nível pleno para atuar com React e Node.',
        approved: true,
        seniority: 'PLENO',
        source: 'DESCRICAO',
    },
    {
        name: 'título pleno manda, descrição qualquer não muda',
        title: 'Desenvolvedor Java Pleno',
        company: 'TechCorp',
        description: 'Empresa com 20 anos de mercado. Time sênior e acolhedor.',
        approved: true,
        seniority: 'PLENO',
        reason: 'VAGA_REMOTA_DEV_APROVADA',
        source: 'TITULO',
    },
    {
        name: 'InHire sintética sem nível no título: inalterada',
        title: 'Desenvolvedor Java Backend',
        company: 'FIAP/Alura/PM3',
        platform: 'INHIRE',
        description: 'Desenvolvedor Java Backend — vaga pública da FIAP/Alura/PM3 no InHire (Remote).',
        approved: false,
        reason: 'SENIORIDADE_NAO_ESPECIFICADA',
    },
    {
        name: 'InHire sintética com nível no título: inalterada',
        title: 'Pessoa Desenvolvedora Java Pleno',
        company: 'Alura',
        platform: 'INHIRE',
        description: 'Pessoa Desenvolvedora Java Pleno — vaga pública da Alura no InHire (Remote).',
        approved: true,
        seniority: 'PLENO',
        reason: 'VAGA_REMOTA_DEV_APROVADA',
        source: 'TITULO',
    },
];

let failures = 0;
for (const c of cases) {
    const r = analyzeJob(
        {
            externalJobId: 'test',
            platform: c.platform ?? 'LINKEDIN',
            title: c.title,
            company: c.company,
            location: 'Brasil (Remoto)',
            jobUrl: 'http://test.com',
            description: c.description,
            matchedKeywords: [],
        },
        [],
    );
    const ok =
        r.approved === c.approved &&
        (c.seniority === undefined || r.seniority === c.seniority) &&
        (c.reason === undefined || r.reason === c.reason) &&
        (c.source === undefined || r.senioritySource === c.source);
    console.log(
        `${ok ? '✅' : '❌'} ${c.name} → approved=${r.approved} seniority=${r.seniority} source=${r.senioritySource ?? '-'} reason=${r.reason}`,
    );
    if (!ok) failures++;
}

if (failures > 0) {
    console.error(`\n${failures} caso(s) de nível pela descrição falharam.`);
    process.exit(1);
}
console.log('\nTodos os casos de nível pela descrição passaram.');

// --- Janela de frescor de 7 dias (decisão 17/12/2026) ---
// A estreia da Gupy catalogou vaga publicada em novembro; vaga com
// publicação conhecida há mais de 7 dias não entra, sem data não bloqueia.
const freshnessNow = new Date('2026-12-17T18:00:00.000Z');
const daysAgo = (days: number) => new Date(freshnessNow.getTime() - days * 24 * 60 * 60 * 1000);
const freshBase: NormalizedJob = {
    externalJobId: 'fresh',
    platform: 'GUPY',
    title: 'Desenvolvedor Java Pleno',
    company: 'TechCorp',
    location: 'Remoto',
    jobUrl: 'http://test.com',
    description: 'Vaga remota para desenvolvedor Java pleno.',
    matchedKeywords: [],
};
const freshnessCases: Array<{
    name: string;
    postedAt?: Date | null;
    approved: boolean;
    reason?: string;
}> = [
    { name: 'publicada há 8 dias rejeita VAGA_ANTIGA', postedAt: daysAgo(8), approved: false, reason: 'VAGA_ANTIGA' },
    { name: 'publicada há 40 dias (caso Gupy novembro) rejeita', postedAt: daysAgo(40), approved: false, reason: 'VAGA_ANTIGA' },
    { name: 'publicada há 6 dias aprova', postedAt: daysAgo(6), approved: true },
    { name: 'publicada há exatamente 7 dias aprova', postedAt: daysAgo(7), approved: true },
    { name: 'sem data conhecida não bloqueia por idade', postedAt: null, approved: true },
    { name: 'data inválida não bloqueia por idade', postedAt: new Date('lixo'), approved: true },
];
let freshnessFailures = 0;
for (const c of freshnessCases) {
    const r = analyzeJob({ ...freshBase, postedAt: c.postedAt }, [], { now: freshnessNow });
    const ok = r.approved === c.approved && (c.reason === undefined || r.reason === c.reason);
    console.log(
        `${ok ? '✅' : '❌'} frescor: ${c.name} → approved=${r.approved} reason=${r.reason}`,
    );
    if (!ok) freshnessFailures++;
}
if (freshnessFailures > 0) {
    console.error(`\n${freshnessFailures} caso(s) de janela de frescor falharam.`);
    process.exit(1);
}
console.log('\nTodos os casos de janela de frescor passaram.');
