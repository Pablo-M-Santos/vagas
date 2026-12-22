'use client';

import { Check, RotateCcw } from 'lucide-react';
import type { CountOption, FiltersResponse } from '@/lib/types';
import { MAX_JOB_AGE_DAYS, type JobsQueryInput } from '@/lib/filters';
import {
  CATEGORY_LABELS,
  SENIORITY_LABELS,
  platformLabel,
  type Category,
  type Seniority,
} from '@/lib/classification';

interface FilterSidebarProps {
  filters: JobsQueryInput;
  options: FiltersResponse | null;
  onChange: (patch: Partial<JobsQueryInput>) => void;
  onClear: () => void;
  className?: string;
}

function OptionList({
  title,
  options,
  selected,
  labelOf,
  onSelect,
  maxHeight = 'max-h-56',
}: {
  title: string;
  options: CountOption[] | null;
  selected: string | undefined;
  labelOf: (value: string) => string;
  onSelect: (value: string | undefined) => void;
  maxHeight?: string;
}) {
  return (
    <div>
      <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">{title}</h3>
      {options === null ? (
        <ul className="mt-3 space-y-2" aria-hidden>
          {Array.from({ length: 3 }).map((_, index) => (
            <li key={index} className="h-7 animate-pulse rounded-md bg-slate-100" />
          ))}
        </ul>
      ) : (
        <ul className={`mt-2 space-y-1 overflow-y-auto pr-1 ${maxHeight}`}>
          <li>
            <button
              type="button"
              onClick={() => onSelect(undefined)}
              aria-pressed={!selected}
              className={`flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-2 text-left text-sm transition-colors ${
                !selected
                  ? 'bg-accent-soft font-semibold text-accent'
                  : 'text-slate-600 hover:bg-slate-50'
              }`}
            >
              <span className="truncate">Todas</span>
              {!selected ? <Check size={14} aria-hidden /> : null}
            </button>
          </li>
          {options.map((option) => {
            const isSelected = selected === option.value;
            return (
              <li key={option.value}>
                <button
                  type="button"
                  onClick={() => onSelect(isSelected ? undefined : option.value)}
                  aria-pressed={isSelected}
                  className={`flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-2 text-left text-sm transition-colors ${
                    isSelected
                      ? 'bg-accent-soft font-semibold text-accent'
                      : 'text-slate-600 hover:bg-slate-50'
                  }`}
                  title={labelOf(option.value)}
                >
                  <span className="truncate">{labelOf(option.value)}</span>
                  <span
                    className={`shrink-0 rounded-full px-1.5 py-0.5 text-[11px] font-medium ${
                      isSelected ? 'bg-indigo-100 text-accent' : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {option.count}
                  </span>
                </button>
              </li>
            );
          })}
          {options.length === 0 ? (
            <li className="px-2.5 py-2 text-sm text-muted">Nada por aqui ainda.</li>
          ) : null}
        </ul>
      )}
    </div>
  );
}

/**
 * Filtros do catálogo: nível, área, fonte, stack, empresa e período.
 * Contagens seguem o mesmo corte de 7 dias da listagem.
 */
export function FilterSidebar({
  filters,
  options,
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

      <div className="mt-5 space-y-6">
        <OptionList
          title="Nível"
          options={options?.seniorities ?? null}
          selected={filters.seniority}
          labelOf={(value) => SENIORITY_LABELS[value as Seniority] ?? value}
          onSelect={(value) => onChange({ seniority: value as Seniority | undefined })}
        />
        <OptionList
          title="Área"
          options={options?.categories ?? null}
          selected={filters.category}
          labelOf={(value) => CATEGORY_LABELS[value as Category] ?? value}
          onSelect={(value) => onChange({ category: value as Category | undefined })}
        />
        <OptionList
          title="Fonte"
          options={options?.platforms ?? null}
          selected={filters.platform}
          labelOf={platformLabel}
          onSelect={(value) => onChange({ platform: value })}
        />
        <OptionList
          title="Stack"
          options={options?.keywords ?? null}
          selected={filters.stack}
          labelOf={(value) => value}
          onSelect={(value) => onChange({ stack: value })}
        />
        <OptionList
          title="Empresa"
          options={options?.companies ?? null}
          selected={filters.company}
          labelOf={(value) => value}
          onSelect={(value) => onChange({ company: value ?? '' })}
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
