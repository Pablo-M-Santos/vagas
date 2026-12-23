'use client';

import { useMemo, useState } from 'react';
import { AlertTriangle, Check, RotateCcw, Search } from 'lucide-react';
import type { FiltersResponse } from '@/lib/types';
import { MAX_JOB_AGE_DAYS, type JobsQueryInput } from '@/lib/filters';
import {
  CATEGORIES,
  CATEGORY_LABELS,
  PLATFORMS,
  SENIORITIES,
  SENIORITY_LABELS,
  platformLabel,
  stackLabel,
  type Category,
  type Seniority,
} from '@/lib/classification';

interface FilterSidebarProps {
  filters: JobsQueryInput;
  options: FiltersResponse | null;
  /** Contagens ainda carregando (só afeta stack/empresa). */
  loading?: boolean;
  /** /api/filters falhou: mostra erro + retry, enums seguem utilizáveis. */
  error?: boolean;
  onRetry?: () => void;
  onChange: (patch: Partial<JobsQueryInput>) => void;
  onClear: () => void;
  className?: string;
}

/** count null = contagem desconhecida (API fora); 0 = sem vagas, desabilita. */
interface SidebarOption {
  value: string;
  count: number | null;
}

/**
 * Opções de um filtro por enum: sempre todas, na ordem lógica, com a
 * contagem quando a API respondeu. Sem contagem (API fora ou carregando)
 * a opção continua clicável — filtrar não pode depender das contagens.
 */
function enumOptions(
  values: string[],
  counted: Array<{ value: string; count: number }> | undefined,
): SidebarOption[] {
  return values.map((value) => ({
    value,
    count: counted ? (counted.find((option) => option.value === value)?.count ?? 0) : null,
  }));
}

