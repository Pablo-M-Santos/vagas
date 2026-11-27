import { prisma } from "./client";
import {
  InHireCollectionStatus,
  InHireDiscoveryOrigin,
  InHireTenantStatus,
} from "../types/inhire-types";

/** Linha mínima de tenant usada pela coleta. */
export interface TenantRow {
  id: string;
  tenant: string;
  status: string;
  collectionStatus: string;
}

/** Resultado da validação de um slug contra a API pública. */
export interface TenantValidationInput {
  tenant: string;
  outcome: "VALID" | "NOT_FOUND" | "ERROR";
  tenantName?: string;
  jobsCount?: number;
  error?: string;
  /** Origem da descoberta (WAYBACK | URLSCAN | COMMON_CRAWL | API_DIRECT | MANUAL). */
  origin?: string;
}

export interface TenantCollectionInput {
  tenantId: string;
  status: "DONE" | "ERROR";
  jobsCount: number;
  error?: string;
}

export interface TenantStore {
  /** Insere slugs que ainda não existem (idempotente). Devolve quantos entraram. */
  ensureSeeded(tenants: string[]): Promise<number>;
  /** Slugs já conhecidos, inclusive os marcados como INACTIVE. */
  listKnown(): Promise<Set<string>>;
  /** Tenants a coletar nesta rodada, do mais antigo (`lastCollectedAt`) ao mais novo. */
  listForCollection(limit: number): Promise<TenantRow[]>;
  saveValidation(input: TenantValidationInput): Promise<void>;
  saveCollection(input: TenantCollectionInput): Promise<void>;
}

function toOrigin(origin?: string): string {
  const value = (origin || "").toUpperCase();
  return Object.values(InHireDiscoveryOrigin).includes(value as InHireDiscoveryOrigin)
    ? value
    : InHireDiscoveryOrigin.MANUAL;
}

/** Implementação real (SQLite local ou Turso). */
export const prismaTenantStore: TenantStore = {
  async ensureSeeded(tenants) {
    const unique = Array.from(new Set(tenants.filter(Boolean)));
    if (unique.length === 0) return 0;

    const existing = new Set(
      (await prisma.inHireTenant.findMany({ select: { tenant: true } })).map(
        (row) => row.tenant,
      ),
    );
    const missing = unique.filter((tenant) => !existing.has(tenant));
    if (missing.length === 0) return 0;

    await prisma.inHireTenant.createMany({
      data: missing.map((tenant) => ({
        tenant,
        status: InHireTenantStatus.DISCOVERED,
        discoveryOrigin: InHireDiscoveryOrigin.MANUAL,
        firstSeenAt: new Date(),
        collectionStatus: InHireCollectionStatus.PENDING,
      })),
    });
    return missing.length;
  },

  async listKnown() {
    const rows = await prisma.inHireTenant.findMany({ select: { tenant: true } });
    return new Set(rows.map((row) => row.tenant));
  },

  async listForCollection(limit) {
    const rows = await prisma.inHireTenant.findMany({
      where: { status: { not: InHireTenantStatus.INACTIVE } },
      orderBy: [{ lastCollectedAt: "asc" }, { tenant: "asc" }],
      take: limit,
      select: { id: true, tenant: true, status: true, collectionStatus: true },
    });
    return rows;
  },

  async saveValidation({ tenant, outcome, jobsCount, error, origin }) {
    const now = new Date();
    const originValue = toOrigin(origin);

    if (outcome === "VALID") {
      await prisma.inHireTenant.upsert({
        where: { tenant },
        update: {
          status: InHireTenantStatus.VALIDATED,
          lastValidatedAt: now,
          validationError: null,
          jobsCount: jobsCount ?? 0,
        },
        create: {
          tenant,
          status: InHireTenantStatus.VALIDATED,
          discoveryOrigin: originValue,
          firstSeenAt: now,
          lastValidatedAt: now,
          collectionStatus: InHireCollectionStatus.PENDING,
          jobsCount: jobsCount ?? 0,
        },
      });
      return;
    }

    if (outcome === "NOT_FOUND") {
      await prisma.inHireTenant.upsert({
        where: { tenant },
        update: {
          status: InHireTenantStatus.INACTIVE,
          lastValidatedAt: now,
          validationError: "tenant inexistente (404)",
        },
        create: {
          tenant,
          status: InHireTenantStatus.INACTIVE,
          discoveryOrigin: originValue,
          firstSeenAt: now,
          lastValidatedAt: now,
          collectionStatus: InHireCollectionStatus.PENDING,
          validationError: "tenant inexistente (404)",
        },
      });
      return;
    }

    await prisma.inHireTenant.upsert({
      where: { tenant },
      update: { lastValidatedAt: now, validationError: error || "erro de requisição" },
      create: {
        tenant,
        status: InHireTenantStatus.DISCOVERED,
        discoveryOrigin: originValue,
        firstSeenAt: now,
        lastValidatedAt: now,
        collectionStatus: InHireCollectionStatus.PENDING,
        validationError: error || "erro de requisição",
      },
    });
  },

  async saveCollection({ tenantId, status, jobsCount, error }) {
    const now = new Date();
    await prisma.inHireTenant.update({
      where: { id: tenantId },
      data: {
        lastCollectedAt: now,
        collectionStatus:
          status === "DONE"
            ? InHireCollectionStatus.DONE
            : InHireCollectionStatus.ERROR,
        jobsCount,
        validationError: error ?? null,
        // Coleta bem-sucedida também vale como validação do tenant.
        ...(status === "DONE"
          ? { status: InHireTenantStatus.VALIDATED, lastValidatedAt: now }
          : {}),
      },
    });
  },
};

