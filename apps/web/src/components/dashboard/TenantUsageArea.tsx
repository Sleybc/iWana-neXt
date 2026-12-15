'use client';

import { useId, useState } from 'react';
import Link from 'next/link';
import type { TenantUsageItem } from '@iwana/shared';
import {
  Badge,
  Button,
  cn,
  EmptyState,
  ErrorState,
  Panel,
  SkeletonBlock,
  StackedBar,
} from '@iwana/ui';
import { PLATFORM_UI_COPY } from '@/lib/platform-ui-copy';
import { summarizeTenantUsage, usageDisplayPercent, usageTone } from '@/lib/tenant-usage';

const COPY = PLATFORM_UI_COPY.dashboard;
const NUMBER = new Intl.NumberFormat('es-CO');
/** ADR-114 D5: una medición de más de 2 h se marca desactualizada. */
export const USAGE_STALE_MS = 2 * 60 * 60 * 1000;
/** Tope de filas visibles, igual que la cola de atención (dirección v1.2 §8.2). */
export const USAGE_VISIBLE_ROWS = 6;

export function isUsageStale(measuredAt: string | null, now: number = Date.now()): boolean {
  if (!measuredAt) return false;
  const at = Date.parse(measuredAt);
  return Number.isFinite(at) && now - at > USAGE_STALE_MS;
}

interface TenantUsageAreaProps {
  items: readonly TenantUsageItem[] | null;
  isLoading: boolean;
  error: boolean;
  onRetry: () => void;
  className?: string;
}

/** B3 · Uso por empresa (P4, ADR-114): suscriptores activos sobre el cupo contratado. */
export function TenantUsageArea({
  items,
  isLoading,
  error,
  onRetry,
  className,
}: TenantUsageAreaProps) {
  const { rows, state } = summarizeTenantUsage(items);
  const [expanded, setExpanded] = useState(false);
  const listId = useId();
  const hidden = rows.length - USAGE_VISIBLE_ROWS;
  const visibleRows = expanded || hidden <= 0 ? rows : rows.slice(0, USAGE_VISIBLE_ROWS);
  const now = Date.now();

  let body;
  if (isLoading) {
    body = (
      <div className="space-y-2" aria-hidden="true">
        {Array.from({ length: 4 }).map((_, index) => (
          <SkeletonBlock key={`usage-skeleton-${index}`} className="h-4 w-full rounded" />
        ))}
      </div>
    );
  } else if (error || !items) {
    body = <ErrorState message={COPY.usageError} onRetry={onRetry} retryLabel={COPY.retry} />;
  } else if (rows.length === 0) {
    body = (
      <EmptyState
        variant="block"
        size="compact"
        title={COPY.usageEmptyTitle}
        message={COPY.usageEmpty}
      />
    );
  } else {
    body = (
      <>
        <ul id={listId} className="space-y-2 text-sm">
          {visibleRows.map((item) => (
            <UsageRow key={item.tenantId} item={item} stale={isUsageStale(item.measuredAt, now)} />
          ))}
        </ul>
        {hidden > 0 ? (
          // F4-D5: se expande en el sitio, como Colas de trabajo; no se persiste en la URL.
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
            {expanded ? <span /> : <span>{COPY.usageMore(hidden)}</span>}
            <Button
              variant="ghost"
              size="sm"
              aria-expanded={expanded}
              aria-controls={listId}
              onClick={() => setExpanded((value) => !value)}
            >
              {expanded ? COPY.usageShowLess : COPY.usageShowAll}
            </Button>
          </div>
        ) : null}
      </>
    );
  }

  return (
    <Panel
      title={COPY.usageTitle}
      className={className}
      density="compact"
      actions={
        !isLoading && !error && state !== 'clear' ? (
          <Badge variant={state === 'reached' ? 'error' : 'warning'}>
            {state === 'reached' ? COPY.usageQuotaReached : COPY.usageNearQuota}
          </Badge>
        ) : null
      }
      footer={
        !isLoading && !error && items ? (
          <div className="flex w-full items-center justify-between gap-3 text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
            <span>{COPY.usageFooter}</span>
            <Button size="lg" asChild variant="link">
              <Link href="/tenants?status=ACTIVE">{COPY.usageLink}</Link>
            </Button>
          </div>
        ) : null
      }
    >
      {body}
    </Panel>
  );
}

function UsageRow({ item, stale }: { item: TenantUsageItem; stale: boolean }) {
  const pct = usageDisplayPercent(item);
  const tone = usageTone(item);
  const active = item.activeSubscribers;

  let figure: string;
  let visual = null;
  if (active === null) {
    // CA-PP4-02: sin medición es «sin dato», nunca 0.
    figure = COPY.usageNoData;
  } else if (item.maxSubscribers === 0) {
    // Cupo 0 = no admite nuevos suscriptores (migración 007); nunca se divide por cero.
    figure = COPY.usageSubscribers(NUMBER.format(active));
    visual = (
      <span className="min-w-0 flex-1">
        <Badge variant={active > 0 ? 'error' : 'warning'}>{COPY.usageClosed}</Badge>
      </span>
    );
  } else if (pct === null || tone === null || item.maxSubscribers === null) {
    figure = COPY.usageSubscribers(NUMBER.format(active));
  } else {
    figure = COPY.usagePercent(pct);
    const used = Math.min(active, item.maxSubscribers);
    visual = (
      <StackedBar
        size="sm"
        className="min-w-0 flex-1"
        ariaLabel={COPY.usageBarLabel(
          item.name,
          NUMBER.format(active),
          NUMBER.format(item.maxSubscribers),
          pct,
        )}
        segments={[
          { key: 'used', label: item.name, value: used, tone },
          {
            key: 'free',
            label: COPY.usageNoQuota,
            value: item.maxSubscribers - used,
            tone: 'neutral',
            emphasis: 'soft',
          },
        ]}
      />
    );
  }

  return (
    <li className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <span className="w-28 min-w-0 truncate text-iwana-primary dark:text-white" title={item.name}>
        {item.name}
      </span>
      {visual ?? <span className="min-w-0 flex-1" />}
      <span
        className={cn(
          'font-mono tabular-nums',
          active === null
            ? 'text-iwana-neutral-700 dark:text-iwana-neutral-400'
            : 'font-semibold text-iwana-primary dark:text-white',
        )}
      >
        {figure}
      </span>
      {stale ? (
        <Badge variant="warning" className="basis-full sm:basis-auto">
          {COPY.usageStale}
        </Badge>
      ) : null}
    </li>
  );
}
