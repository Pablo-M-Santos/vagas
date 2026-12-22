'use client';

import { useCallback, useEffect, useState } from 'react';
import { queryKey, toSearchParams, type JobsQueryInput } from '@/lib/filters';
import type { FiltersResponse, JobsResponse } from '@/lib/types';

interface JobsState {
  data: JobsResponse | null;
  loading: boolean;
  error: string | null;
}

/** Dado já resolvido no servidor (evita tela em branco no primeiro paint). */
export interface InitialData {
  jobs: JobsResponse | null;
  filters: FiltersResponse | null;
}

interface FetchResult {
  key: string;
  data: JobsResponse | null;
  error: string | null;
}

/**
 * Estado das vagas.
 *
 * A rota `/vagas` é um Server Component que consulta o SQLite a cada
 * navegação, então `initialJobs` já vem com os dados dos filtros atuais —
 * nesse caso não há nada a buscar. O fetch da API fica como fallback
 * (servidor fora do ar, ou quando a URL muda sem re-render do servidor).
 */
export function useJobs(filters: JobsQueryInput, initialJobs: JobsResponse | null): JobsState {
  const key = queryKey(filters);
  const [result, setResult] = useState<FetchResult | null>(null);

  useEffect(() => {
    if (initialJobs) return;

    const controller = new AbortController();
    let alive = true;
    const query = toSearchParams(filters).toString();

    fetch(`/api/jobs${query ? `?${query}` : ''}`, {
      signal: controller.signal,
      headers: { accept: 'application/json' },
      cache: 'no-store',
    })
      .then(async (response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return (await response.json()) as JobsResponse;
      })
      .then((json) => {
        if (alive) setResult({ key, data: json, error: null });
      })
      .catch((error: unknown) => {
        if (!alive || (error instanceof Error && error.name === 'AbortError')) return;
        setResult({
          key,
          data: null,
          error: 'Não foi possível carregar as vagas. Tente novamente.',
        });
      });

    return () => {
      alive = false;
      controller.abort();
    };
    // `filters` é memoizado por searchParams; `initialJobs` muda junto com
    // ele quando o servidor re-renderiza a rota.
  }, [filters, initialJobs, key]);

  if (initialJobs) return { data: initialJobs, loading: false, error: null };

  if (result && result.key === key) {
    return { data: result.data, loading: false, error: result.error };
  }

  // Filtro novo ainda sem resposta: mostramos o skeleton.
  return { data: null, loading: true, error: null };
}

export interface FilterOptionsState {
  /** Opções do modo atual (recentes/antigas), ou null se ainda não carregou. */
  options: FiltersResponse | null;
  loading: boolean;
  /** true quando /api/filters falhou: a sidebar mostra erro + retry. */
  error: boolean;
  retry: () => void;
}

/**
 * Opções dos filtros com contagem. As contagens seguem o mesmo corte de
 * idade da listagem: ao alternar "incluir antigas", busca as opções
 * daquele modo (o dado inicial do servidor vale para o modo em que a
 * página carregou).
 *
 * Falha de /api/filters NUNCA vira skeleton infinito (incidente
 * 22/12/2026): o erro é exposto para a sidebar mostrar mensagem e botão
 * "Tentar de novo", e os filtros por enum continuam utilizáveis sem
 * contagem enquanto isso.
 */
export function useFilterOptions(
  initial: FiltersResponse | null,
  includeOld = false,
): FilterOptionsState {
  const [initialIncludeOld] = useState(includeOld);
  const [cache, setCache] = useState<Partial<Record<'recent' | 'old', FiltersResponse>>>(
    () =>
      initial
        ? { [initialIncludeOld ? 'old' : 'recent']: initial }
        : {},
  );
  const [failed, setFailed] = useState<Partial<Record<'recent' | 'old', boolean>>>({});
  const [attempt, setAttempt] = useState(0);

  const mode = includeOld ? 'old' : 'recent';
  const options = cache[mode] ?? null;
  const error = Boolean(failed[mode]) && !options;

  useEffect(() => {
    if (cache[mode] || failed[mode]) return;

    let alive = true;
    const query = includeOld ? '?incluirAntigas=1' : '';

    fetch(`/api/filters${query}`, { headers: { accept: 'application/json' } })
      .then(async (response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return (await response.json()) as FiltersResponse;
      })
      .then((json) => {
        if (alive) setCache((prev) => ({ ...prev, [mode]: json }));
      })
      .catch(() => {
        if (alive) setFailed((prev) => ({ ...prev, [mode]: true }));
      });

    return () => {
      alive = false;
    };
  }, [cache, failed, includeOld, mode, attempt]);

  const retry = useCallback(() => {
    setFailed((prev) => ({ ...prev, [mode]: false }));
    setAttempt((value) => value + 1);
  }, [mode]);

  return { options, loading: !options && !error, error, retry };
}
