'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { CalendarClock, Globe2, Radar, SlidersHorizontal } from 'lucide-react';
import { useJobFilters } from '@/hooks/useJobFilters';
import { useFilterOptions, useJobs, type InitialData } from '@/hooks/useJobs';
import { activeFilters, SORT_KEYS } from '@/lib/filters';
import { SENIORITIES, SENIORITY_LABELS, type Seniority } from '@/lib/classification';
import type { JobDTO, SortKey } from '@/lib/types';
import { SearchBar } from '@/components/vagas/SearchBar';
import { FilterChips } from '@/components/vagas/FilterChips';
import { FilterSidebar } from '@/components/vagas/FilterSidebar';
import { JobDetail } from '@/components/vagas/JobDetail';
import { JobList } from '@/components/vagas/JobList';
import { Pagination } from '@/components/vagas/Pagination';

const SORT_LABELS: Record<SortKey, string> = {
  recent: 'Mais recentes',
  company: 'Empresa (A-Z)',
  title: 'Título (A-Z)',
};

function pluralVagas(count: number): string {
  return `${count} ${count === 1 ? 'vaga encontrada' : 'vagas encontradas'}`;
}

export type JobsInitialData = InitialData;

/**
 * Fluxo do catálogo pensado para quem chega agora:
 * entender (cabeçalho + garantias) → filtrar (busca, nível, sidebar) →
 * escanear cards → abrir o detalhe sem perder a lista → candidatar-se.
 * Filtros vivem na URL; a vaga aberta também (?vaga=id, compartilhável).
 */
