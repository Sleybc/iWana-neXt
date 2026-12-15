'use client';

import { useId, useState } from 'react';
import { formatRelativeTime, type PlatformQueueSnapshot } from '@iwana/shared';
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  Panel,
  SkeletonBlock,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@iwana/ui';
import {
  formatWaitingAge,
  queueLabel,
  recentFailed,
  summarizeWorkQueues,
} from '@/lib/platform-health';
import { PLATFORM_UI_COPY } from '@/lib/platform-ui-copy';

const COPY = PLATFORM_UI_COPY.dashboard;
const NUMBER = new Intl.NumberFormat('es-CO');
/** Ancla del área; la cola de atención del Inicio enlaza a ella. */
export const QUEUES_ANCHOR = 'colas-de-trabajo';

interface WorkQueuesAreaProps {
  queues: readonly PlatformQueueSnapshot[] | null;
  sampledAt: string | null;
  isLoading: boolean;
  error: boolean;
  onRetry: () => void;
}

/**
 * B3 · Colas de trabajo (P2): espera, fallidos y antigüedad por cola, con nombre en español.
 * Muestra solo las colas con novedad; las demás quedan resumidas tras «Ver todas».
 */
export function WorkQueuesArea({
  queues,
  sampledAt,
  isLoading,
  error,
  onRetry,
}: WorkQueuesAreaProps) {
  const all = queues ?? [];
  const work = summarizeWorkQueues(all);
  const [showAll, setShowAll] = useState(false);
  const tableId = useId();
  const tableLabelId = useId();
  const rows = showAll ? all : work.withNews;

  let body;
  if (isLoading) {
    body = (
      <div className="space-y-2" aria-hidden="true">
        {Array.from({ length: 4 }).map((_, index) => (
          <SkeletonBlock key={`queues-skeleton-${index}`} className="h-4 w-full rounded" />
        ))}
      </div>
    );
  } else if (error) {
    body = <ErrorState message={COPY.queuesError} onRetry={onRetry} retryLabel={COPY.retry} />;
  } else if (all.length === 0) {
    body = (
      <EmptyState
        variant="block"
        size="compact"
        title={COPY.queuesEmptyTitle}
        message={COPY.queuesEmpty}
      />
    );
  } else {
    const toggle =
      work.quietCount > 0 ? (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
          <span>{COPY.queuesQuiet(work.quietCount)}</span>
          <Button
            variant="ghost"
            size="sm"
            aria-expanded={showAll}
            aria-controls={tableId}
            onClick={() => setShowAll((value) => !value)}
          >
            {showAll ? COPY.queuesShowNews : COPY.queuesShowAll}
          </Button>
        </div>
      ) : null;
    body =
      rows.length === 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
            {COPY.queuesAllQuiet(all.length)}
          </p>
          <Button variant="ghost" size="sm" aria-expanded={false} onClick={() => setShowAll(true)}>
            {COPY.queuesShowAll}
          </Button>
        </div>
      ) : (
        <>
          <div id={tableId}>
            {/* Región con nombre y enfocable: bajo 375 px la tabla desplaza con teclado (WCAG 2.1.1). */}
            <span id={tableLabelId} hidden>
              {COPY.queuesTableLabel}
            </span>
            <Table caption={COPY.queuesTitle} density="compact" regionLabelledBy={tableLabelId}>
              <TableHeader>
                <TableRow>
                  <TableHead>{COPY.queuesColName}</TableHead>
                  <TableHead align="right">{COPY.queuesColWaiting}</TableHead>
                  <TableHead align="right">{COPY.queuesColFailed}</TableHead>
                  <TableHead align="right">{COPY.queuesColOldest}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((q) => (
                  <TableRow key={q.name}>
                    <TableCell rowHeader>{queueLabel(q.name)}</TableCell>
                    <TableCell numeric>{NUMBER.format(q.waiting)}</TableCell>
                    <TableCell numeric>
                      {NUMBER.format(recentFailed(q))}
                      {q.failed > recentFailed(q) ? (
                        <span className="block text-xs font-normal text-iwana-neutral-700 dark:text-iwana-neutral-400">
                          {COPY.queuesFailedTotal(q.failed)}
                        </span>
                      ) : null}
                    </TableCell>
                    <TableCell numeric>{formatWaitingAge(q.oldestWaitingSeconds)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          {toggle}
        </>
      );
  }

  return (
    <Panel
      id={QUEUES_ANCHOR}
      title={COPY.queuesTitle}
      density="compact"
      description={
        sampledAt && !error ? COPY.queuesSampled(formatRelativeTime(sampledAt)) : undefined
      }
      actions={
        !isLoading && !error && work.state !== 'clear' ? (
          <Badge variant="warning">
            {work.state === 'failed' ? COPY.queuesFailed : COPY.queuesBacklog}
          </Badge>
        ) : null
      }
    >
      {body}
    </Panel>
  );
}
