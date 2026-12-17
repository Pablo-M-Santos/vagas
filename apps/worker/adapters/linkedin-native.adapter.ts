import axios from 'axios';
import * as cheerio from 'cheerio';
import { NormalizedJob, JobPlatformAdapter } from '../../../packages/domain/src/job';

interface LinkedInStats {
  searches: number;
  searchErrors: number;
  retries: number;
  candidates: number;
  discardedOnsite: number;
  discardedCity: number;
  discardedDetailError: number;
  confirmedRemote: number;
}

const ONSITE_TERMS = [
  'presencial',
  'híbrido',
  'hibrido',
  'híbrida',
  'hibrida',
  'on-site',
  'onsite',
  'hybrid',
];

const REMOTE_TERMS = ['remoto', 'remota', 'remote', 'home office', 'home-office'];

/**
 * A vaga é explicitamente presencial/híbrida?
 *
 * A busca já filtra f_WT=2 (remoto) no LinkedIn, então menção solta a
 * "presencial/híbrido" no corpo da descrição NÃO descarta mais: texto
 * institucional do tipo "trabalhamos nos modelos presencial, híbrido e
 * remoto" (casos reais BRQ e Contabilizei, 17/12/2026) derrubava vaga
 * remota de verdade. Só descarta quando:
 *  - título, localização do card ou critérios da vaga indicam
 *    presencial/híbrido; ou
 *  - uma frase da descrição afirma o modelo DESTA vaga como
 *    híbrido/presencial sem mencionar remoto/home office na mesma frase.
 */
export function isExplicitOnsiteOrHybrid(input: {
  title: string;
  location: string;
  criteria: string;
  description: string;
}): boolean {
  const strongText = `${input.title} ${input.location} ${input.criteria}`.toLowerCase();
  if (ONSITE_TERMS.some(term => strongText.includes(term))) {
    return true;
  }

  const explicitModel =
    /(modelo|regime|formato|trabalho|atuação|atuacao|vaga|posição|posicao|100%)[^.!?\n]{0,40}(presencial|híbrido|hibrido|híbrida|hibrida|on-?site|hybrid)/i;
  const onsitePlace =
    /(presencial|híbrido|hibrido|híbrida|hibrida)[^.!?\n]{0,30}(escritório|escritorio|sede|em são paulo|em sao paulo)/i;

  const sentences = input.description.split(/(?<=[.!?])\s+|\n+/);
  for (const sentence of sentences) {
    const lower = sentence.toLowerCase();
    if (!ONSITE_TERMS.some(term => lower.includes(term))) continue;
    // Frase que lista os modelos da empresa (inclui remoto) é texto
    // institucional, não o modelo desta vaga.
    if (REMOTE_TERMS.some(term => lower.includes(term))) continue;
    if (explicitModel.test(sentence) || onsitePlace.test(sentence)) {
      return true;
    }
  }
  return false;
}

export class LinkedInNativeAdapter implements JobPlatformAdapter {
  readonly platformName = 'LINKEDIN';
  private searchKeywords: string[];
  private stats: LinkedInStats = {
    searches: 0,
    searchErrors: 0,
    retries: 0,
    candidates: 0,
    discardedOnsite: 0,
    discardedCity: 0,
    discardedDetailError: 0,
    confirmedRemote: 0,
  };

  public static readonly BLOCKED_COMPANIES = [
    'bairesdev',
    'jobbol',
    'turing',
    'crossover',
    'indi staffing',
    'geekhunter',
    'revelo',
    'workana',
    'act digital',
    'stefanini',
    'randstad',
    'adecco',
    'manpower'
  ];

  constructor() {
    // Termos curtos/stack, um de cada vez (método manual do Pablo:
    // "java", "Junior", "Pl", "Pleno"). Frase completa ("desenvolvedor
    // java pleno") estreita demais e a amostra de vaga fresca de
    // 17/12/2026 mostrou vagas elegíveis fora das 2 páginas buscadas.
    // "pl" sozinho ficou fora: sem validação ao vivo (429 no endpoint
    // guest) o risco de ruído é alto; "java pleno"/"backend pleno"
    // cobrem o mesmo nível com stack. Mantém cobertura estágio→pleno
    // com o mesmo teto de 12 buscas/rodada.
    this.searchKeywords = [
      'java pleno',
      'java junior',
      'desenvolvedor java',
      'backend pleno',
      'backend junior',
      'frontend pleno',
      'frontend junior',
      'fullstack pleno',
      'fullstack junior',
      'desenvolvedor pleno',
      'desenvolvedor junior',
      'estagio desenvolvimento'
    ];
  }

