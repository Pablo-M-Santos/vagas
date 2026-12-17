'use client';

import { Sparkles } from 'lucide-react';
import { motion } from 'framer-motion';
import type { StatsResponse } from '@/lib/types';
import { Reveal, staggerContainerVariants, staggerItemVariants } from './Reveal';

interface MarketTechRadarProps {
  stats: StatsResponse;
}

export function MarketTechRadar({ stats }: MarketTechRadarProps) {
  // Percentuais calculados do próprio catálogo: vagas que citam a tecnologia
  // sobre o total de vagas catalogadas. Sem pesquisa externa nem número inventado.
  const skills = stats.topKeywords.slice(0, 5).map((keyword) => ({
    name: keyword.value,
    percentage:
      stats.totalJobs > 0 ? Math.round((keyword.count / stats.totalJobs) * 100) : 0,
    sub: `${keyword.count.toLocaleString('pt-BR')} vaga(s) do catálogo citam esta tecnologia.`,
  }));

  return (
    <section id="tech-radar" className="py-20 bg-white border-b border-slate-100">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
          {/* Lado Esquerdo: Headline e Callout com Reveal */}
          <Reveal className="lg:col-span-5 space-y-6">
            <span className="text-[11px] font-bold uppercase tracking-widest text-blue-600 font-mono">
              Tecnologias do Catálogo
            </span>
            <h2 className="text-3xl font-extrabold tracking-tight text-slate-900 sm:text-4xl leading-tight">
              Quais tecnologias aparecem nas vagas catalogadas?
            </h2>
            <p className="text-base text-slate-600 leading-relaxed">
              Contagem real das tecnologias citadas nas vagas que estão no catálogo
              do DevScout agora. Use como pista do que estudar, não como pesquisa de mercado.
            </p>

            {/* Insight do Radar Box */}
            <motion.div
              whileHover={{ scale: 1.015, y: -2 }}
              className="rounded-xl border border-blue-200/90 bg-blue-50/40 p-4 flex items-start gap-3 transition-colors hover:border-blue-400"
            >
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-100 text-blue-600 mt-0.5">
                <Sparkles size={16} />
              </div>
              <div>
                <h4 className="text-xs font-bold text-slate-900">Como ler este gráfico:</h4>
                <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
                  O percentual é a fatia das vagas do catálogo que citam cada tecnologia. Ele muda conforme novas vagas entram a cada coleta.
                </p>
              </div>
            </motion.div>
          </Reveal>

          {/* Lado Direito: Barras de Porcentagem com Animação em Stagger */}
          <motion.div
            variants={staggerContainerVariants}
            initial="hidden"
            whileInView="visible"
            viewport={{ once: true, margin: '-60px' }}
            className="lg:col-span-7 space-y-6 bg-slate-50/50 p-6 sm:p-8 rounded-2xl border border-slate-200/80"
          >
            {skills.map((item) => (
              <motion.div key={item.name} variants={staggerItemVariants} className="space-y-1.5">
                <div className="flex items-center justify-between text-xs font-bold">
                  <span className="text-slate-900 font-mono">{item.name}</span>
                  <span className="text-blue-600 font-mono">{item.percentage}% das vagas</span>
                </div>

                {/* Barra de Progresso com entrada suave preenchendo a largura */}
                <div className="h-2 w-full bg-slate-200/80 rounded-full overflow-hidden">
                  <motion.div
                    initial={{ width: 0 }}
                    whileInView={{ width: `${item.percentage}%` }}
                    viewport={{ once: true }}
                    transition={{
                      duration: 0.9,
                      ease: [0.16, 1, 0.3, 1],
                    }}
                    className="h-full bg-blue-600 rounded-full"
                  />
                </div>

                <p className="text-[11px] text-slate-500 font-medium">{item.sub}</p>
              </motion.div>
            ))}
            {skills.length === 0 && (
              <p className="text-sm text-slate-500">
                Ainda não há vagas catalogadas para montar este gráfico.
              </p>
            )}
          </motion.div>
        </div>
      </div>
    </section>
  );
}
