/**
 * Execução única do pipeline — usada por `npm run worker:run-once` e pelo CI.
 *
 * O `index.ts` mantém o processo vivo por causa do cron; este entrypoint
 * executa uma rodada e encerra, para o GitHub Actions não ficar pendurado.
 */

import dotenv from 'dotenv';

dotenv.config();

import { runPipeline } from './scheduler';

runPipeline()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error('[ERRO NO RUN-ONCE]:', error);
    process.exit(1);
  });