  private sleep(ms: number) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  /**
   * GET com retry/backoff para 429, 5xx e erro de rede/timeout.
   * O LinkedIn responde 429 com frequência para IP de datacenter (GitHub
   * Actions); sem retry, uma única resposta 429 matava a busca inteira.
   * Respeita o header Retry-After quando presente (teto de 30s).
   */
  private async fetchWithRetry(url: string, timeoutMs: number): Promise<any> {
    const maxAttempts = 3;
    let lastError: any;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        return await axios.get(url, {
          headers: {
            'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
            'Accept-Language': 'pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7',
          },
          timeout: timeoutMs,
        });
      } catch (error: any) {
        lastError = error;
        const status = error?.response?.status;
        const retryable = status === 429 || (status >= 500 && status < 600) || !status;
        if (!retryable || attempt === maxAttempts) {
          throw error;
        }

        const retryAfterSeconds = Number(error?.response?.headers?.['retry-after']);
        const backoffMs = Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0
          ? Math.min(retryAfterSeconds * 1000, 30000)
          : 2000 * Math.pow(2, attempt - 1) + Math.floor(Math.random() * 500);

        this.stats.retries++;
        console.warn(
          `[LINKEDIN NATIVO] HTTP ${status || 'rede/timeout'} — retry ${attempt}/${maxAttempts - 1} em ${Math.round(backoffMs / 1000)}s`,
        );
        await this.sleep(backoffMs);
      }
    }

    throw lastError;
  }

  private async fetchJobDetails(
    jobId: string,
    cardTitle: string,
    cardLocation: string
  ): Promise<{ isConfirmedRemote: boolean; description: string; workplaceType: string }> {
    try {
      const detailUrl = `https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/${jobId}`;
      const response = await this.fetchWithRetry(detailUrl, 8000);

      const $ = cheerio.load(response.data);
      const description = $('.show-more-less-html__markup').text().trim() || $('.description__text').text().trim() || '';
      const criteriaText = $('.description__job-criteria-list').text().trim();
      const fullPageText = `${cardTitle} ${cardLocation} ${criteriaText} ${description}`.toLowerCase();

      // 1. Presencial/híbrido explícito (título/local/critérios ou
      // afirmação do modelo desta vaga na descrição). Menção solta no
      // corpo não descarta mais — ver isExplicitOnsiteOrHybrid.
      if (isExplicitOnsiteOrHybrid({
        title: cardTitle,
        location: cardLocation,
        criteria: criteriaText,
        description,
      })) {
        return { isConfirmedRemote: false, description, workplaceType: 'Presencial/Híbrido Detectado' };
      }

      // 2. Se a localização do cartão for estritamente uma cidade (ex: "São Paulo, SP") sem menção a remoto
      const locationLower = cardLocation.toLowerCase();
      const isSpecificCityWithoutRemote = 
        (locationLower.includes(', sp') || locationLower.includes(', rj') || locationLower.includes(', mg') || locationLower.includes(', pr')) &&
        !locationLower.includes('remoto') &&
        !fullPageText.includes('remoto') &&
        !fullPageText.includes('remote') &&
        !fullPageText.includes('home office');

      if (isSpecificCityWithoutRemote) {
        return { isConfirmedRemote: false, description, workplaceType: 'Cidade Presencial sem selo remoto' };
      }

      return {
        isConfirmedRemote: true,
        description,
        workplaceType: 'Remoto Confirmado'
      };
    } catch {
      // Se houver timeout ao buscar detalhes, descartamos por segurança para evitar falsos positivos
      return { isConfirmedRemote: false, description: '', workplaceType: 'Erro/Timeout' };
    }
  }

  async fetchJobs(query: { keywords: string[]; location?: string }): Promise<NormalizedJob[]> {
    console.log(`[LINKEDIN NATIVO] Iniciando raspagem (Janela: 48h | termos curtos/stack | remoto)...`);

    const allJobs: NormalizedJob[] = [];
    const seenIds = new Set<string>();

    const negativeQuery = LinkedInNativeAdapter.BLOCKED_COMPANIES
      .slice(0, 5)
      .map(c => `NOT "${c}"`)
      .join(' ');

    for (const keyword of this.searchKeywords) {
      let validCardsCount = 0;
      let candidatesCount = 0;
      let start = 0;
      // 2 páginas/termo: cada candidato custa ~900ms de sleep + detalhe;
      // uma 3ª página somaria até ~10 detalhes/termo (~2min/rodada no
      // pior caso) sem evidência de ganho — a janela de 48h já concentra
      // vaga fresca nas primeiras páginas.
      const maxPages = 2;
      const fullQuery = `${keyword} ${negativeQuery}`;

      while (start < maxPages * 10) {
        try {
          // sortBy=DD: mais recentes primeiro. Sem isso a ordenação é por
          // relevância e vaga nova fora do topo nunca entra na coleta.
          // f_TPR=r172800 (48h): o worker roda a cada 2h, então janela de
          // 7 dias só empurrava vaga fresca para fora das 2 páginas.
          // Trade-off: se o worker ficar fora por mais de 48h, vagas do
          // período podem escapar.
          const targetUrl = `https://www.linkedin.com/jobs-guest/jobs/api/seeMoreJobPostings/search?keywords=${encodeURIComponent(fullQuery)}&location=Brazil&f_TPR=r172800&f_WT=2&sortBy=DD&start=${start}`;

          this.stats.searches++;
          const response = await this.fetchWithRetry(targetUrl, 10000);

          const $ = cheerio.load(response.data);
          const jobCards = $('li');

          if (jobCards.length === 0) break;

          const candidates: Array<{
            externalJobId: string;
            title: string;
            company: string;
            rawLocation: string;
            cleanUrl: string;
            postedAtText: string;
          }> = [];

          jobCards.each((_, element) => {
            const $card = $(element);

            const company = ($card.find('.base-search-card__subtitle').text().trim() ||
              $card.find('h4').text().trim() || 'Empresa não informada');

            const companyLower = company.toLowerCase();
            if (LinkedInNativeAdapter.BLOCKED_COMPANIES.some(blocked => companyLower.includes(blocked))) {
              return;
            }

            const rawJobUrl = $card.find('a.base-card__full-link').attr('href') || $card.find('a').attr('href') || '';
            const cleanUrl = rawJobUrl.split('?')[0];

            const jobIdMatch = cleanUrl.match(/view\/([0-9]+)/) || cleanUrl.match(/-([0-9]+)$/);
            const externalJobId = jobIdMatch ? jobIdMatch[1] : null;

            if (!externalJobId || seenIds.has(externalJobId)) {
              return;
            }

            const title = $card.find('.base-search-card__title').text().trim() ||
              $card.find('h3').text().trim() || 'Título não informado';

            // Pré-filtro rápido no título antes de gastar requisição na página de detalhe
            const isSeniorOrNonDev = /\b(sênior|senior|sr|lead|architect|arquiteto|manager|gerente|especialista|iii|iv|suporte|elétrica|mecânica|alimentos|embalagens|marketing|vendas)\b/i.test(title);
            if (isSeniorOrNonDev) {
              return;
            }

            const rawLocation = $card.find('.job-search-card__location').text().trim() || 'Brasil';
            const postedAtText = $card.find('time').attr('datetime') || new Date().toISOString();

            seenIds.add(externalJobId);
            candidates.push({ externalJobId, title, company, rawLocation, cleanUrl, postedAtText });
          });

          // Valida a modalidade real na página interna apenas dos candidatos filtrados
          this.stats.candidates += candidates.length;
          candidatesCount += candidates.length;
          for (const candidate of candidates) {
            await this.sleep(900);
            const details = await this.fetchJobDetails(candidate.externalJobId, candidate.title, candidate.rawLocation)

            if (!details.isConfirmedRemote) {
              if (details.workplaceType === 'Erro/Timeout') this.stats.discardedDetailError++;
              else if (details.workplaceType.startsWith('Cidade')) this.stats.discardedCity++;
              else this.stats.discardedOnsite++;
              console.log(`[LINKEDIN NATIVO] Descartada (${details.workplaceType}): ${candidate.title} - ${candidate.company}`);
              continue;
            }
            this.stats.confirmedRemote++;

            validCardsCount++;
            allJobs.push({
              externalJobId: candidate.externalJobId,
              platform: 'LINKEDIN',
              title: candidate.title,
              company: candidate.company,
              location: `${candidate.rawLocation} (Remoto)`,
              jobUrl: candidate.cleanUrl,
              description: details.description || `${candidate.title} - Vaga 100% remota.`,
              matchedKeywords: [],
              postedAt: new Date(candidate.postedAtText),
            });
          }

          start += 10;
          await this.sleep(1200);
        } catch (error: any) {
          this.stats.searchErrors++;
          console.error(`[LINKEDIN NATIVO ERROR] Erro em "${keyword}" (start=${start}) após retries:`, error.message);
          break;
        }
      }

      console.log(`[LINKEDIN NATIVO] Termo "${keyword}": candidatos=${candidatesCount} remotasConfirmadas=${validCardsCount}`);
    }

    console.log(`[LINKEDIN NATIVO] Total final consolidado: ${allJobs.length}`);
    console.log(
      `[LINKEDIN NATIVO] Resumo: buscas=${this.stats.searches} errosDeBusca=${this.stats.searchErrors} ` +
      `retries=${this.stats.retries} candidatos=${this.stats.candidates} ` +
      `descartadas(presencial/híbrido=${this.stats.discardedOnsite} cidade=${this.stats.discardedCity} erroDetalhe=${this.stats.discardedDetailError}) ` +
      `remotasConfirmadas=${this.stats.confirmedRemote}`,
    );
    return allJobs;
  }
}