export function JobsView({ initial }: { initial: JobsInitialData }) {
  const { filters, update, goToPage, clear } = useJobFilters();
  const { data, loading, error } = useJobs(filters, initial.jobs);
  const {
    options,
    loading: filtersLoading,
    error: filtersError,
    retry: retryFilters,
  } = useFilterOptions(initial.filters, Boolean(filters.includeOld));
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [selected, setSelected] = useState<JobDTO | null>(null);
  const resultsRef = useRef<HTMLElement>(null);

  const total = data?.meta.total ?? 0;
  const activeCount = activeFilters(filters).length;

  // Ao trocar de página, volta o foco para o topo da lista.
  useEffect(() => {
    if (filters.page > 1) {
      resultsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [filters.page]);

  const openJob = useCallback((job: JobDTO) => {
    setSelected(job);
    const url = new URL(window.location.href);
    url.searchParams.set('vaga', job.id);
    window.history.replaceState(null, '', url);
  }, []);

  const closeJob = useCallback(() => {
    setSelected(null);
    const url = new URL(window.location.href);
    url.searchParams.delete('vaga');
    window.history.replaceState(null, '', url);
  }, []);

  // Link compartilhado (?vaga=id): abre o detalhe direto, mesmo fora da página atual.
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('vaga');
    if (!id) return;
    let alive = true;
    fetch(`/api/jobs/${encodeURIComponent(id)}`, { headers: { accept: 'application/json' } })
      .then(async (response) => (response.ok ? ((await response.json()) as JobDTO) : null))
      .then((job) => {
        if (alive && job) setSelected(job);
      })
      .catch(() => {
        /* link inválido: a lista continua utilizável */
      });
    return () => {
      alive = false;
    };
    // Só na chegada à página; depois quem manda é o clique no card.
  }, []);

  return (
    <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6">
      <header className="rounded-3xl border border-indigo-100 bg-gradient-to-br from-indigo-50 via-white to-blue-50 px-6 py-7 sm:px-8">
        <p className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-widest text-accent">
          <Radar size={14} aria-hidden /> Dev Scout · catálogo ao vivo
        </p>
        <h1 className="mt-2 text-3xl font-bold tracking-tight text-ink sm:text-4xl">
          Vagas dev remotas, sem ruído
        </h1>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted sm:text-base">
          Estágio, júnior e pleno coletados de 6 fontes e filtrados automaticamente.
          Clique numa vaga para ler os detalhes aqui mesmo e candidate-se no anúncio original.
        </p>
        <ul className="mt-4 flex flex-wrap gap-2 text-xs font-semibold text-slate-600">
          <li className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 ring-1 ring-inset ring-line">
            <CalendarClock size={13} aria-hidden className="text-accent" />
            Só vagas da última semana
          </li>
          <li className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 ring-1 ring-inset ring-line">
            <Globe2 size={13} aria-hidden className="text-accent" />
            100% remoto · Brasil
          </li>
          <li className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 ring-1 ring-inset ring-line">
            Atualiza de hora em hora
          </li>
        </ul>

        <div className="mt-6 flex items-center gap-2">
          <SearchBar value={filters.q ?? ''} onSearch={(query) => update({ q: query })} />
          <button
            type="button"
            onClick={() => setFiltersOpen((open) => !open)}
            aria-expanded={filtersOpen}
            className="inline-flex shrink-0 items-center gap-2 rounded-full border border-line bg-white px-4 py-3 text-sm font-semibold text-ink transition-colors hover:border-accent hover:text-accent lg:hidden"
          >
            <SlidersHorizontal size={16} aria-hidden />
            Filtros
            {activeCount > 0 ? (
              <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-accent px-1.5 text-[11px] font-bold text-white">
                {activeCount}
              </span>
            ) : null}
          </button>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2" role="group" aria-label="Filtrar por nível">
          <button
            type="button"
            onClick={() => update({ seniority: undefined })}
            aria-pressed={!filters.seniority}
            className={`rounded-full px-4 py-2 text-sm font-semibold transition-colors ${
              !filters.seniority
                ? 'bg-ink text-white'
                : 'bg-white text-slate-600 ring-1 ring-inset ring-line hover:text-accent'
            }`}
          >
            Todos os níveis
          </button>
          {SENIORITIES.map((seniority: Seniority) => {
            const count = options?.seniorities.find((option) => option.value === seniority)?.count;
            const isSelected = filters.seniority === seniority;
            return (
              <button
                key={seniority}
                type="button"
                onClick={() => update({ seniority: isSelected ? undefined : seniority })}
                aria-pressed={isSelected}
                className={`rounded-full px-4 py-2 text-sm font-semibold transition-colors ${
                  isSelected
                    ? 'bg-accent text-white'
                    : 'bg-white text-slate-600 ring-1 ring-inset ring-line hover:text-accent'
                }`}
              >
                {SENIORITY_LABELS[seniority]}
                {count !== undefined ? (
                  <span className={isSelected ? 'text-indigo-200' : 'text-muted'}> · {count}</span>
                ) : null}
              </button>
            );
          })}
        </div>
      </header>

      <div className="mt-6 flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <p className="text-sm text-muted" aria-live="polite">
          {loading ? (
            'Buscando vagas…'
          ) : error ? (
            // Em erro não mostramos "0 vagas": zero é resultado, não falha.
            'Não foi possível carregar as vagas agora.'
          ) : (
            <>
              <strong className="font-semibold text-ink">{pluralVagas(total)}</strong>
              {filters.includeOld ? ' (incluindo antigas)' : ' na última semana'}
            </>
          )}
        </p>
        <label className="flex items-center gap-2 text-sm text-muted">
          Ordenar
          <select
            value={filters.sort}
            onChange={(event) => update({ sort: event.target.value as SortKey })}
            className="rounded-lg border border-line bg-white px-3 py-2 text-sm font-medium text-ink transition-colors focus:border-accent focus:outline-none"
          >
            {SORT_KEYS.map((sort) => (
              <option key={sort} value={sort}>
                {SORT_LABELS[sort]}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="mt-3">
        <FilterChips filters={filters} onChange={update} onClear={clear} />
      </div>

      <div className="mt-4 grid gap-6 lg:grid-cols-[260px_minmax(0,1fr)]">
        <aside className={`${filtersOpen ? 'block' : 'hidden'} lg:block`}>
          <FilterSidebar
            filters={filters}
            options={options}
            loading={filtersLoading}
            error={filtersError}
            onRetry={retryFilters}
            onChange={update}
            onClear={clear}
            className="lg:sticky lg:top-24"
          />
        </aside>

        <section ref={resultsRef} className="min-w-0 scroll-mt-24">
          <h2 className="sr-only">Resultados</h2>
          {error ? (
            <div
              role="alert"
              className="rounded-2xl border border-rose-200 bg-rose-50 px-5 py-6 text-sm text-rose-700"
            >
              <p className="font-semibold">Algo deu errado ao carregar as vagas.</p>
              <p className="mt-1">{error} Se persistir, recarregue a página em alguns minutos.</p>
            </div>
          ) : (
            <JobList
              jobs={data?.data ?? []}
              loading={loading}
              hasFilters={activeCount > 0}
              onClear={clear}
              onOpen={openJob}
            />
          )}

          {!error && data ? (
            <Pagination page={data.meta.page} pages={data.meta.pages} onPageChange={goToPage} />
          ) : null}
        </section>
      </div>

      <JobDetail job={selected} onClose={closeJob} />
    </main>
  );
}