function fold(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function OptionList({
  title,
  options,
  selected,
  labelOf,
  onSelect,
  totalCount,
  searchable = false,
  searchPlaceholder,
  emptyText = 'Nada por aqui ainda.',
  loading = false,
  maxHeight = 'max-h-56',
}: {
  title: string;
  options: SidebarOption[];
  selected: string | undefined;
  labelOf: (value: string) => string;
  onSelect: (value: string | undefined) => void;
  /** Total do catálogo no corte atual, exibido em "Todas". */
  totalCount?: number | null;
  searchable?: boolean;
  searchPlaceholder?: string;
  emptyText?: string;
  loading?: boolean;
  maxHeight?: string;
}) {
  const [search, setSearch] = useState('');

  const visible = useMemo(() => {
    if (!searchable || !search.trim()) return options;
    const term = fold(search);
    const matching = options.filter((option) => fold(labelOf(option.value)).includes(term));
    // A empresa selecionada continua visível mesmo fora da busca.
    if (selected && !matching.some((option) => option.value === selected)) {
      const selectedOption = options.find((option) => option.value === selected);
      if (selectedOption) return [selectedOption, ...matching];
    }
    return matching;
  }, [labelOf, options, search, searchable, selected]);

  const rowClass = (active: boolean, disabled: boolean) =>
    `flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-2 text-left text-sm transition-colors ${
      active
        ? 'bg-accent-soft font-semibold text-accent'
        : disabled
          ? 'cursor-not-allowed text-slate-400'
          : 'text-slate-600 hover:bg-slate-50'
    }`;

  const countBadge = (count: number | null, active: boolean) =>
    count === null ? null : (
      <span
        className={`shrink-0 rounded-full px-1.5 py-0.5 text-[11px] font-medium ${
          active ? 'bg-indigo-100 text-accent' : 'bg-slate-100 text-slate-600'
        }`}
      >
        {count}
      </span>
    );

  return (
    <div>
      <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">{title}</h3>
      {searchable && options.length > 8 ? (
        <div className="relative mt-2">
          <Search
            size={14}
            aria-hidden
            className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400"
          />
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={searchPlaceholder ?? 'Buscar…'}
            aria-label={searchPlaceholder ?? `Buscar em ${title}`}
            className="w-full rounded-md border border-line bg-white py-1.5 pl-8 pr-2 text-sm text-ink placeholder:text-slate-400 focus:border-accent focus:outline-none"
          />
        </div>
      ) : null}
      <ul className={`mt-2 space-y-1 overflow-y-auto pr-1 ${maxHeight}`}>
        <li>
          <button
            type="button"
            onClick={() => onSelect(undefined)}
            aria-pressed={!selected}
            className={rowClass(!selected, false)}
          >
            <span className="flex min-w-0 items-center gap-1.5">
              <span className="truncate">Todas</span>
              {!selected ? <Check size={14} aria-hidden className="shrink-0" /> : null}
            </span>
            {countBadge(totalCount ?? null, !selected)}
          </button>
        </li>
        {visible.map((option) => {
          const isSelected = selected === option.value;
          const disabled = option.count === 0 && !isSelected;
          return (
            <li key={option.value}>
              <button
                type="button"
                onClick={() => onSelect(isSelected ? undefined : option.value)}
                aria-pressed={isSelected}
                disabled={disabled}
                className={rowClass(isSelected, disabled)}
                title={disabled ? 'Nenhuma vaga com esse filtro no período' : labelOf(option.value)}
              >
                <span className="truncate">{labelOf(option.value)}</span>
                {countBadge(option.count, isSelected)}
              </button>
            </li>
          );
        })}
        {visible.length === 0 ? (
          <li className="px-2.5 py-2 text-sm text-muted">
            {loading ? 'Carregando…' : search.trim() ? 'Nada encontrado nessa busca.' : emptyText}
          </li>
        ) : null}
      </ul>
    </div>
  );
}

/**
 * Filtros do catálogo: nível, área, fonte, stack, empresa e período.
 * Contagens seguem o mesmo corte de 7 dias da listagem. Se as contagens
 * falharem, nível/área/fonte continuam filtrando (sem número) e o erro
 * aparece com botão de tentar de novo — nunca skeleton infinito.
 */
export function FilterSidebar({
  filters,
  options,
  loading = false,
  error = false,
  onRetry,
  onChange,
  onClear,
  className,
}: FilterSidebarProps) {
  const hasActiveFilters = Boolean(
    filters.q ||
      filters.company ||
      filters.seniority ||
      filters.platform ||
      filters.category ||
      filters.stack ||
      filters.sort !== 'recent' ||
      filters.includeOld,
  );

  const totalCount = options?.total ?? null;
  const stackOptions: SidebarOption[] = (options?.keywords ?? []).map((option) => ({
    value: option.value,
    count: option.count,
  }));
  const companyOptions: SidebarOption[] = (options?.companies ?? []).map((option) => ({
    value: option.value,
    count: option.count,
  }));

  return (
    <div className={`rounded-2xl border border-line bg-white p-5 shadow-sm ${className ?? ''}`}>
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold text-ink">Filtros</h2>
        {hasActiveFilters ? (
          <button
            type="button"
            onClick={onClear}
            className="inline-flex items-center gap-1 text-xs font-semibold text-muted transition-colors hover:text-accent"
          >
            <RotateCcw size={12} aria-hidden />
            Limpar
          </button>
        ) : null}
      </div>

      {error ? (
        <div
          role="alert"
          className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-3 text-sm text-amber-800"
        >
          <p className="flex items-start gap-2">
            <AlertTriangle size={16} aria-hidden className="mt-0.5 shrink-0" />
            <span>
              Não foi possível carregar as contagens dos filtros. Você ainda pode filtrar por
              nível, área e fonte.
            </span>
          </p>
          {onRetry ? (
            <button
              type="button"
              onClick={onRetry}
              className="mt-2.5 inline-flex items-center gap-1.5 rounded-full border border-amber-300 bg-white px-3 py-1.5 text-xs font-semibold text-amber-800 transition-colors hover:border-amber-400"
            >
              <RotateCcw size={12} aria-hidden />
              Tentar de novo
            </button>
          ) : null}
        </div>
      ) : null}

      <div className="mt-5 space-y-6">
        <OptionList
          title="Nível"
          options={enumOptions(SENIORITIES, options?.seniorities)}
          selected={filters.seniority}
          labelOf={(value) => SENIORITY_LABELS[value as Seniority] ?? value}
          onSelect={(value) => onChange({ seniority: value as Seniority | undefined })}
          totalCount={totalCount}
        />
        <OptionList
          title="Área"
          options={enumOptions(CATEGORIES, options?.categories)}
          selected={filters.category}
          labelOf={(value) => CATEGORY_LABELS[value as Category] ?? value}
          onSelect={(value) => onChange({ category: value as Category | undefined })}
          totalCount={totalCount}
        />
        <OptionList
          title="Fonte"
          options={enumOptions(PLATFORMS, options?.platforms)}
          selected={filters.platform}
          labelOf={platformLabel}
          onSelect={(value) => onChange({ platform: value })}
          totalCount={totalCount}
        />
        <OptionList
          title="Stack"
          options={stackOptions}
          selected={filters.stack}
          labelOf={stackLabel}
          onSelect={(value) => onChange({ stack: value })}
          totalCount={totalCount}
          loading={loading}
          emptyText={error ? 'Stacks indisponíveis no momento.' : 'Nada por aqui ainda.'}
        />
        <OptionList
          title="Empresa"
          options={companyOptions}
          selected={filters.company}
          labelOf={(value) => value}
          onSelect={(value) => onChange({ company: value ?? '' })}
          totalCount={totalCount}
          searchable
          searchPlaceholder="Buscar empresa…"
          loading={loading}
          emptyText={error ? 'Empresas indisponíveis no momento.' : 'Nada por aqui ainda.'}
          maxHeight="max-h-72"
        />
      </div>

      <div className="mt-6 border-t border-line pt-4">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">Período</h3>
        <label className="mt-3 flex cursor-pointer items-start gap-2.5 text-sm text-slate-600">
          <input
            type="checkbox"
            checked={Boolean(filters.includeOld)}
            onChange={(event) => onChange({ includeOld: event.target.checked })}
            className="mt-0.5 h-4 w-4 shrink-0 accent-indigo-600"
          />
          <span>
            Incluir vagas com mais de {MAX_JOB_AGE_DAYS} dias
            <span className="mt-0.5 block text-xs text-muted">
              Por padrão mostramos só as recentes.
            </span>
          </span>
        </label>
      </div>
    </div>
  );
}
