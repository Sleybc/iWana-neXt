'use client';

import { useEffect, useRef } from 'react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  FilterChip,
  formatInt,
  SkeletonBlock,
} from '@iwana/ui';
import type { SubscriberQueueCounts } from '@iwana/shared';

export const SUBSCRIBER_QUEUE_OPTIONS = [
  { value: 'active', label: 'Activos', countKey: 'active' },
  { value: 'suspended', label: 'Suspendidos', countKey: 'suspended' },
  { value: 'contactPending', label: 'Contacto pendiente', countKey: 'contactPending' },
  { value: 'pendingActivation', label: 'Por activar', countKey: 'pendingActivation' },
  { value: 'fiscalIncomplete', label: 'Datos fiscales incompletos', countKey: 'fiscalIncomplete' },
  {
    value: 'withoutLiveServices',
    label: 'Sin servicios vigentes',
    countKey: 'withoutLiveServices',
  },
] as const satisfies ReadonlyArray<{
  value: string;
  label: string;
  countKey: keyof SubscriberQueueCounts;
}>;

export type SubscriberQueueKey = (typeof SUBSCRIBER_QUEUE_OPTIONS)[number]['value'];

interface SubscriberQueueChipsProps {
  counts: SubscriberQueueCounts | null;
  loading: boolean;
  error: boolean;
  selected: SubscriberQueueKey | null;
  onSelect: (queue: SubscriberQueueKey) => void;
  onRetry: () => void;
}

export function SubscriberQueueChips({
  counts,
  loading,
  error,
  selected,
  onSelect,
  onRetry,
}: SubscriberQueueChipsProps) {
  const railRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const rail = railRef.current;
    const activeChip = rail?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!rail || !activeChip) return;

    const railRect = rail.getBoundingClientRect();
    const chipRect = activeChip.getBoundingClientRect();
    if (chipRect.left < railRect.left) {
      rail.scrollLeft -= railRect.left - chipRect.left;
    } else if (chipRect.right > railRect.right) {
      rail.scrollLeft += chipRect.right - railRect.right;
    }
  }, [counts, error, loading, selected]);

  const chips = (
    <div
      role="group"
      className="flex w-max flex-nowrap gap-2 md:w-auto md:flex-wrap"
      aria-label="Colas de trabajo"
    >
      {SUBSCRIBER_QUEUE_OPTIONS.map((queue) => {
        const count = error ? undefined : counts?.[queue.countKey];
        const pressed = selected === queue.value;

        return (
          <FilterChip
            key={queue.value}
            pressed={pressed}
            {...(count === undefined
              ? { 'aria-label': queue.label }
              : {
                  count,
                  'aria-label': `${queue.label}, ${formatInt(count)} ${count === 1 ? 'suscriptor' : 'suscriptores'}`,
                })}
            onClick={() => onSelect(queue.value)}
            className="shrink-0"
          >
            {queue.label}
          </FilterChip>
        );
      })}
    </div>
  );

  return (
    <div className="space-y-3">
      {error ? (
        <Alert
          variant="error"
          action={
            <Button type="button" variant="secondary" size="sm" onClick={onRetry}>
              Reintentar conteos
            </Button>
          }
        >
          <AlertTitle>No pudimos cargar los conteos de las colas</AlertTitle>
          <AlertDescription>Intenta de nuevo en unos minutos.</AlertDescription>
        </Alert>
      ) : null}

      {loading || (!counts && !error) ? (
        <div aria-busy="true" className="space-y-2">
          <p role="status" className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
            Cargando conteos de las colas…
          </p>
          <div
            ref={railRef}
            data-subscriber-queue-rail=""
            className="overflow-x-auto overscroll-x-contain md:overflow-x-visible"
          >
            <div className="flex w-max flex-nowrap gap-2 md:w-auto md:flex-wrap" aria-hidden="true">
              {SUBSCRIBER_QUEUE_OPTIONS.map((queue) => (
                <SkeletonBlock
                  key={queue.value}
                  className="h-11 w-36 shrink-0 rounded-full md:h-8"
                />
              ))}
            </div>
          </div>
        </div>
      ) : (
        <div
          ref={railRef}
          data-subscriber-queue-rail=""
          className="overflow-x-auto overscroll-x-contain md:overflow-x-visible"
        >
          {chips}
        </div>
      )}
    </div>
  );
}
