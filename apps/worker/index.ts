import cron from 'node-cron';
import { runPipeline } from './scheduler';

console.log('🤖 [VAGAS-HUB] Worker iniciado na Nuvem!');

// Executa uma vez imediatamente ao ligar o servidor
runPipeline().catch(err => console.error('[ERRO NO WORKER INITIAL]:', err));

// Agenda para rodar a cada 2 horas, aos :23 (mesmo horário do GitHub Actions)
cron.schedule('23 */2 * * *', async () => {
  console.log(`\n⏰ [CRON] Iniciando rotina automática de busca (${new Date().toLocaleString('pt-BR')})...`);
  try {
    await runPipeline();
  } catch (error) {
    console.error('[ERRO NO CRON WORKER]:', error);
  }
});