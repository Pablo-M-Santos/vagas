export function Footer() {
  return (
    <footer className="mt-auto border-t border-slate-200 bg-white text-slate-600">
      <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-8 pb-10 border-b border-slate-100">
          {/* Coluna 1: Marca */}
          <div className="md:col-span-6 space-y-4">
            <div className="flex items-center gap-2 font-bold tracking-tight text-slate-900 text-lg">
              <span className="flex h-6 w-6 items-center justify-center rounded bg-blue-600 text-white font-mono text-xs">
                DS
              </span>
              <span>DevScout</span>
            </div>
            <p className="text-xs text-slate-500 max-w-md leading-relaxed">
              Coleta automática de vagas remotas de estágio, júnior e pleno no
              LinkedIn e no InHire, com alertas no Telegram e catálogo web.
            </p>
            <div className="text-[11px] font-mono text-blue-600 flex items-center gap-1.5 pt-1">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
              COLETA A CADA 2H • LINKEDIN + INHIRE
            </div>
          </div>

          {/* Coluna 2: Navegação */}
          <div className="md:col-span-3 space-y-3">
            <h4 className="text-xs font-bold uppercase tracking-wider text-slate-900 font-mono">
              Navegação
            </h4>
            <ul className="space-y-2 text-xs">
              <li>
                <a href="#pipeline" className="hover:text-blue-600 transition-colors">
                  Pipeline Operacional
                </a>
              </li>
              <li>
                <a href="#radar" className="hover:text-blue-600 transition-colors">
                  Radar de Oportunidades
                </a>
              </li>
              <li>
                <a href="#tech-radar" className="hover:text-blue-600 transition-colors">
                  Tech Radar de Requisitos
                </a>
              </li>
              <li>
                <a href="#stack" className="hover:text-blue-600 transition-colors">
                  Arquitetura &amp; Stack
                </a>
              </li>
            </ul>
          </div>

          {/* Coluna 3: Comunidade & Código */}
          <div className="md:col-span-3 space-y-3">
            <h4 className="text-xs font-bold uppercase tracking-wider text-slate-900 font-mono">
              Comunidade &amp; Código
            </h4>
            <ul className="space-y-2 text-xs">
              <li>
                <a
                  href="https://github.com/Pablo-M-Santos/vagas"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="hover:text-blue-600 transition-colors"
                >
                  Repositório GitHub
                </a>
              </li>
              <li>
                <a
                  href="https://t.me"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="hover:text-blue-600 transition-colors"
                >
                  Canal Telegram Alerts
                </a>
              </li>
              <li>
                <a href="#faq" className="hover:text-blue-600 transition-colors">
                  Documentação Técnica
                </a>
              </li>
              <li>
                <a href="#faq" className="hover:text-blue-600 transition-colors">
                  Diretrizes de Contribuição
                </a>
              </li>
            </ul>
          </div>
        </div>

        {/* Rodapé Final */}
        <div className="pt-6 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-500 font-mono">
          <p>© 2025-2026 DevScout. Projeto de código aberto e gratuito.</p>
          <div className="flex items-center gap-4 text-[11px] text-slate-400">
            <span>FONTES: LINKEDIN + INHIRE</span>
            <span>COLETA: A CADA 2H</span>
          </div>
        </div>
      </div>
    </footer>
  );
}
