'use client';

import { Building2, ChevronRight, Clock, ExternalLink, Globe2, MapPin } from 'lucide-react';
import { isNewJob, relativeTime } from '@/lib/format';
import {
  CATEGORY_LABELS,
  SENIORITY_LABELS,
  platformLabel,
  visibleStackLabels,
} from '@/lib/classification';
import type { JobDTO } from '@/lib/types';

interface JobCardProps {
  job: JobDTO;
  onOpen: (job: JobDTO) => void;
}

const SENIORITY_STYLES: Record<string, string> = {
  ESTAGIO: 'bg-violet-50 text-violet-700 ring-violet-200',
  TRAINEE: 'bg-violet-50 text-violet-700 ring-violet-200',
  JUNIOR: 'bg-sky-50 text-sky-700 ring-sky-200',
  PLENO: 'bg-indigo-50 text-indigo-700 ring-indigo-200',
};

function Badge({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${className}`}
    >
      {children}
    </span>
  );
}

/**
 * Card escaneável: badges de nível/área/remoto/frescor no topo, título que
 * abre o detalhe (drawer), empresa, stack em chips e CTA claro. O link
 * externo continua a um clique, sem sair da lista para ler a descrição.
 */
export function JobCard({ job, onOpen }: JobCardProps) {
  const when = relativeTime(job.postedAt ?? job.createdAt);
  const isNew = isNewJob(job.postedAt, job.createdAt);
  const initial = job.company.trim().charAt(0).toUpperCase() || '?';
  const stackLabels = visibleStackLabels(job.keywords);

  return (
    <article className="group relative rounded-2xl border border-line bg-white p-5 shadow-sm transition-all duration-300 hover:-translate-y-0.5 hover:border-indigo-300 hover:shadow-lg hover:shadow-indigo-100">
      <div className="flex flex-wrap items-center gap-1.5" aria-label="Resumo da vaga">
        {isNew ? (
          <Badge className="bg-emerald-600 font-bold uppercase tracking-wide text-white ring-emerald-600">
            Nova
          </Badge>
        ) : null}
        {job.seniority ? (
          <Badge className={SENIORITY_STYLES[job.seniority]}>
            {SENIORITY_LABELS[job.seniority]}
          </Badge>
        ) : null}
        {job.category ? (
          <Badge className="bg-slate-50 text-slate-600 ring-slate-200">
            {CATEGORY_LABELS[job.category]}
          </Badge>
        ) : null}
        <Badge className="bg-teal-50 text-teal-700 ring-teal-200">
          <Globe2 size={11} aria-hidden /> Remoto
        </Badge>
        <span className="ml-auto inline-flex items-center gap-1 text-xs text-muted">
          <Clock size={12} aria-hidden /> {when}
        </span>
      </div>

      <div className="mt-3.5 flex items-start gap-3.5">
        <span
          aria-hidden
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-blue-600 text-base font-bold text-white shadow-sm"
        >
          {initial}
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="text-base font-semibold leading-snug text-ink">
            <button
              type="button"
              onClick={() => onOpen(job)}
              className="text-left underline-offset-4 transition-colors hover:text-accent hover:underline"
              aria-haspopup="dialog"
            >
              {job.title}
            </button>
          </h3>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted">
            <span className="inline-flex items-center gap-1.5 font-medium text-slate-700">
              <Building2 size={14} aria-hidden />
              {job.company}
            </span>
            {job.location ? (
              <>
                <span aria-hidden className="h-1 w-1 rounded-full bg-slate-300" />
                <span className="inline-flex items-center gap-1.5">
                  <MapPin size={14} aria-hidden />
                  {job.location}
                </span>
              </>
            ) : null}
          </div>
        </div>
        {job.salary ? (
          <span className="shrink-0 rounded-full bg-emerald-50 px-3 py-1 text-sm font-semibold text-emerald-700">
            {job.salary}
          </span>
        ) : null}
      </div>

      {stackLabels.length > 0 ? (
        <ul className="mt-3.5 flex flex-wrap gap-1.5" aria-label="Tecnologias">
          {stackLabels.slice(0, 8).map((label) => (
            <li
              key={label}
              className="rounded-md bg-accent-soft px-2 py-0.5 text-xs font-medium text-accent"
            >
              {label}
            </li>
          ))}
          {stackLabels.length > 8 ? (
            <li className="rounded-md bg-slate-50 px-2 py-0.5 text-xs font-medium text-muted">
              +{stackLabels.length - 8}
            </li>
          ) : null}
        </ul>
      ) : null}

      <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-line pt-3.5">
        <span className="inline-flex items-center rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-600">
          via {platformLabel(job.platform)}
        </span>
        <span className="ml-auto flex items-center gap-2">
          <button
            type="button"
            onClick={() => onOpen(job)}
            className="inline-flex items-center gap-1 rounded-full border border-line px-3.5 py-1.5 text-sm font-semibold text-ink transition-colors hover:border-accent hover:text-accent"
            aria-haspopup="dialog"
          >
            Ver detalhes
            <ChevronRight size={14} aria-hidden />
          </button>
          <a
            href={job.jobUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded-full bg-accent px-3.5 py-1.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-indigo-700"
          >
            Candidatar-se
            <ExternalLink size={13} aria-hidden />
            <span className="sr-only">em {platformLabel(job.platform)}, em nova aba</span>
          </a>
        </span>
      </div>
    </article>
  );
}