/**
 * Store em memória — usado pelo script `worker:inhire` com `--dry-run` para
 * testar a busca sem tocar no banco.
 */
export function createMemoryTenantStore(seed: string[] = []): TenantStore {
  let counter = 0;
  const rows = new Map<string, TenantRow>();

  for (const tenant of seed) {
    if (rows.has(tenant)) continue;
    rows.set(tenant, {
      id: `mem-${++counter}`,
      tenant,
      status: InHireTenantStatus.DISCOVERED,
      collectionStatus: InHireCollectionStatus.PENDING,
    });
  }

  return {
    async ensureSeeded(tenants) {
      let added = 0;
      for (const tenant of tenants) {
        if (!tenant || rows.has(tenant)) continue;
        rows.set(tenant, {
          id: `mem-${++counter}`,
          tenant,
          status: InHireTenantStatus.DISCOVERED,
          collectionStatus: InHireCollectionStatus.PENDING,
        });
        added++;
      }
      return added;
    },
    async listKnown() {
      return new Set(rows.keys());
    },
    async listForCollection(limit) {
      return Array.from(rows.values()).filter(
        (row) => row.status !== InHireTenantStatus.INACTIVE,
      ).slice(0, limit);
    },
    async saveValidation({ tenant, outcome }) {
      const row = rows.get(tenant) ?? {
        id: `mem-${++counter}`,
        tenant,
        status: InHireTenantStatus.DISCOVERED,
        collectionStatus: InHireCollectionStatus.PENDING,
      };
      if (outcome === "VALID") row.status = InHireTenantStatus.VALIDATED;
      if (outcome === "NOT_FOUND") row.status = InHireTenantStatus.INACTIVE;
      rows.set(tenant, row);
    },
    async saveCollection({ tenantId, status }) {
      for (const row of rows.values()) {
        if (row.id !== tenantId) continue;
        row.collectionStatus =
          status === "DONE" ? InHireCollectionStatus.DONE : InHireCollectionStatus.ERROR;
        if (status === "DONE") row.status = InHireTenantStatus.VALIDATED;
      }
    },
  };
}
