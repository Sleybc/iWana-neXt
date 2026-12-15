import Link from 'next/link';
import type { Ref } from 'react';
import {
  Button,
  cn,
  EmptyState,
  ErrorState,
  Panel,
  SkeletonBlock,
  StackedBar,
  toneFillVariants,
  type Tone,
} from '@iwana/ui';
import { PLATFORM_UI_COPY } from '@/lib/platform-ui-copy';
import type { TenantStatus } from '@/lib/tenant-status-label';

/** Tono de un estado del directorio; subconjunto de `Tone` del DS (contrato 2026-11-21 §2). */
export type StatusTone = Extract<Tone, 'success' | 'warning' | 'error' | 'neutral'>;

export interface StatusSegment {
  key: TenantStatus;
  label: string;
  count: number;
  tone: StatusTone;
  hiddenWhenZero?: boolean;
}

interface TenantStatusDistributionProps {
  segments: StatusSegment[];
  isLoading: boolean;
  error?: string | null;
  onRetry?: () => void;
  titleRef?: Ref<HTMLHeadingElement>;
}

/**
 * Empresas por estado: barra y leyenda en una columna (contrato DS v1.3 §7bis.4). La variante
 * `default` con baldosas y frase de resumen se retiró: ninguna pantalla la usaba.
 */
export function TenantStatusDistribution({
  segments,
  isLoading,
  error,
  onRetry,
  titleRef,
}: TenantStatusDistributionProps) {
  const COPY = PLATFORM_UI_COPY.dashboard;
  // Sin los tramos `hiddenWhenZero` a 0 (§7bis.4).
  const legend = segments.filter((segment) => !segment.hiddenWhenZero || segment.count > 0);
  const total = segments.reduce((sum, segment) => sum + segment.count, 0);

  return (
    <Panel
      title={COPY.companiesTitle}
      {...(titleRef ? { titleRef } : {})}
      density="compact"
      footer={
        !isLoading && !error && total > 0 ? (
          <div className="flex w-full items-center justify-between gap-3 text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
            <span>{COPY.companiesTotal(total)}</span>
            <Button size="lg" asChild variant="link">
              <Link href="/tenants">{COPY.companiesFooter}</Link>
            </Button>
          </div>
        ) : null
      }
    >
      {isLoading ? (
        <div className="space-y-2" aria-hidden="true">
          <SkeletonBlock className="h-2 w-full rounded-full" />
          {Array.from({ length: 4 }).map((_, index) => (
            <SkeletonBlock
              key={`status-compact-skeleton-${index}`}
              className="h-4 w-full rounded"
            />
          ))}
        </div>
      ) : error ? (
        <ErrorState message={error} onRetry={onRetry} retryLabel={COPY.retry} />
      ) : total === 0 ? (
        <EmptyState
          variant="block"
          size="compact"
          title={COPY.statusEmptyTitle}
          message={
            <>
              {COPY.statusEmpty}
              <span className="mt-1 block text-iwana-neutral-700 dark:text-iwana-neutral-400">
                {COPY.statusEmptyHint}
              </span>
            </>
          }
          action={
            <Button asChild variant="primary">
              <Link href="/tenants/new">{COPY.statusEmptyCta}</Link>
            </Button>
          }
        />
      ) : (
        <>
          <StackedBar
            size="sm"
            ariaLabel={COPY.statusTitle}
            segments={legend.map((segment) => ({
              key: segment.key,
              label: segment.label,
              value: segment.count,
              tone: segment.tone,
            }))}
          />
          <dl className="mt-3 space-y-1.5">
            {legend.map((segment) => (
              <div key={segment.key} className="flex items-center gap-2 text-sm">
                <dt className="flex min-w-0 flex-1 items-center gap-2 text-iwana-neutral-800 dark:text-iwana-neutral-300">
                  <span
                    className={cn(
                      'h-2.5 w-2.5 shrink-0 rounded-full',
                      toneFillVariants({ tone: segment.tone }),
                    )}
                    aria-hidden="true"
                  />
                  {/* Un tramo en 0 no es control. */}
                  {segment.count > 0 ? (
                    <Button size="lg" asChild variant="link">
                      <Link
                        href={`/tenants?status=${segment.key}`}
                        aria-label={`${segment.label}: ${segment.count}`}
                      >
                        {segment.label}
                      </Link>
                    </Button>
                  ) : (
                    segment.label
                  )}
                </dt>
                <dd className="font-mono font-semibold tabular-nums text-iwana-primary dark:text-white">
                  {segment.count}
                </dd>
              </div>
            ))}
          </dl>
        </>
      )}
    </Panel>
  );
}
