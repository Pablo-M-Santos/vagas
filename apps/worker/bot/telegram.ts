import { NormalizedJob } from '../../../packages/domain/src/job';
import { SeniorityLevel } from '../analyzer';
import axios from 'axios';
import dotenv from 'dotenv';

dotenv.config();

const token = process.env.TELEGRAM_BOT_TOKEN;
const chatId = process.env.TELEGRAM_CHAT_ID;

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/** Escapa texto dinâmico para o parse_mode HTML do Telegram (evita erro 400). */
export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export type TelegramJob = NormalizedJob & {
  category?: string | null;
  seniority?: SeniorityLevel;
};

const SENIORITY_LABELS: Record<SeniorityLevel, string> = {
  ESTAGIO: '🎓 Estágio',
  TRAINEE: '🌱 Trainee',
  JUNIOR: '🚀 Júnior',
  PLENO: '⚡ Pleno',
};

const SOURCE_LABELS: Record<string, string> = {
  LINKEDIN: 'LinkedIn',
  INHIRE: 'InHire',
  GUPY: 'Gupy',
  GREENHOUSE: 'Greenhouse',
  ASHBY: 'Ashby',
  GITHUB: 'Comunidades GitHub',
};

const CATEGORY_LABELS: Record<string, string> = {
  BACKEND: 'Backend',
  FRONTEND: 'Frontend',
  FULLSTACK: 'Full Stack',
  'FULL-STACK': 'Full Stack',
  MOBILE: 'Mobile',
  DADOS: 'Dados',
  DATA: 'Dados',
  DEVOPS: 'DevOps',
  QA: 'QA',
  TESTES: 'QA',
};

