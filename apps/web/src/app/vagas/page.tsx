import type { Metadata } from 'next';
import { Suspense } from 'react';
import { Header } from '@/components/Header';
import { Footer } from '@/components/Footer';
import { JobsSkeleton } from '@/components/vagas/JobsSkeleton';
import { parseJobsQuery } from '@/lib/filters';
import { fetchFilterOptions, fetchJobsPage } from '@/lib/jobs-query';
import type { JobsResponse } from '@/lib/types';
import { JobsView, type JobsInitialData } from './JobsView';

export const metadata: Metadata = {
  title: 'Vagas de TI',
  description:
    'Vagas dev remotas de estágio, júnior e pleno da última semana, de 6 fontes: filtre por nível, área, stack, empresa e fonte, veja os detalhes e candidate-se na origem.',
};

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function toUrlSearchParams(sp: Record<string, string | string[] | undefined>): URLSearchParams {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(sp)) {
    if (typeof value === 'string') params.set(key, value);
    else if (Array.isArray(value) && typeof value[0] === 'string') params.set(key, value[0]);
  }
  return params;
}

/** Consulta o SQLite direto (sem passar pela API) para hidratar a primeira renderização. */
async function loadInitialData(sp: Record<string, string | string[] | undefined>): Promise<JobsInitialData> {
  const input = parseJobsQuery(toUrlSearchParams(sp));

  // Vagas e filtros são independentes: se só um falhar, o outro ainda
  // renderiza no SSR (antes, Promise.all descartava os dois e a sidebar
  // ficava em skeleton para sempre quando /api/filters quebrava).
  const [pageResult, filtersResult] = await Promise.allSettled([
    fetchJobsPage(input),
    fetchFilterOptions(input.includeOld),
  ]);

  let jobs: JobsResponse | null = null;
  if (pageResult.status === 'fulfilled') {
    const page = pageResult.value;
    jobs = {
      data: page.jobs,
      meta: {
        total: page.total,
        page: page.page,
        pageSize: input.pageSize,
        pages: Math.max(1, Math.ceil(page.total / input.pageSize)),
      },
    };
  } else {
    console.error('[vagas/ssr] vagas', pageResult.reason);
  }

  let filters: JobsInitialData['filters'] = null;
  if (filtersResult.status === 'fulfilled') {
    filters = filtersResult.value;
  } else {
    console.error('[vagas/ssr] filtros', filtersResult.reason);
  }

  return { jobs, filters };
}

function ListFallback() {
  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-10 sm:px-6">
      <JobsSkeleton count={5} />
    </div>
  );
}

export default async function VagasPage({ searchParams }: { searchParams: SearchParams }) {
  const initial = await loadInitialData(await searchParams);

  return (
    <div className="flex min-h-screen flex-col">
      <Header variant="jobs" />
      <Suspense fallback={<ListFallback />}>
        <JobsView initial={initial} />
      </Suspense>
      <Footer />
    </div>
  );
}
