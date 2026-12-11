# Busca de vagas InHire — análise e implementação

> Documento de contexto da integração InHire no DevScout.
> Referência externa: [vonrondow/busca-vagas-gupy-inhire](https://github.com/vonrondow/busca-vagas-gupy-inhire).
> Contrato da API verificado em **27/11/2026**.

---

## 1. O problema

O pipeline atual só enxerga o LinkedIn (`LinkedInNativeAdapter`, busca global por
palavras-chave). Muitas empresas brasileiras de tecnologia não publicam lá: elas usam
**InHire** como ATS, com página de carreiras própria em `https://<empresa>.inhire.app`.

O problema não é coletar — é **descobrir quem são essas empresas**. A InHire:

- não tem busca global (nem endpoint de "todas as vagas");
- não publica a lista de clientes;
- expõe as vagas **por tenant** (uma empresa por slug).

O repositório de referência resolve exatamente isso: reconstrói a lista de clientes
colhendo slugs da web aberta e validando um por um na API pública.

---

## 2. Como a referência resolve (`busca_vagas/`)

Pipeline em Node (orquestrado por PowerShell, saída em Excel) com ~10 etapas:

| Etapa | Script | O que faz |
|---|---|---|
| 1 | `extrair_empresas.ps1` | planilha → `companies.json` |
| 2 | `gupy.js` | busca global na API da Gupy (não temos esse problema) |
| 3 | `gupy_presence_full.js` | presença por subdomínio Gupy |
| 4 | `inhire.js` | **chuta** slugs a partir dos nomes da lista e valida |
| 5 | `harvest_inhire.js` | colhe hosts `*.inhire.app` do **Wayback CDX**, **urlscan.io** e **Common Crawl** |
| 6 | `validate_inhire.js` | valida cada slug na API, monta `inhire_all_tenants.json` |
| 7 | `inhire_saida.js` | vagas remotas + empresas fora da lista |
| 8 | `merge.js` / `stamp_dates.js` | dedup e data da 1ª aparição (`seen.json`) |
| 9-10 | `presence.js` / `build_xlsx.ps1` | planilha final |

O que vale reaproveitar: o **método de descoberta + validação** e a regra de URL da vaga.
O que não faz sentido aqui: PowerShell/Excel, automação COM, `seen.json` (nosso banco já
guarda `firstSeenAt` e tem `@@unique([platform, externalJobId])`).

### 2.1 Contrato real da API (verificado, não é o que o README deles diz)

```
GET https://api.inhire.app/job-posts/public/pages
Headers: X-Tenant: <slug>
         X-Inhire-Client: web-inhire
         Accept: application/json
```

- **Tenant real** → `200` + objeto:

  ```json
  {
    "tenantName": "Celcoin",
    "jobsPage": [
      {
        "jobId": "359bdf2c-da00-4f40-b62c-691c075622f4",
        "displayName": "Analista Cloud DevOps - Sênior",
        "status": "published",
        "workplaceType": "Remote",
        "location": "BR",
        "careerPageId": "default",
        "careerPageIds": ["default"]
      }
    ]
  }
  ```

  (`logo`, `about`, `bannerTitle`, `visibility`, `openGraph` também vêm e são ignorados.)

- **Tenant inexistente** → `404` + `{ "message": "..." }`.
  O README da referência fala em `[]`; testando em 27/11/2026 a resposta é **404**.
  O código trata os dois formatos.

Essa resposta é o "oráculo": não há como saber se uma empresa usa InHire sem perguntar.

### 2.2 URL pública da vaga

```
https://<slug>.inhire.app/vagas/<jobId>/<slug-do-titulo>
```

O segmento do título é **obrigatório**: a rota do SPA é `/vagas/:jobId/:slug` e, sem ele,
o servidor responde 200 com a mesma casca e o router client-side renderiza tela preta.
O slug é cosmético (a vaga carrega pelo `jobId`), então `slugify(displayName)` resolve.

---

## 3. Diagnóstico do noso repositório antes desta mudança

Os commits `e2e0ea9`, `45f6fc9`, `ed884f6` e `7a50bfa` já tinham começado a integração,
mas nada disso rodava:

| # | Achado | Impacto |
|---|---|---|
| 1 | `apps/worker/types/inhire-types.ts` e `apps/worker/adapters/inhire-tenant.adapter.ts` estavam **inteiros em uma linha**, com `\n` literais | 268 erros de `tsc` (`TS1127 Invalid character`) — projeto não compilava |
| 2 | O adapter usava `config.sourceTimeoutMs`, campo que **não existe** em `InHireTenantConfig` | erro de tipo mesmo depois de corrigir as quebras de linha |
| 3 | O adapter só tinha **descoberta** (Wayback/urlscan/CC): nada de validação, coleta ou persistência | nenhuma vaga entrava no banco |
| 4 | `prisma/schema.prisma` perdeu `datasource` e `generator` no commit `45f6fc9`, além de `Job.jobUrl`, `Job.status` e o model `ExecutionLog` | `prisma generate` falhava; o Prisma Client ficou preso a um schema antigo |
| 5 | A migration SQL adicionava a FK de `Job → InHireTenant` **antes de criar** `InHireTenant` e usava `ADD CONSTRAINT` (o SQLite não suporta) | migration impossível de aplicar |
| 6 | `NormalizedJob.platform` era o literal `'LINKEDIN'` | impossível representar uma vaga InHire |
| 7 | O InHire não estava plugado no `scheduler` | mesmo com tudo pronto, nunca seria executado |

Todos esses pontos foram corrigidos nesta implementação.

---

## 4. Arquitetura implementada

```
                    ┌──────────────────────────────┐
  arquivo de seed ─►│  ensureSeeded()              │
  INHIRE_SEED_*   ─►│  (409 tenants confirmados)   │
                    └──────────────┬───────────────┘
                                   ▼
   (opcional)  ┌──────────────────────────────────────────┐
  INHIRE_      │ discoverTenantSlugs()                    │
  DISCOVERY_   │  Wayback CDX · urlscan.io · Common Crawl  │
  ENABLED      └──────────────┬───────────────────────────┘
                              ▼  slugs novos
                 ┌───────────────────────────────┐
                 │ validateTenants()             │  comparação em massa
                 │ GET /job-posts/public/pages   │  (pool de concorrência)
                 └──────────────┬────────────────┘
                                ▼  VALID / NOT_FOUND / ERROR
                 ┌───────────────────────────────┐
                 │ tenants.repository            │  InHireTenant (status,
                 │ (Prisma / SQLite / Turso)     │  lastCollectedAt, jobsCount)
                 └──────────────┬────────────────┘
                                ▼  rotação por lastCollectedAt
                 ┌───────────────────────────────┐
                 │ InHireAdapter.collect()       │  vagas published + Remote
                 └──────────────┬────────────────┘
                                ▼  NormalizedJob (platform: 'INHIRE')
                    analyzer → saveJob → Telegram
```

Decisões relevantes:

- **Filtro de vaga fica no analyzer** (dev + senioridade), não no adapter. O adapter só
  garante o que a API sabe: `status = published` e `workplaceType = Remote`. Assim não
  duplicamos a regra de negócio em dois lugares.
- **Rotação por `lastCollectedAt`**: cada rodada pega os tenants coletados há mais tempo
  (`INHIRE_MAX_TENANTS_PER_RUN`, default 200). Com 409 tenants, a cobertura completa leva
  ~2 rodadas sem estourar tempo de execução do GitHub Actions.
- **InHire isolado no pipeline**: `collectInHire()` tem `try/catch` próprio; se a API
  mudar ou cair, o LinkedIn continua rodando.
- **Falha de banco não derruba a coleta**: `safeStore()` loga e segue (a vaga já foi lida).
- **Descoberta desligada por padrão**: Wayback/urlscan/CC são caros e lentos; a base de
  tenants já é persistida e cresce quando `INHIRE_DISCOVERY_ENABLED=true`.

---

## 5. Arquivos criados

| Arquivo | Responsabilidade |
|---|---|
| `apps/worker/adapters/inhire.adapter.ts` | `InHireAdapter` (implementa `JobPlatformAdapter`): semente → descoberta → coleta → normalização + relatório da rodada |
| `apps/worker/database/tenants.repository.ts` | `TenantStore`: `ensureSeeded`, `listKnown`, `listForCollection`, `saveValidation`, `saveCollection`; versão Prisma e versão em memória (dry-run) |
| `apps/worker/database/client.ts` | instância única do `PrismaClient` (SQLite local ou Turso via libSQL) |
| `apps/worker/data/inhire-seed-tenants.ts` | 409 slugs de tenants confirmados (semente inicial, compilada junto — funciona em `dist/`) |
| `apps/worker/scripts/inhire-search.ts` | CLI `npm run worker:inhire` com flags `--tenant`, `--limit`, `--show`, `--tenants`, `--dry-run`, `--discover` |
| `INHIRE.md` | este documento |

## 6. Arquivos modificados

| Arquivo | Mudança |
|---|---|
| `apps/worker/types/inhire-types.ts` | **reescrito**: tipos da API, enums de status/origem, `slugifyTitle`, `buildInHireJobUrl`, `isPublished`, `isRemoteWorkplace`, `mapInHireJobToNormalizedJob` |
| `apps/worker/adapters/inhire-tenant.adapter.ts` | **reescrito**: config por env, `extractTenantSlug`, `slugCandidates`, `tenantNameMatches`, `fetchTenantPage`, `validateTenants`, `runPool`, descoberta nas 3 fontes |
| `apps/worker/database/jobs.repository.ts` | grava `tenantId` e `firstSeenAt`; usa o client compartilhado |
| `apps/worker/scheduler/index.ts` | etapa InHire com `INHIRE_ENABLED`; dedupe por `plataforma_id` (antes era só `id`) |
| `packages/domain/src/job.ts` | `JobPlatform = 'LINKEDIN' \| 'INHIRE'` e `tenantId?` |
| `prisma/schema.prisma` | restaurado (`datasource`, `generator`, `jobUrl`, `status`, `ExecutionLog`) + `InHireTenant` com `jobsCount` + índice em `Job.tenantId` |
| `prisma/migrations/20261126_inhire_tenant_discovery_migration/migration.sql` | regerada com `prisma migrate diff` (ordem correta + rebuild de tabela exigido pelo SQLite) |
| `package.json` | script `worker:inhire` |
| `.env.example` | bloco de variáveis InHire |

`apps/web/prisma/schema.prisma` é um **symlink** para `prisma/schema.prisma` — nada a
fazer lá; o frontend herda o schema automaticamente.

---

## 7. Modelo de dados

```prisma
model InHireTenant {
  tenant           String   @unique   // slug: "celcoin"
  status           String              // DISCOVERED | VALIDATED | MONITORED | INACTIVE
  discoveryOrigin  String              // WAYBACK | URLSCAN | COMMON_CRAWL | API_DIRECT | MANUAL
  collectionStatus String              // PENDING | COLLECTING | DONE | ERROR
  jobsCount        Int                 // vagas publicadas na última coleta
  firstSeenAt / lastValidatedAt / lastCollectedAt / validationError
}

model Job {
  // ... campos originais (jobUrl, status, matchedKeywords, postedAt...)
  firstSeenAt DateTime?
  tenantId    String?      // FK → InHireTenant (null = LinkedIn)
  @@unique([platform, externalJobId])
}
```

`InHireTenant.status` vira `VALIDATED` quando a coleta dá certo e `INACTIVE` quando a API
responde 404 (tenant descontinuado). `INACTIVE` sai da rotação de coleta.

---

## 8. Variáveis de ambiente

| Variável | Default | Descrição |
|---|---|---|
| `INHIRE_ENABLED` | `true` | liga/desliga a fonte no pipeline |
| `INHIRE_SEED_TENANTS` | vazio | slugs extras (`celcoin,brq`) |
| `INHIRE_SEED_COMPANIES` | vazio | nomes de empresa → slugs candidatos |
| `INHIRE_MAX_TENANTS_PER_RUN` | `200` | tenants coletados por rodada |
| `INHIRE_CONCURRENCY` | `8` | requisições simultâneas |
| `INHIRE_TIMEOUT_MS` | `15000` | timeout por requisição |
| `INHIRE_MAX_RETRIES` / `INHIRE_BASE_BACKOFF_MS` | `2` / `500` | retry com backoff exponencial (429/5xx) |
| `INHIRE_REVALIDATE_HOURS` | `24` | reservado para revalidação periódica |
| `INHIRE_DISCOVERY_ENABLED` | `false` | chave-mestra da descoberta |
| `INHIRE_WAYBACK_ENABLED` / `INHIRE_URLSCAN_ENABLED` / `INHIRE_COMMONCRAWL_ENABLED` | `true` | liga/desliga cada fonte individualmente (só valem com a chave-mestra) |
| `INHIRE_MAX_NEW_TENANTS_PER_RUN` | `300` | teto de slugs novos validados por rodada |
| `INHIRE_WAYBACK_LIMIT` / `INHIRE_WAYBACK_MAX_PAGES` | `200000` / `1` | Wayback CDX |
| `INHIRE_URLSCAN_SIZE` / `INHIRE_URLSCAN_MAX_PAGES` / `INHIRE_URLSCAN_API_KEY` | `100` / `6` / vazio | urlscan.io (a chave é opcional) |
| `INHIRE_COMMONCRAWL_INDEXES` | `12` | quantos índices do Common Crawl varer |

**Nomes aceitos por compatibilidade** (primeira tentativa de integração, já presente em
`.env`): `INHIRE_MANUAL_TENANTS` (→ `INHIRE_SEED_TENANTS`), `INHIRE_SOURCE_TIMEOUT_MS`
(→ `INHIRE_TIMEOUT_MS`), `INHIRE_SOURCE_MAX_RETRIES` (→ `INHIRE_MAX_RETRIES`),
`INHIRE_SOURCE_RETRY_DELAY_MS` (→ `INHIRE_BASE_BACKOFF_MS`). Se só os `*_ENABLED` antigos
estiverem definidos, eles ligam a descoberta automaticamente.

---

## 9. Como rodar e validar

```bash
# 1. Aplicar o schema no banco LOCAL (obrigatório: InHireTenant + colunas novas)
#    O DATABASE_URL é resolvido a partir do diretório prisma/, então
#    `file:./vagas.db` grava em prisma/vagas.db — o MESMO arquivo que o web lê.
npx prisma generate
npx prisma db push

# 2. Testar a coleta isolada, sem gravar nada
npm run worker:inhire -- --dry-run --tenant=celcoin,brq --show=5

# 3. Rodar contra o banco (grava tenants, sem salvar vagas)
npm run worker:inhire -- --limit=50 --show=15

# 4. Rodada completa (LinkedIn + InHire → analyzer → Telegram)
npm run worker:run-once
```

Execução real de validação (27/11/2026, `--tenant=celcoin,brq`):

```
[INHIRE] 2 tenant(s) válidos · 36 vaga(s) publicadas · 14 remotas · 0 inexistentes · 0 erros
 12 remotas | BRQ (brq)
  2 remotas | Celcoin (celcoin)
```

Checagens feitas nesta implementação:

- `npx prisma validate` + `npx prisma generate` — schema válido e client novo;
- `npx tsc --noEmit` — sem erros (antes eram 268);
- CLI contra a API real, com store em memória e com store Prisma em SQLite temporário
  (tenant marcado `VALIDATED`/`DONE` com `jobsCount` correto).

O que **não** foi testado: uma rodada completa do pipeline (LinkedIn + Telegram) e a
descoberta web (Wayback/urlscan/Common Crawl) — a descoberta precisa de rede aberta e
tempo, e não estava ligada.

Validação de ponta a ponta (11/12/2026, banco `prisma/vagas.db`):

```
200 tenants na rotação → 709 vagas publicadas remotas
analyzer → 41 aprovadas (pleno/júnior) → 41 novas gravadas
GET /api/jobs        → 41 vagas, todas platform=INHIRE
GET /vagas (SSR)     → 41 cards com o badge "InHire" e link *.inhire.app
```

Nessa rodada as rejeições do analyzer foram: 230 acima de pleno, 366 fora da área dev,
38 presencial/híbrido, 32 sem senioridade no título e 2 títulos não-dev — ou seja, o
funil está funcionando como esperado, não é falha da integração.

---

## 10. Checklist de deploy

### 10.1 Uma vez — schema no Turso

**Com Prisma 5.22 o `db push` não funciona sobre `libsql://`** (o suporte a Turso no CLI
chegou só no Prisma 6.6, em Early Access). Aplique o SQL da migration com o Turso CLI:

```bash
# 0) backup (recomendado)
turso db shell <db> .dump > backup-$(date +%F).sql

# 1) a tabela já existe?
turso db shell <db> "select name from sqlite_master where type='table' and name='InHireTenant';"

# 2) aplicar (só se ainda não existir)
turso db shell <db> < prisma/migrations/20261126_inhire_tenant_discovery_migration/migration.sql

# 3) conferir (jobsCount deve aparecer)
turso db shell <db> "PRAGMA table_info(InHireTenant);"
```

Sem isso a tabela `InHireTenant` (e as colunas `tenantId`/`firstSeenAt`/`jobsCount`) não
existem: a coleta InHire falha e é descartada pelo `try/catch` do scheduler — o LinkedIn
continua rodando, mas nenhuma vaga InHire entra nem vai para o Telegram.

### 10.2 Secrets e variables no GitHub

Secrets (já usados pelo workflow): `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`,
`TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`. Nenhum secret novo é necessário — a API da
InHire é pública.

Variables (Settings → Secrets and variables → Actions → Variables), todas opcionais:

| Variable | Default no workflow | Para quê |
|---|---|---|
| `LINKEDIN_ENABLED` | `true` | `false` roda produção só com InHire |
| `INHIRE_ENABLED` | `true` | `false` desliga o InHire |
| `INHIRE_MAX_TENANTS_PER_RUN` | `500` | cobre os ~410 tenants em uma rodada |
| `INHIRE_DISCOVERY_ENABLED` | `false` | liga Wayback/urlscan/Common Crawl |

### 10.3 Primeira execução

1. Actions → **Vagas Worker Cron** → *Run workflow* (o `workflow_dispatch` já existe).
2. Conferir no log `[INHIRE] ... tenant(s) válidos · ... vagas publicadas · ... remotas`
   e `[PIPELINE] InHire: N vagas ...`.
3. A primeira rodada com banco vazio dispara **um lote** de mensagens no Telegram (só as
   aprovadas pelo analyzer); as próximas só enviam vagas novas.
4. Validar no Turso:

   ```bash
   turso db shell <db> "select platform, count(*) from Job group by platform;"
   turso db shell <db> "select status, count(*) from InHireTenant group by status;"
   ```

### 10.4 Rotina

- Cron a cada 2h; o workflow tem `concurrency` para não sobrepor rodadas.
- Com 500 por rodada, todos os tenants são revisitados a cada execução.
- Monitore `collectionStatus='ERROR'` e os tenants `INACTIVE` (404 não voltam sozinhos).

---

## 11. Limitações e próximos passos

- **A descoberta é um piso, não um teto**: só aparecem tenants que já foram vistos na web
  aberta ou que casam com algum slug chutado. Empresas com domínio de carreira próprio
  (`carreiras.empresa.com.br`) podem nunca aparecer.
- `workplaceType` às vezes vem inconsistente com o título (o analyzer ainda veta
  "híbrido/presencial" no título, então o pior caso é descarte).
- `InHireTenant` não guarda `tenantName` (nome fantasia) — o nome vem da API a cada coleta
  e vai para `Job.company`. Se o dashboard precisar listar empresas sem coletar, vale
  adicionar a coluna.
- O `JobCard` já exibe um badge com a fonte (`LinkedIn`/`InHire`); filtrar por fonte
  ainda não existe na UI nem na API.
- `lastCollectedAt` só avança quando o tenant é coletado; um tenant `INACTIVE` fica fora
  da rotação até alguém reativá-lo manualmente (`INHIRE_SEED_TENANTS` não reativa, pois
  `ensureSeeded` é idempotente).
- A listagem pública não traz a descrição da vaga: a `description` normalizada é sintética
  e o `matchedKeywords` só acha termos no título. Por isso boa parte das vagas InHire fica
  com a tag genérica "Desenvolvimento" (não há filtro por stack nelas).
- Não há testes automatizados da integração (o CLI e as rodadas reais são a rede de
  segurança hoje).

---

## 12. Estado da integração em 11/12/2026

O código já estava completo; faltava **fazer o caminho rodar de ponta a ponta**. Ajustes
feitos nesta rodada:

| Ajuste | Antes | Depois |
|---|---|---|
| Banco local | `.env` do worker apontava para `prisma/prisma/inhire-test.db` (banco de teste, 4 tenants) e o web lia `prisma/vagas.db` | worker e web leem `prisma/vagas.db` (`DATABASE_URL="file:./vagas.db"`, relativo a `prisma/`) |
| Schema local | `InHireTenant` sem `jobsCount` → `saveCollection` falhava | `prisma db push` aplicado; coluna presente |
| Isolamento | `collectLinkedIn` sem `try/catch` dentro de `Promise.all` → falha do LinkedIn abortava o InHire também | LinkedIn agora falha isolado, como o InHire |
| UI | `platform` chegava na API mas não aparecia | badge `LinkedIn`/`InHire` no `JobCard` |

Verificado: `tsc` do backend e do web sem erros, ESLint do card limpo, coleta real de 200
tenants, 41 vagas aprovadas/salvas, `GET /api/jobs` e SSR de `/vagas` com as 41 vagas
e o badge. A rodada completa do pipeline com LinkedIn + Telegram **não** foi executada
(evita disparar notificações).

### Rodada InHire-only em nível de produção (11/12/2026)

Com `LINKEDIN_ENABLED=false` e `INHIRE_MAX_TENANTS_PER_RUN=1000` (Telegram em modo mock,
sem token/chat para não disparar mensagens):

```
407 tenants coletados · 403 válidos · 4 inexistentes (404) · 0 erros
8.684 vagas publicadas · 1.591 remotas
analyzer → 63 aprovadas/salvas (22 novas nesta rodada) · 34 empresas
GET /api/jobs → total 63 · GET /vagas → badges "InHire" no SSR
```

Observações dessa rodada:

- `LINKEDIN_ENABLED=false` no `.env` deixa o worker rodando só com InHire;
  `worker:run-once` agora usa `apps/worker/run-once.ts`, que encerra o processo ao fim da
  rodada (antes importava o `index.ts` e o cron mantinha o processo vivo, o que prenderia
  o GitHub Actions).
- A descoberta web rodou mesmo com `INHIRE_DISCOVERY_ENABLED` ausente porque o `.env` tem
  `INHIRE_URLSCAN_ENABLED=true` (o modo legado liga a chave-mestra). Retornou 0 slugs; se
  não for desejado, defina `INHIRE_DISCOVERY_ENABLED=false` e as fontes como `false`.
- Os 4 tenants 404 foram marcados `INACTIVE` automaticamente.
- A rodada rodou contra o SQLite local (`prisma/vagas.db`); para o Turso, o item 1 do
  checklist de deploy continua obrigatório antes de repetir isso em produção.

Para considerar "InHire em produção", falta apenas o item 1 do checklist de deploy acima
(aplicar a migration no Turso). Depois disso, os próximos passos naturais são filtro por
fonte na UI/API, enriquecimento de descrição/keywords e testes automatizados.
