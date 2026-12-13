'use client';

import * as React from 'react';
import { cn } from '../lib/utils';
import { SkeletonBlock } from '../skeleton';
import { Alert, AlertTitle } from './Alert';
import { Button } from './Button';

/**
 * Línea de tiempo de solo lectura (contrato DS 2026-12-08 §4.4). Es `PortalTimeline`, contrato
 * congelado v1.1 de `docs/specs/2026-11-16-mod05-mod12-equipos-del-suscriptor.md` §3.1: misma API y
 * mismo comportamiento con las clases pasadas a tokens. Las etiquetas de cada evento las traduce
 * quien la usa. No sustituye a `LifecycleTimeline` (§3.21).
 */
export interface TimelineItem {
  id: string;
  /** Etiqueta ya traducida por quien la usa. */
  title: string;
  /** ISO 8601; va a `<time dateTime>`. */
  at: string;
  detail?: React.ReactNode | undefined;
  meta?: React.ReactNode | undefined;
  /** `Button size="sm"` o un enlace con `interactiveFocusClassName`. */
  action?: React.ReactNode | undefined;
  /** Por defecto `'past'`. */
  tone?: 'current' | 'past' | undefined;
}

export interface TimelineProps {
  /** `aria-label` del `<ol>`. */
  label: string;
  items: readonly TimelineItem[];
  /** `EmptyState embedded`; vacío y filtro sin resultados los decide quien la usa. */
  empty: React.ReactNode;
  busy?: boolean | undefined;
  /** Título del `Alert` de error. */
  error?: string | null | undefined;
  onRetry?: (() => void) | undefined;
  /** Título de la sección, con `tabIndex={-1}`; recibe el foco al reintentar. */
  headingRef?: React.RefObject<HTMLElement | null> | undefined;
  hasMore?: boolean | undefined;
  onLoadMore?: (() => void) | undefined;
  loadingMore?: boolean | undefined;
  /** Por defecto es-CO con `dateStyle` y `timeStyle` `'short'`. */
  formatAt?: ((iso: string) => string) | undefined;
  className?: string | undefined;
}

const dateFormatter = new Intl.DateTimeFormat('es-CO', { dateStyle: 'short', timeStyle: 'short' });

/** Ante un valor no parseable devuelve el valor crudo. */
function formatAtDefault(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : dateFormatter.format(date);
}

/** Lista con la línea vertical decorativa; los nodos cuelgan a su izquierda. */
const listClassName = cn(
  'relative space-y-4 pl-6',
  'before:absolute before:inset-y-1 before:left-1.5 before:w-px before:-translate-x-1/2',
  'before:bg-linear-to-b before:from-iwana-neutral-200 before:to-transparent dark:before:from-dark-border',
);

const nodeClassName =
  'absolute -left-6 top-1 size-3 rounded-full border-4 border-white ring-1 ring-line-subtle dark:border-dark-surface-2';

const SKELETON_ROWS = 3;

export function Timeline({
  label,
  items,
  empty,
  busy = false,
  error,
  onRetry,
  headingRef,
  hasMore = false,
  onLoadMore,
  loadingMore = false,
  formatAt = formatAtDefault,
  className,
}: TimelineProps) {
  const listRef = React.useRef<HTMLOListElement>(null);
  const loadMoreRef = React.useRef<HTMLDivElement>(null);
  const loadMoreRequestedRef = React.useRef(false);
  const wasLoadingMoreRef = React.useRef(loadingMore);

  // Retorno de foco de «Ver más» (v1.1): solo si la carga la pidió el botón.
  React.useEffect(() => {
    const finished = wasLoadingMoreRef.current && !loadingMore;
    wasLoadingMoreRef.current = loadingMore;
    if (!finished || !loadMoreRequestedRef.current) return;
    loadMoreRequestedRef.current = false;
    if (hasMore) {
      loadMoreRef.current?.querySelector('button')?.focus();
    } else {
      listRef.current?.focus();
    }
  }, [loadingMore, hasMore]);

  const handleRetry = () => {
    onRetry?.();
    headingRef?.current?.focus();
  };

  const errorAlert = error ? (
    <Alert
      variant="error"
      density="compact"
      live="polite"
      action={
        onRetry ? (
          <Button type="button" variant="secondary" size="sm" onClick={handleRetry}>
            Reintentar
          </Button>
        ) : undefined
      }
    >
      <AlertTitle>{error}</AlertTitle>
    </Alert>
  ) : null;

  if (items.length === 0) {
    if (busy) {
      return (
        <div role="status" className={className}>
          <span className="sr-only">Cargando…</span>
          <div aria-hidden="true" className={listClassName}>
            {Array.from({ length: SKELETON_ROWS }, (_, index) => (
              <div key={index} data-timeline-skeleton-row="" className="relative space-y-2">
                <SkeletonBlock className="absolute -left-6 top-1 size-3 rounded-full" />
                <SkeletonBlock className="h-4 w-2/5 rounded-md" />
                <SkeletonBlock className="h-3 w-3/5 rounded-md" />
              </div>
            ))}
          </div>
        </div>
      );
    }
    return <div className={className}>{errorAlert ?? empty}</div>;
  }

  return (
    <div className={cn('flex flex-col gap-3', className)}>
      <ol
        ref={listRef}
        aria-label={label}
        aria-busy={busy || undefined}
        tabIndex={-1}
        className={cn(listClassName, 'outline-none', busy && 'cursor-progress')}
      >
        {items.map((item) => {
          const isCurrent = item.tone === 'current';
          return (
            <li key={item.id} aria-current={isCurrent ? 'step' : undefined} className="relative">
              <span
                aria-hidden="true"
                data-timeline-node=""
                className={cn(
                  nodeClassName,
                  isCurrent
                    ? 'bg-iwana-secondary'
                    : 'bg-iwana-primary/20 dark:bg-iwana-primary-400/20',
                )}
              />
              <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                <p className="min-w-0 text-sm font-medium break-words text-iwana-primary dark:text-white/90">
                  {item.title}
                </p>
                <time
                  dateTime={item.at}
                  className="shrink-0 font-mono text-xs tabular-nums text-iwana-neutral-700 dark:text-iwana-neutral-400"
                >
                  {formatAt(item.at)}
                </time>
              </div>
              {item.detail != null ? (
                <div className="mt-1 text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
                  {item.detail}
                </div>
              ) : null}
              {item.meta != null ? (
                <div className="mt-1 text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
                  {item.meta}
                </div>
              ) : null}
              {item.action != null ? <div className="mt-2">{item.action}</div> : null}
            </li>
          );
        })}
      </ol>
      {errorAlert}
      {hasMore && onLoadMore ? (
        <div ref={loadMoreRef} className="flex items-center justify-center pt-1">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={loadingMore}
            loading={loadingMore}
            // v2.35 (E8): «Ver más {label}»; el texto visible «Ver más» queda contenido (2.5.3).
            {...(label.trim()
              ? { 'aria-label': `Ver más ${label.trim().toLocaleLowerCase('es')}` }
              : {})}
            onClick={() => {
              loadMoreRequestedRef.current = true;
              onLoadMore();
            }}
          >
            Ver más
          </Button>
        </div>
      ) : null}
    </div>
  );
}
