// apps/portal/src/components/dashboard/ModuleHealthChip.tsx
import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import { Badge, Card, ListRow, SkeletonBlock } from '@iwana/ui';
import type { DashboardModuleHealthStatus } from './dashboard-composition';
import type { ModuleHealthChipState } from './dashboard-module-health';

const BADGE: Record<
  DashboardModuleHealthStatus,
  { label: string; variant: 'lime' | 'warning' | 'error' | 'neutral' }
> = {
  ok: { label: 'Al día', variant: 'lime' },
  attention: { label: 'Atención', variant: 'warning' },
  'at-risk': { label: 'En riesgo', variant: 'error' },
  unknown: { label: 'Sin dato', variant: 'neutral' },
};

const formatValue = (value: number) =>
  new Intl.NumberFormat('es-CO', { maximumFractionDigits: 0 }).format(value);

export interface ModuleHealthChipProps {
  label: string;
  status: DashboardModuleHealthStatus;
  /** Solo señal (Atención / En riesgo). `null` = no se pinta cifra. */
  value?: number | null;
  state?: ModuleHealthChipState;
  href?: string;
}

/** Chip del mapa de módulos del Inicio: composición de `Card`, `ListRow` y `Badge`; no es un KPI. */
export function ModuleHealthChip({
  label,
  status,
  value = null,
  state = 'idle',
  href,
}: ModuleHealthChipProps) {
  const isLoading = state === 'loading';
  const isError = state === 'error';
  const badge = BADGE[isError ? 'unknown' : status];
  const showValue =
    !isLoading && !isError && (status === 'attention' || status === 'at-risk') && value != null;
  const accessibleName = showValue
    ? `${label}, ${badge.label}, ${formatValue(value)}`
    : `${label}, ${badge.label}`;

  const body = isLoading ? (
    <>
      <SkeletonBlock className="h-4 w-28 rounded-md" />
      <SkeletonBlock className="ml-auto h-5 w-16 rounded-full" />
    </>
  ) : (
    <>
      <span className="min-w-0 flex-1 truncate text-sm font-medium text-iwana-primary dark:text-white/90">
        {label}
      </span>
      {showValue ? (
        <span className="font-mono text-sm font-semibold tabular-nums text-iwana-primary dark:text-iwana-primary-200">
          {formatValue(value)}
        </span>
      ) : null}
      <Badge variant={badge.variant}>{badge.label}</Badge>
      {href && !isError ? (
        <ChevronRight
          className="size-4 shrink-0 text-iwana-neutral-600 dark:text-iwana-neutral-400"
          aria-hidden={true}
        />
      ) : null}
    </>
  );
  const row = <span className="flex w-full items-center gap-3">{body}</span>;

  if (href && !isError) {
    return (
      <Card>
        <ListRow asChild size="lg">
          <Link href={href} aria-label={accessibleName} aria-busy={isLoading || undefined}>
            {row}
          </Link>
        </ListRow>
      </Card>
    );
  }

  return (
    <Card aria-busy={isLoading || undefined}>
      <div className="flex min-h-11 items-center px-3 py-2">{row}</div>
    </Card>
  );
}
