/**
 * Adapter de vagas InHire.
 *
 * Diferente do LinkedIn (que tem busca global), aqui a varredura é por tenant:
 * carregamos a lista de empresas que usam InHire, consultamos cada uma na API
 * pública e normalizamos as vagas remotas publicadas. O encaixe com o resto do
 * pipeline é o `JobPlatformAdapter` — o analyzer continua sendo quem decide se
 * a vaga é dev e está no nível desejado.
 */

import { JobPlatformAdapter, NormalizedJob } from "../../../packages/domain/src/job";
import {
  FetchLike,
  InHireTenantConfig,
  discoverTenantSlugs,
  fetchTenantPage,
  loadInHireTenantConfig,
  normalizeTenant,
  runPool,
  slugCandidates,
} from "./inhire-tenant.adapter";
import {
  isPublished,
  isRemoteWorkplace,
  mapInHireJobToNormalizedJob,
} from "../types/inhire-types";
import {
  TenantStore,
  prismaTenantStore,
} from "../database/tenants.repository";
import { INHIRE_SEED_TENANTS } from "../data/inhire-seed-tenants";

export interface InHireAdapterOptions {
  store?: TenantStore;
  config?: Partial<InHireTenantConfig>;
  fetchFn?: FetchLike;
  /** Slugs extras usados como semente (além dos do arquivo de dados). */
  seeds?: string[];
  logger?: (message: string) => void;
}

export interface InHireTenantSummary {
  tenant: string;
  tenantName: string;
  publishedJobs: number;
  remoteJobs: number;
}

export interface InHireStats {
  tenantsKnown: number;
  tenantsDiscovered: number;
  tenantsCollected: number;
  tenantsInvalid: number;
  tenantsWithError: number;
  publishedJobs: number;
  remoteJobs: number;
}

export interface InHireFetchReport {
  jobs: NormalizedJob[];
  tenants: InHireTenantSummary[];
  stats: InHireStats;
}

export class InHireAdapter implements JobPlatformAdapter {
  readonly platformName = "INHIRE";

  private readonly store: TenantStore;
  private readonly config: InHireTenantConfig;
  private readonly fetchFn: FetchLike;
  private readonly seeds: string[];
  private readonly logger: (message: string) => void;

  private lastReport: InHireFetchReport | null = null;

  constructor(options: InHireAdapterOptions = {}) {
    this.config = { ...loadInHireTenantConfig(), ...options.config };
    this.store = options.store ?? prismaTenantStore;
    this.fetchFn = options.fetchFn ?? (fetch as unknown as FetchLike);
    this.seeds = options.seeds ?? INHIRE_SEED_TENANTS;
    this.logger = options.logger ?? ((message) => console.log(message));
  }

  /** Estatísticas da última execução (usado pelo scheduler/CLI). */
  get lastRun(): InHireFetchReport | null {
    return this.lastReport;
  }

  async fetchJobs(_query: {
    keywords: string[];
    location?: string;
  }): Promise<NormalizedJob[]> {
    const report = await this.collect();
    return report.jobs;
  }

