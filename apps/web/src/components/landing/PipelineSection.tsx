'use client';

import { motion } from 'framer-motion';
import { Reveal, staggerContainerVariants, staggerItemVariants } from './Reveal';

export function PipelineSection() {
  const steps = [
    {
      step: '01',
      title: 'Coleta Programada',
      desc: 'De hora em hora, o worker coleta vagas de LinkedIn, InHire, Gupy, Greenhouse, Ashby e Comunidades GitHub.',
      highlight: '> 6 fontes monitoradas',
      isPrimary: false,
    },
    {
      step: '02',
      title: 'Filtro de Nível e Remoto',
      desc: 'Só passam vagas dev de estágio, júnior ou pleno com trabalho remoto; sênior, especialista e liderança ficam fora.',
      highlight: '> Regras determinísticas',
      isPrimary: false,
    },
    {
      step: '03',
      title: 'Classificação por Regras',
      desc: 'Título e descrição definem categoria (frontend, backend, fullstack, mobile) e as tecnologias citadas na vaga.',
      highlight: '> Categoria + stack',
      isPrimary: true, // Destaque azul central no figma
    },
    {
      step: '04',
      title: 'Deduplicação',
      desc: 'O identificador da vaga em cada fonte evita reenvio de vagas já catalogadas nas coletas seguintes.',
      highlight: '> Turso (libSQL) + Prisma',
      isPrimary: false,
    },
    {
      step: '05',
      title: 'Alerta e Catálogo',
      desc: 'Vagas novas da rodada são enviadas ao canal do Telegram e aparecem no catálogo web.',
      highlight: '> A cada coleta (1h)',
      isPrimary: false,
    },
  ];

  return (
    <section id="pipeline" className="py-20 bg-slate-50/50 border-b border-slate-100">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        {/* Cabeçalho */}
        <Reveal className="text-center max-w-3xl mx-auto mb-16 space-y-3">
          <span className="text-[11px] font-bold uppercase tracking-widest text-blue-600 font-mono">
            Como Funciona em 5 Etapas
          </span>
          <h2 className="text-3xl font-extrabold tracking-tight text-slate-900 sm:text-4xl">
            Da Coleta ao Alerta, sem Caixa-Preta
          </h2>
          <p className="text-base text-slate-600">
            Como as vagas coletadas são filtradas, catalogadas e enviadas para você.
          </p>
        </Reveal>

        {/* 5 Cards da Esteira com Stagger e Hover */}
        <motion.div
          variants={staggerContainerVariants}
          initial="hidden"
          whileInView="visible"
          viewport={{ once: true, margin: '-60px' }}
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4"
        >
          {steps.map((item) => (
            <motion.div
              key={item.step}
              variants={staggerItemVariants}
              whileHover={{
                y: -6,
                scale: 1.02,
                transition: { duration: 0.2 },
              }}
              className={`rounded-xl p-5 flex flex-col justify-between transition-colors ${
                item.isPrimary
                  ? 'border-2 border-blue-600 bg-white shadow-lg shadow-blue-500/10'
                  : 'border border-slate-200 bg-white hover:border-blue-400/80 hover:shadow-md'
              }`}
            >
              <div>
                <div
                  className={`inline-flex items-center justify-center rounded-lg px-2.5 py-1 text-xs font-bold font-mono mb-4 ${
                    item.isPrimary
                      ? 'bg-blue-600 text-white'
                      : 'border border-blue-200 bg-blue-50 text-blue-700'
                  }`}
                >
                  {item.step}
                </div>
                <h3 className="text-sm font-bold text-slate-900 mb-2">{item.title}</h3>
                <p className="text-xs text-slate-500 leading-relaxed mb-4">{item.desc}</p>
              </div>

              <div className="pt-3 border-t border-slate-100 text-[10px] font-mono font-semibold text-blue-600">
                {item.highlight}
              </div>
            </motion.div>
          ))}
        </motion.div>
      </div>
    </section>
  );
}
