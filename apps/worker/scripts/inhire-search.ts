/**
 * Busca InHire isolada — útil para conferir a coleta sem subir o worker inteiro.
 *
 * Uso:
 *   npm run worker:inhire -- --limit=20 --show=15
 *   npm run worker:inhire -- --tenant=celcoin,brq --show=20
 *   npm run worker:inhire -- --dry-run --limit=5          (sem tocar no banco)
 *   npm run worker:inhire -- --discover --limit=50        (liga a descoberta web)
 *
 * Flags:
 *   --tenant=a,b   restringe a coleta a esses slugs (não persiste semente)
 *   --limit=N      máximo de tenants coletados nesta rodada
 *   --show=N       quantas vagas imprimir no final (default 10)
 *   --tenants      lista TODAS as empresas da rodada (não só as 8 primeiras)
 *   --dry-run      usa store em memória (não grava em InHireTenant)
 *   --discover     liga a descoberta na web aberta (Wayback/urlscan/Common Crawl)
 */

import dotenv from "dotenv";

dotenv.config();

import { InHireAdapter } from "../adapters/inhire.adapter";
import { createMemoryTenantStore } from "../database/tenants.repository";

function readFlag(name: string): string | undefined {
  const prefix = `--${name}=`;
  const arg = process.argv.find((value) => value.startsWith(prefix));
  return arg ? arg.slice(prefix.length) : undefined;
}

function hasFlag(name: string): boolean {
  return process.argv.includes(`--${name}`);
}

async function main() {
  const dryRun = hasFlag("dry-run");
  const discover = hasFlag("discover");
  const showAllTenants = hasFlag("tenants");
  const limit = Number(readFlag("limit")) || 20;
  const show = Number(readFlag("show")) || 10;
  const tenantsArg = readFlag("tenant");
  const tenants = tenantsArg
    ? tenantsArg.split(",").map((value) => value.trim()).filter(Boolean)
    : undefined;

  const adapter = new InHireAdapter({
    store: dryRun ? createMemoryTenantStore(tenants ?? []) : undefined,
    seeds: tenants ?? [],
    config: {
      maxTenantsPerRun: tenants ? tenants.length : limit,
      discoveryEnabled: discover,
    },
  });

  if (dryRun) console.log("[DRY-RUN] Nada será gravado no banco.");
  console.log(`[INHIRE] Coletando até ${tenants ? tenants.length : limit} tenant(s)...`);

  const startedAt = Date.now();
  const report = await adapter.collect();
  const elapsed = ((Date.now() - startedAt) / 1000).toFixed(1);

  console.log(`\n=== RESUMO (${elapsed}s) ===`);
  console.log(`tenants conhecidos   : ${report.stats.tenantsKnown}`);
  console.log(`tenants descobertos  : ${report.stats.tenantsDiscovered}`);
  console.log(`tenants válidos      : ${report.stats.tenantsCollected}`);
  console.log(`tenants inexistentes : ${report.stats.tenantsInvalid}`);
  console.log(`tenants com erro     : ${report.stats.tenantsWithError}`);
  console.log(`vagas publicadas     : ${report.stats.publishedJobs}`);
  console.log(`vagas remotas        : ${report.stats.remoteJobs}`);

  const top = report.tenants.slice(0, 8);
  if (top.length > 0) {
    console.log("\n--- Empresas com mais vagas remotas ---");
    for (const tenant of top) {
      console.log(
        `${String(tenant.remoteJobs).padStart(3)} remotas | ${tenant.tenantName} (${tenant.tenant})`,
      );
    }
    if (!showAllTenants && report.tenants.length > top.length) {
      console.log(
        `(use --tenants para ver as ${report.tenants.length} empresas da rodada)`,
      );
    }
  }

  if (showAllTenants && report.tenants.length > 0) {
    console.log(`\n--- Todas as empresas (${report.tenants.length}) ---`);
    for (const tenant of report.tenants) {
      console.log(
        `${String(tenant.remoteJobs).padStart(4)} remotas | ` +
          `${String(tenant.publishedJobs).padStart(4)} publicadas | ` +
          `${tenant.tenantName} (${tenant.tenant})`,
      );
    }
  }

  if (report.jobs.length > 0) {
    console.log(`\n--- Primeiras ${Math.min(show, report.jobs.length)} vagas ---`);
    for (const job of report.jobs.slice(0, show)) {
      console.log(`• ${job.title} — ${job.company}`);
      console.log(`  ${job.jobUrl}`);
    }
  }
}

main().catch((error) => {
  console.error("[INHIRE] Falhou:", error);
  process.exit(1);
});