function titleCase(text: string): string {
  return text
    .toLowerCase()
    .split(/[\s_-]+/)
    .filter(Boolean)
    .map(word => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

export function formatCategory(category?: string | null): string | null {
  const normalized = category?.trim().toUpperCase();
  if (!normalized) return null;
  return CATEGORY_LABELS[normalized] ?? titleCase(normalized);
}

/** "publicada hoje/ontem/há N dias" para vagas da janela fresca (até 7 dias). */
export function formatFreshness(
  postedAt?: Date | string | null,
  now: Date = new Date(),
): string | null {
  if (!postedAt) return null;
  const posted = postedAt instanceof Date ? postedAt : new Date(postedAt);
  if (Number.isNaN(posted.getTime())) return null;

  const diffDays = Math.floor((now.getTime() - posted.getTime()) / 86_400_000);
  if (diffDays < 0) return 'publicada hoje';
  if (diffDays === 0) return 'publicada hoje';
  if (diffDays === 1) return 'publicada ontem';
  if (diffDays <= 7) return `publicada há ${diffDays} dias`;
  return null;
}

const HASHTAG_ALIASES: Record<string, string> = {
  'c#': 'CSharp',
  'c++': 'Cpp',
  '.net': 'DotNet',
  'asp.net': 'AspNet',
  'node.js': 'NodeJS',
  nodejs: 'NodeJS',
  node: 'NodeJS',
  'next.js': 'NextJS',
  nextjs: 'NextJS',
  'vue.js': 'VueJS',
  vuejs: 'VueJS',
  'react native': 'ReactNative',
  'spring boot': 'SpringBoot',
  postgresql: 'PostgreSQL',
  postgres: 'PostgreSQL',
  mysql: 'MySQL',
  mongodb: 'MongoDB',
  typescript: 'TypeScript',
  javascript: 'JavaScript',
  nestjs: 'NestJS',
  graphql: 'GraphQL',
  aws: 'AWS',
  sql: 'SQL',
  soql: 'SOQL',
  api: 'API',
  rest: 'REST',
  html: 'HTML',
  css: 'CSS',
  php: 'PHP',
  ios: 'iOS',
  go: 'Go',
  golang: 'Go',
};

function toHashtag(keyword: string): string | null {
  const raw = keyword.trim().toLowerCase();
  if (!raw) return null;
  const alias = HASHTAG_ALIASES[raw];
  if (alias) return `#${alias}`;

  const parts = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  if (parts.length === 0) return null;

  const tag = parts
    .map(part => part.charAt(0).toUpperCase() + part.slice(1))
    .join('');
  // Hashtag do Telegram precisa começar com letra e ter ao menos 2 caracteres.
  if (tag.length < 2 || !/^[A-Za-z]/.test(tag)) return null;
  return `#${tag}`;
}

/** Stack como hashtags clicáveis, sem duplicatas, teto de 6. */
export function formatStackHashtags(
  matchedKeywords: string | string[] | null | undefined,
): string | null {
  const keywords = Array.isArray(matchedKeywords)
    ? matchedKeywords
    : (matchedKeywords ?? '').split(/[,;]/);

  const seen = new Set<string>();
  const tags: string[] = [];
  for (const keyword of keywords) {
    const tag = toHashtag(String(keyword));
    if (!tag) continue;
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    tags.push(tag);
    if (tags.length >= 6) break;
  }
  return tags.length > 0 ? tags.join(' ') : null;
}

/**
 * Local só entra quando informa algo além do selo remoto genérico
 * ("BR (Remoto)", "Remoto", "Brasil"...), que já está nos chips.
 */
export function formatLocation(location?: string | null): string | null {
  const cleaned = location?.replace(/\s+/g, ' ').trim();
  if (!cleaned) return null;
  if (/^(br|brasil|brazil)?\s*\(?\s*(remoto|remote|home\s*office)?\s*\)?$/i.test(cleaned)) {
    return null;
  }
  return cleaned;
}

/**
 * Card da vaga no Telegram: título em destaque, chips compactos
 * (nível · categoria · remoto · frescor), stack em hashtags e fonte no
 * rodapé. O CTA é o botão inline do envio, então o texto fica curto.
 */
export function formatJobMessage(job: TelegramJob, now: Date = new Date()): string {
  const levelBadge = job.seniority ? SENIORITY_LABELS[job.seniority] : '💻 Dev';
  const sourceLabel = SOURCE_LABELS[job.platform] ?? job.platform;
  const category = formatCategory(job.category);
  const freshness = formatFreshness(job.postedAt, now);
  const location = formatLocation(job.location);
  const hashtags = formatStackHashtags(job.matchedKeywords);
  const salary = job.salary?.trim();

  const chips = [
    levelBadge,
    category,
    '🌍 Remoto',
    freshness,
  ].filter(Boolean);

  const lines = [
    `🛰️ <b>${escapeHtml(job.title.replace(/\s+/g, ' ').trim())}</b>`,
    `🏢 ${escapeHtml(job.company)}`,
    chips.join(' · '),
  ];
  if (location) lines.push(`📍 ${escapeHtml(location)}`);
  if (salary) lines.push(`💰 ${escapeHtml(salary)}`);
  if (hashtags) lines.push(hashtags);
  lines.push(`via ${escapeHtml(sourceLabel)} · Dev Scout`);

  return lines.join('\n');
}

// Garante espaçamento mínimo entre envios para nunca tomar erro 429 do Telegram
let lastSentTimestamp = 0;
const MIN_INTERVAL_MS = 3500;

export async function sendJobNotification(job: TelegramJob): Promise<boolean> {
  const levelBadge = job.seniority ? SENIORITY_LABELS[job.seniority] : '💻 Dev';
  const message = formatJobMessage(job);

  if (!token || !chatId) {
    console.log(`[TELEGRAM MOCK] Mensagem gerada:\n${message}`);
    return true;
  }

  // Respeita o intervalo mínimo de 3.5s entre mensagens no grupo
  const now = Date.now();
  const elapsed = now - lastSentTimestamp;
  if (elapsed < MIN_INTERVAL_MS) {
    await sleep(MIN_INTERVAL_MS - elapsed);
  }

  const url = `https://api.telegram.org/bot${token}/sendMessage`;
  const payload = {
    chat_id: chatId,
    text: message,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
    reply_markup: {
      inline_keyboard: [
        [
          { text: '👉 Ver vaga e se candidatar', url: job.jobUrl },
        ],
      ],
    },
  };

  try {
    await axios.post(url, payload, { timeout: 10000 });
    lastSentTimestamp = Date.now();
    console.log(`[TELEGRAM REAL] Vaga enviada (${levelBadge}): ${job.title}`);
    return true;
  } catch (error: any) {
    const responseData = error.response?.data;

    // Se ainda assim tomar 429 (Too Many Requests), aguarda o tempo pedido pelo Telegram e reenvia
    if (responseData?.error_code === 429 && responseData?.parameters?.retry_after) {
      const waitSeconds = Number(responseData.parameters.retry_after) + 1;
      console.warn(`[TELEGRAM RATE LIMIT] Aguardando ${waitSeconds}s para reenviar: ${job.title}`);
      await sleep(waitSeconds * 1000);

      try {
        await axios.post(url, payload, { timeout: 10000 });
        lastSentTimestamp = Date.now();
        console.log(`[TELEGRAM REAL] Vaga reenviada com sucesso após retry: ${job.title}`);
        return true;
      } catch (retryError: any) {
        console.error(`[TELEGRAM ERROR] Falha definitiva no reenvio:`, retryError.response?.data || retryError.message);
        return false;
      }
    }

    console.error(`[TELEGRAM ERROR] Falha ao enviar:`, responseData || error.message);
    return false;
  }
}
