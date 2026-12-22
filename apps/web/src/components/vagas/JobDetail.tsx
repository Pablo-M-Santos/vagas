'use client';

import { useEffect, useRef, useState } from 'react';
import {
  Building2,
  Check,
  Clock,
  ExternalLink,
  Globe2,
  Link2,
  MapPin,
  X,
} from 'lucide-react';
import { isNewJob, relativeTime } from '@/lib/format';
import {
  CATEGORY_LABELS,
  SENIORITY_LABELS,
  parseDescriptionBlocks,
  platformLabel,
  visibleStackLabels,
} from '@/lib/classification';
import type { JobDTO, JobDetailDTO } from '@/lib/types';

interface JobDetailProps {
  /** Vaga do card (abre na hora); a descrição completa vem da API. */
  job: JobDTO | null;
  onClose: () => void;
}

/**
 * Detalhe da vaga em drawer (lateral no desktop, folha inferior no mobile):
 * mantém filtros e posição da lista, fecha com Esc/clique fora/botão e
 * devolve o foco para o card. A descrição é texto puro renderizado pelo
 * React (sem HTML da fonte), então não há superfície de XSS.
 */
export function JobDetail({ job, onClose }: JobDetailProps) {
  const [result, setResult] = useState<{
    id: string;
    detail: JobDetailDTO | null;
    failed: boolean;
  } | null>(null);
  const [copied, setCopied] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const panelRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!job) return;

    const controller = new AbortController();
    fetch(`/api/jobs/${encodeURIComponent(job.id)}`, {
      signal: controller.signal,
      headers: { accept: 'application/json' },
    })
      .then(async (response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return (await response.json()) as JobDetailDTO;
      })
      .then((detail) => setResult({ id: job.id, detail, failed: false }))
      .catch((error: unknown) => {
        if (error instanceof Error && error.name === 'AbortError') return;
        setResult({ id: job.id, detail: null, failed: true });
      });

    return () => controller.abort();
  }, [job, attempt]);

  useEffect(() => {
    if (!job) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') onClose();
      if (event.key === 'Tab' && panelRef.current) {
        const focusables = panelRef.current.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled])',
        );
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    }

    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
      previouslyFocused?.focus?.();
    };
  }, [job, onClose]);

  if (!job) return null;

  const detail = result && result.id === job.id ? result.detail : null;
  const failed = Boolean(result && result.id === job.id && result.failed);
  const when = relativeTime(job.postedAt ?? job.createdAt);
  const isNew = isNewJob(job.postedAt, job.createdAt);
  const blocks = detail ? parseDescriptionBlocks(detail.description) : [];
  // Keywords do detalhe quando ele chegou; senão as do card (mesma vaga).
  const stackLabels = visibleStackLabels(detail?.keywords ?? job.keywords);

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard indisponível: o link continua na barra de endereço */
    }
  }

  return (
    <div className="fixed inset-0 z-50" role="presentation">
      <button
        type="button"
        aria-label="Fechar detalhes"
        onClick={onClose}
        className="absolute inset-0 h-full w-full cursor-default bg-slate-950/50 backdrop-blur-[2px]"
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={`Detalhes da vaga ${job.title}`}
        className="absolute inset-x-0 bottom-0 flex max-h-[92dvh] flex-col rounded-t-3xl bg-white shadow-2xl sm:inset-x-auto sm:right-0 sm:top-0 sm:h-full sm:max-h-none sm:w-[min(34rem,92vw)] sm:rounded-none"
      >
        <div className="flex items-start justify-between gap-4 border-b border-line px-6 py-5">
          <div className="flex flex-wrap items-center gap-1.5">
            {isNew ? (
              <span className="rounded-full bg-emerald-600 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wide text-white">
                Nova
              </span>
            ) : null}
            {job.seniority ? (
              <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-semibold text-indigo-700 ring-1 ring-inset ring-indigo-200">
                {SENIORITY_LABELS[job.seniority]}
              </span>
            ) : null}
            {job.category ? (
              <span className="rounded-full bg-slate-50 px-2.5 py-0.5 text-[11px] font-semibold text-slate-600 ring-1 ring-inset ring-slate-200">
                {CATEGORY_LABELS[job.category]}
              </span>
            ) : null}
            <span className="inline-flex items-center gap-1 rounded-full bg-teal-50 px-2.5 py-0.5 text-[11px] font-semibold text-teal-700 ring-1 ring-inset ring-teal-200">
              <Globe2 size={11} aria-hidden /> Remoto
            </span>
          </div>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-slate-500 transition-colors hover:bg-slate-100 hover:text-ink"
          >
            <X size={18} aria-hidden />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
          <h2 className="text-xl font-bold leading-snug tracking-tight text-ink">{job.title}</h2>
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm text-muted">
            <span className="inline-flex items-center gap-1.5 font-medium text-slate-700">
              <Building2 size={15} aria-hidden /> {job.company}
            </span>
            {job.location ? (
              <span className="inline-flex items-center gap-1.5">
                <MapPin size={15} aria-hidden /> {job.location}
              </span>
            ) : null}
            <span className="inline-flex items-center gap-1.5">
              <Clock size={15} aria-hidden /> {when}
            </span>
            <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-600">
              via {platformLabel(job.platform)}
            </span>
            {job.salary ? (
              <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-sm font-semibold text-emerald-700">
                {job.salary}
              </span>
            ) : null}
          </div>

          {stackLabels.length > 0 ? (
            <ul className="mt-4 flex flex-wrap gap-1.5" aria-label="Tecnologias">
              {stackLabels.map((label) => (
                <li
                  key={label}
                  className="rounded-md bg-accent-soft px-2 py-0.5 text-xs font-medium text-accent"
                >
                  {label}
                </li>
              ))}
            </ul>
          ) : null}

          <h3 className="mt-6 text-sm font-semibold uppercase tracking-wide text-muted">
            Descrição da vaga
          </h3>
          {detail ? (
            blocks.length > 0 ? (
              <div className="mt-3 space-y-3 text-sm leading-relaxed text-slate-700">
                {blocks.map((block, index) => {
                  if (block.type === 'heading') {
                    return (
                      <h4
                        key={index}
                        className="pt-2 text-sm font-bold text-ink first:pt-0"
                      >
                        {block.text}
                      </h4>
                    );
                  }
                  if (block.type === 'list') {
                    return (
                      <ul key={index} className="list-disc space-y-1.5 pl-5">
                        {block.items.map((item, itemIndex) => (
                          <li key={itemIndex} className="[overflow-wrap:anywhere]">
                            {item}
                          </li>
                        ))}
                      </ul>
                    );
                  }
                  return (
                    <p
                      key={index}
                      className="whitespace-pre-line [overflow-wrap:anywhere]"
                    >
                      {block.text}
                    </p>
                  );
                })}
              </div>
            ) : (
              <p className="mt-3 text-sm text-muted">
                A fonte não trouxe a descrição completa desta vaga. Veja todos os detalhes no
                anúncio original.
              </p>
            )
          ) : failed ? (
            <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
              <p>
                Não foi possível carregar a descrição agora. Você ainda pode abrir o anúncio
                original e se candidatar.
              </p>
              <button
                type="button"
                onClick={() => {
                  setResult(null);
                  setAttempt((value) => value + 1);
                }}
                className="mt-2.5 rounded-full border border-amber-300 bg-white px-3 py-1.5 text-xs font-semibold text-amber-800 transition-colors hover:border-amber-400"
              >
                Tentar de novo
              </button>
            </div>
          ) : (
            <div className="mt-3 space-y-2" aria-label="Carregando descrição">
              {Array.from({ length: 6 }).map((_, index) => (
                <div
                  key={index}
                  className="h-3.5 animate-pulse rounded bg-slate-100"
                  style={{ width: `${92 - index * 9}%` }}
                />
              ))}
            </div>
          )}
        </div>

        <div className="flex items-center gap-2 border-t border-line bg-white px-6 py-4">
          <a
            href={job.jobUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex flex-1 items-center justify-center gap-2 rounded-full bg-accent px-5 py-3 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-indigo-700"
          >
            Ver vaga e se candidatar
            <ExternalLink size={15} aria-hidden />
          </a>
          <button
            type="button"
            onClick={copyLink}
            className="inline-flex items-center gap-1.5 rounded-full border border-line px-4 py-3 text-sm font-semibold text-ink transition-colors hover:border-accent hover:text-accent"
            aria-live="polite"
          >
            {copied ? <Check size={15} aria-hidden /> : <Link2 size={15} aria-hidden />}
            {copied ? 'Copiado' : 'Compartilhar'}
          </button>
        </div>
      </div>
    </div>
  );
}