  /** Executa semente + descoberta + coleta e devolve o relatório completo. */
  async collect(): Promise<InHireFetchReport> {
    const config = this.config;
    const stats: InHireStats = {
      tenantsKnown: 0,
      tenantsDiscovered: 0,
      tenantsCollected: 0,
      tenantsInvalid: 0,
      tenantsWithError: 0,
      publishedJobs: 0,
      remoteJobs: 0,
    };

    await this.seedTenants();
    stats.tenantsKnown = (await this.store.listKnown()).size;

    if (config.discoveryEnabled) {
      stats.tenantsDiscovered = await this.discoverNewTenants();
      stats.tenantsKnown = (await this.store.listKnown()).size;
    }

    const rows = await this.store.listForCollection(config.maxTenantsPerRun);
    this.logger(
      `[INHIRE] Coletando ${rows.length} tenant(s) de ${stats.tenantsKnown} conhecidos...`,
    );

    const jobs: NormalizedJob[] = [];
    const tenants: InHireTenantSummary[] = [];
    const seen = new Set<string>();

    const results = await runPool(
      rows,
      async (row) => ({
        row,
        page: await fetchTenantPage(row.tenant, config, this.fetchFn),
      }),
      config.concurrency,
    );

    for (const { row, page } of results) {
      if (page.outcome === "VALID") {
        const published = page.jobs.filter(isPublished);
        const remote = published.filter(isRemoteWorkplace);

        stats.tenantsCollected++;
        stats.publishedJobs += published.length;
        stats.remoteJobs += remote.length;
        tenants.push({
          tenant: row.tenant,
          tenantName: page.tenantName || row.tenant,
          publishedJobs: published.length,
          remoteJobs: remote.length,
        });

        for (const job of remote) {
          if (!job.jobId || !job.displayName || seen.has(job.jobId)) continue;
          seen.add(job.jobId);
          jobs.push(
            mapInHireJobToNormalizedJob(job, {
              tenant: row.tenant,
              tenantName: page.tenantName || row.tenant,
              tenantId: row.id,
            }),
          );
        }

        await this.safeStore(() =>
          this.store.saveCollection({
            tenantId: row.id,
            status: "DONE",
            jobsCount: published.length,
          }),
        );
        continue;
      }

      if (page.outcome === "NOT_FOUND") {
        stats.tenantsInvalid++;
        await this.safeStore(() =>
          this.store.saveValidation({
            tenant: row.tenant,
            outcome: "NOT_FOUND",
          }),
        );
        continue;
      }

      stats.tenantsWithError++;
      await this.safeStore(() =>
        this.store.saveCollection({
          tenantId: row.id,
          status: "ERROR",
          jobsCount: 0,
          error: page.error,
        }),
      );
    }

    tenants.sort((a, b) => b.remoteJobs - a.remoteJobs);

    this.logger(
      `[INHIRE] ${stats.tenantsCollected} tenant(s) válidos · ${stats.publishedJobs} vaga(s) publicadas · ` +
        `${stats.remoteJobs} remotas · ${stats.tenantsInvalid} tenant(s) inexistente(s) · ` +
        `${stats.tenantsWithError} erro(s)`,
    );

    const report: InHireFetchReport = { jobs, tenants, stats };
    this.lastReport = report;
    return report;
  }

  private async seedTenants(): Promise<void> {
    const candidates = [
      ...this.seeds,
      ...this.config.seedTenants,
      ...this.config.seedCompanies.flatMap(slugCandidates),
    ]
      .map(normalizeTenant)
      .filter(Boolean);

    const added = await this.safeStore(() => this.store.ensureSeeded(candidates));
    if (added) {
      this.logger(`[INHIRE] ${added} tenant(s) novos adicionados à base local.`);
    }
  }

  private async discoverNewTenants(): Promise<number> {
    if (!this.config.discoveryEnabled) return 0;

    try {
      this.logger("[INHIRE] Descoberta na web aberta (Wayback/urlscan/Common Crawl)...");
      const discovered = await discoverTenantSlugs(this.config, this.fetchFn);
      const known = await this.store.listKnown();
      const fresh = discovered
        .filter((item) => !known.has(item.tenant))
        .slice(0, this.config.maxNewTenantsPerRun);

      this.logger(
        `[INHIRE] ${discovered.length} slug(s) encontrados na web · ${fresh.length} novo(s) para validar`,
      );
      if (fresh.length === 0) return 0;

      await runPool(
        fresh,
        async (item) => {
          const result = await fetchTenantPage(item.tenant, this.config, this.fetchFn);
          await this.safeStore(() =>
            this.store.saveValidation({
              tenant: item.tenant,
              outcome: result.outcome,
              jobsCount: result.jobs.length,
              error: result.error,
              origin: item.origin,
            }),
          );
          return result;
        },
        this.config.concurrency,
      );

      return fresh.length;
    } catch (error) {
      this.logger(`[INHIRE] Descoberta falhou: ${(error as Error).message}`);
      return 0;
    }
  }

  /** Falha de banco não pode derrubar a coleta (a vaga já foi lida da API). */
  private async safeStore<T>(fn: () => Promise<T>): Promise<T | undefined> {
    try {
      return await fn();
    } catch (error) {
      this.logger(`[INHIRE] Erro ao persistir tenant: ${(error as Error).message}`);
      return undefined;
    }
  }
}
