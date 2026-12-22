'use client';

import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { Reveal, staggerContainerVariants, staggerItemVariants } from './Reveal';

export function FaqSection() {
  const faqs = [
    {
      q: 'Como o robô descarta vagas sênior disfarçadas de júnior?',
      a: 'Com regras determinísticas sobre título, localização e descrição: vagas sênior, especialista, de liderança, fora da área dev ou sem trabalho remoto são descartadas. É um filtro por regras, não uma garantia perfeita — por isso cada card mantém o link original para você conferir os requisitos.',
    },
    {
      q: 'Preciso pagar alguma mensalidade ou fornecer dados de cartão?',
      a: 'Não. O DevScout é gratuito e de código aberto, sem planos pagos ou paywall para acessar as vagas e os links de inscrição.',
    },
    {
      q: 'Como funciona o bot de alertas no Telegram?',
      a: 'A coleta roda de hora em hora. Ao fim de cada rodada, as vagas novas que passaram pelo filtro são enviadas ao canal com cargo, empresa e link direto da vaga.',
    },
    {
      q: 'O DevScout armazena meus dados pessoais ou currículo?',
      a: 'O DevScout não pede cadastro nem currículo. Ele só agrega vagas públicas de LinkedIn, InHire, Gupy, Greenhouse, Ashby e comunidades GitHub; a candidatura acontece na página original da vaga, fora do DevScout.',
    },
    {
      q: 'Posso contribuir com o código ou sugerir novas fontes de vagas?',
      a: 'Sim! O projeto tem código aberto no GitHub. Pull requests e issues com sugestões de novas fontes ou melhorias no filtro são bem-vindos.',
    },
  ];

  const [openIndex, setOpenIndex] = useState<number | null>(null);

  const toggle = (idx: number) => {
    setOpenIndex(openIndex === idx ? null : idx);
  };

  return (
    <section id="faq" className="py-20 bg-white border-b border-slate-100">
      <div className="mx-auto max-w-4xl px-4 sm:px-6 lg:px-8">
        {/* Cabeçalho */}
        <Reveal className="text-center max-w-2xl mx-auto mb-16 space-y-3">
          <span className="text-[11px] font-bold uppercase tracking-widest text-blue-600 font-mono">
            Transparência Técnica
          </span>
          <h2 className="text-3xl font-extrabold tracking-tight text-slate-900 sm:text-4xl">
            Perguntas Frequentes
          </h2>
          <p className="text-base text-slate-600">
            Tudo o que você precisa saber sobre a metodologia, privacidade e gratuidade do DevScout.
          </p>
        </Reveal>

        {/* Accordion com Stagger Reveal e Animação suave de abertura */}
        <motion.div
          variants={staggerContainerVariants}
          initial="hidden"
          whileInView="visible"
          viewport={{ once: true, margin: '-60px' }}
          className="space-y-3"
        >
          {faqs.map((faq, idx) => {
            const isOpen = openIndex === idx;
            return (
              <motion.div
                key={idx}
                variants={staggerItemVariants}
                className="rounded-xl border border-slate-200 bg-white transition-colors overflow-hidden hover:border-slate-300"
              >
                <button
                  type="button"
                  onClick={() => toggle(idx)}
                  className="w-full flex items-center justify-between p-4 sm:p-5 text-left text-sm sm:text-base font-semibold text-slate-900 hover:text-blue-600 cursor-pointer transition-colors"
                  aria-expanded={isOpen}
                >
                  <span>{faq.q}</span>
                  <ChevronDown
                    size={18}
                    className={`shrink-0 text-slate-400 transition-transform duration-300 ${
                      isOpen ? 'rotate-180 text-blue-600' : ''
                    }`}
                  />
                </button>

                <AnimatePresence initial={false}>
                  {isOpen && (
                    <motion.div
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: 'auto', opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
                      className="overflow-hidden"
                    >
                      <div className="px-4 pb-5 sm:px-5 text-sm text-slate-600 leading-relaxed border-t border-slate-100 pt-3">
                        {faq.a}
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </motion.div>
            );
          })}
        </motion.div>
      </div>
    </section>
  );
}
