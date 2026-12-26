// apps/portal/src/components/dashboard/DashboardAreaCards.tsx
'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { TicketPriority, type SubscriberQueueCounts } from '@iwana/shared';
import {
  Alert,
  AlertTitle,
  Badge,
  Button,
  Panel,
  SkeletonBlock,
  StackedBar,
  type StackedBarSeries,
} from '@iwana/ui';
import type {
  AssuranceDashboardSummary,
  BillingDashboardSummary,
  InventoryDashboardSummary,
  WfmDashboardSummary,
} from '@/lib/api-client';
import {
  ASSURANCE_TICKET_PRIORITY_SERIES,
  getAssuranceTicketPriorityLabel,
} from '@/components/assurance/assurance-labels';
import { useCanReadInventoryCosts } from '@/components/inventory/inventory-cost-access';
import { formatExpedienteStatus } from '@/components/crm/expedientes/expediente-ui';
import { upcomingVisitsCount } from '@/components/scheduling/scheduling-ui';
import type {
  DashboardAreaId,
  DashboardDataSourceId,
  DashboardModuleHealthStatus,
} from './dashboard-composition';
import {
  DashboardBars,
  formatDashboardMoneyCompact,
  formatDashboardNumber,
  type DashboardSegment,
} from './dashboard-visuals';

const formatCurrency = (value: number) =>
  new Intl.NumberFormat('es-CO', {
    style: 'currency',
    currency: 'COP',
    maximumFractionDigits: 0,
  }).format(value);

const healthBadge = {
  ok: { label: 'Al día', variant: 'lime' },
  attention: { label: 'Atención', variant: 'warning' },
  'at-risk': { label: 'En riesgo', variant: 'error' },
  unknown: { label: 'Sin dato', variant: 'neutral' },
} as const;

/** De la prioridad más alta a la más baja; el color de cada una es de serie, no de estado (§3.33). */
const PRIORITY_ORDER = [
  TicketPriority.CRITICAL,
  TicketPriority.URGENT,
  TicketPriority.HIGH,
  TicketPriority.NORMAL,
  TicketPriority.LOW,
] as const;

/** Casos abiertos por prioridad, en el orden de urgencia. */
export function casePrioritySegments(byPriority: Record<string, number>): DashboardSegment[] {
  return PRIORITY_ORDER.map((priority) => ({
    key: priority,
    label: getAssuranceTicketPriorityLabel(priority),
    value: byPriority[priority] ?? 0,
    series: ASSURANCE_TICKET_PRIORITY_SERIES[priority],
  }));
}

/**
 * Cartera vencida por antigüedad (N1 `overdue.buckets`, siempre los cuatro tramos en orden).
 * Los tramos son categorías ordenadas, no estados: van con colores de serie (§3.33, v2.35 E6), de
 * los más recientes a los más viejos, y la gravedad la dicen el texto y el orden. `chart-1` y
 * `chart-4` no quedan contiguos. La mora nunca va en lima (CA-PA-03).
 */
const OVERDUE_BUCKET_SEGMENTS: Record<
  BillingDashboardSummary['overdue']['buckets'][number]['bucket'],
  { label: string; series: StackedBarSeries }
> = {
  '1_30': { label: '1 a 30 días', series: 'chart-4' },
  '31_60': { label: '31 a 60 días', series: 'chart-4' },
  '61_90': { label: '61 a 90 días', series: 'chart-3' },
  '90_plus': { label: 'Más de 90 días', series: 'chart-1' },
};

export function overdueBucketSegments(
  buckets: BillingDashboardSummary['overdue']['buckets'],
): DashboardSegment[] {
  return buckets.map((bucket) => ({
    key: bucket.bucket,
    label: OVERDUE_BUCKET_SEGMENTS[bucket.bucket].label,
    // Texto decimal → número solo para pintar la proporción.
    value: Number(bucket.amount),
    series: OVERDUE_BUCKET_SEGMENTS[bucket.bucket].series,
  }));
}

/** Base de suscriptores: activos frente a suspendidos. */
export function subscriberBaseSegments(counts: SubscriberQueueCounts): DashboardSegment[] {
  return [
    {
      key: 'active',
      label: 'Activos',
      value: counts.active,
      tone: 'primary',
      emphasis: 'strong',
    },
    { key: 'suspended', label: 'Suspendidos', value: counts.suspended, tone: 'warning' },
  ];
}

function AreaLead({ figure, caption }: { figure: string; caption: string }) {
  return (
    <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
      <span className="mr-1.5 text-3xl leading-none font-bold tabular-nums text-iwana-primary dark:text-white/90">
        {figure}
      </span>
      {caption}
    </p>
  );
}

export interface DashboardAreaSource<T> {
  status: 'idle' | 'loading' | 'updating' | 'success' | 'error';
  data: T | null;
  /** Mensaje de negocio de la fuente (sesión vencida, sin acceso). */
  error?: string | null;
}

export interface DashboardAreaHealth {
  label: string;
  status: DashboardModuleHealthStatus;
  href: string;
}

export interface DashboardProvisioningCounts {
  inExecution: number;
  failed: number;
  closedUnprovisioned: number;
}

export interface DashboardAreaCardsProps {
  showNetworkAvailability?: boolean;
  areaIds: readonly DashboardAreaId[];
  health: Record<DashboardAreaId, DashboardAreaHealth>;
  assurance: DashboardAreaSource<AssuranceDashboardSummary>;
  wfm: DashboardAreaSource<WfmDashboardSummary>;
  /** Conteo por etapa solo de oportunidades en seguimiento. */
  pipeline: DashboardAreaSource<{ openByStatus: Record<string, number>; open: number }>;
  billing: DashboardAreaSource<BillingDashboardSummary>;
  subscribers: DashboardAreaSource<SubscriberQueueCounts>;
  provisioning: DashboardAreaSource<DashboardProvisioningCounts>;
  inventory: DashboardAreaSource<InventoryDashboardSummary>;
  onRetrySource: (sourceId: DashboardDataSourceId) => void;
}

interface AreaContent {
  source: DashboardAreaSource<unknown>;
  sourceId: DashboardDataSourceId;
  body: ReactNode;
  footer: string | null;
}

function resolveAreaContent(
  id: DashboardAreaId,
  props: DashboardAreaCardsProps,
  canReadCosts: boolean,
): AreaContent {
  switch (id) {
    case 'help-desk': {
      const data = props.assurance.data;
      const open = data?.openCount ?? 0;
      const segments = casePrioritySegments(data?.byPriority ?? {});
      return {
        source: props.assurance,
        sourceId: 'assurance',
        body: (
          <>
            <AreaLead
              figure={formatDashboardNumber(open)}
              caption={open > 0 ? 'casos abiertos por prioridad' : 'casos abiertos'}
            />
            <StackedBar
              segments={segments}
              ariaLabel="Casos abiertos por prioridad"
              size="md"
              legend
            />
          </>
        ),
        footer: data
          ? `${formatDashboardNumber(data.resolvedTodayCount)} ${data.resolvedTodayCount === 1 ? 'resuelto' : 'resueltos'} hoy · ${formatDashboardNumber(data.fieldServicePendingCount)} ${data.fieldServicePendingCount === 1 ? 'espera' : 'esperan'} visita`
          : null,
      };
    }
    case 'scheduling': {
      const data = props.wfm.data;
      const load = data?.technicianLoad ?? [];
      const busy = load.filter((entry) => entry.riskLevel === 'HIGH').length;
      const overdue = data?.overdueCount ?? 0;
      const upcoming = upcomingVisitsCount(data);
      return {
        source: props.wfm,
        sourceId: 'wfm',
        body: (
          <>
            <AreaLead figure={formatDashboardNumber(data?.todayCount ?? 0)} caption="visitas hoy" />
            <DashboardBars
              rows={[
                { key: 'en-route', label: 'En ruta', value: data?.enRouteCount ?? 0 },
                {
                  key: 'overdue',
                  label: 'Atrasadas',
                  value: overdue,
                  ...(overdue > 0 ? { tone: 'error', emphasis: 'strong' } : {}),
                },
                // Sin la serie no se pinta un 0: no es lo mismo que no haber visitas.
                ...(upcoming === undefined
                  ? []
                  : [{ key: 'upcoming', label: 'Próximos 7 días', value: upcoming }]),
              ]}
            />
          </>
        ),
        footer:
          load.length > 0
            ? `${formatDashboardNumber(load.length)} ${load.length === 1 ? 'técnico' : 'técnicos'} con agenda hoy · ${formatDashboardNumber(busy)} con ocupación alta`
            : 'Sin técnicos con agenda hoy',
      };
    }
    case 'opportunities': {
      const data = props.pipeline.data;
      const rows = Object.entries(data?.openByStatus ?? {})
        .filter(([, count]) => count > 0)
        .map(([status, count]) => ({
          key: status,
          label: formatExpedienteStatus(status),
          value: count,
        }));
      return {
        source: props.pipeline,
        sourceId: 'crm',
        body: (
          <>
            <AreaLead
              figure={formatDashboardNumber(data?.open ?? 0)}
              caption={rows.length > 0 ? 'en seguimiento por etapa' : 'en seguimiento'}
            />
            {rows.length > 0 ? <DashboardBars rows={rows} /> : null}
          </>
        ),
        footer: null,
      };
    }
    case 'billing': {
      const overdue = props.billing.data?.overdue;
      const amount = Number(overdue?.amount ?? 0);
      const segments = overdue ? overdueBucketSegments(overdue.buckets) : [];
      return {
        source: props.billing,
        sourceId: 'billing-summary',
        body: (
          <>
            <AreaLead
              figure={formatDashboardMoneyCompact(amount)}
              caption={amount > 0 ? 'vencidos por antigüedad' : 'sin cartera vencida'}
            />
            <StackedBar
              segments={segments}
              ariaLabel="Cartera vencida por antigüedad"
              size="md"
              formatValue={formatDashboardMoneyCompact}
              legend
            />
          </>
        ),
        footer: overdue
          ? `${formatDashboardNumber(overdue.subscriberCount)} ${overdue.subscriberCount === 1 ? 'suscriptor' : 'suscriptores'} en mora · ${formatDashboardNumber(overdue.documentCount)} ${overdue.documentCount === 1 ? 'factura vencida' : 'facturas vencidas'}`
          : null,
      };
    }
    case 'subscribers': {
      const data = props.subscribers.data;
      const segments = data ? subscriberBaseSegments(data) : [];
      return {
        source: props.subscribers,
        sourceId: 'subscribers',
        body: (
          <>
            <AreaLead figure={formatDashboardNumber(data?.active ?? 0)} caption="activos" />
            <StackedBar segments={segments} ariaLabel="Base de suscriptores" size="md" legend />
          </>
        ),
        footer: data
          ? `${formatDashboardNumber(data.contactPending)} con contacto pendiente · ${formatDashboardNumber(data.withoutLiveServices)} sin servicios vigentes`
          : null,
      };
    }
    case 'provisioning': {
      const data = props.provisioning.data;
      return {
        source: props.provisioning,
        sourceId: 'provisioning',
        body: (
          <>
            <AreaLead
              figure={formatDashboardNumber(data?.inExecution ?? 0)}
              caption="instalaciones en ejecución"
            />
            <DashboardBars
              rows={[
                { key: 'in-execution', label: 'En ejecución', value: data?.inExecution ?? 0 },
                {
                  key: 'failed',
                  label: 'Sin aprovisionar',
                  value: data?.failed ?? 0,
                  ...((data?.failed ?? 0) > 0 ? { tone: 'error', emphasis: 'strong' } : {}),
                },
                {
                  key: 'closed',
                  label: 'Cerradas sin aprovisionar',
                  value: data?.closedUnprovisioned ?? 0,
                  ...((data?.closedUnprovisioned ?? 0) > 0 ? { tone: 'warning' } : {}),
                },
              ]}
            />
          </>
        ),
        footer: null,
      };
    }
    case 'inventory': {
      const data = props.inventory.data;
      const rows = [...(data?.balancesByCategory ?? [])]
        .filter((category) => category.totalOnHand > 0)
        .sort((left, right) => right.totalOnHand - left.totalOnHand)
        .slice(0, 3)
        .map((category) => ({
          key: category.categoryId,
          label: category.categoryName,
          value: category.totalOnHand,
        }));
      return {
        source: props.inventory,
        sourceId: 'inventory',
        body: (
          <>
            {canReadCosts ? (
              <AreaLead
                figure={formatCurrency(data?.estimatedTotalValue ?? 0)}
                caption="valor estimado"
              />
            ) : null}
            {/* Las barras miden unidades: sin el rótulo se leerían como el valor de arriba. */}
            {rows.length > 0 ? (
              <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
                Existencias por categoría
              </p>
            ) : null}
            {rows.length > 0 ? <DashboardBars rows={rows} /> : null}
          </>
        ),
        footer: data
          ? `${formatDashboardNumber(data.itemsCount)} ${data.itemsCount === 1 ? 'producto' : 'productos'} · ${formatDashboardNumber(data.locationsCount)} ${data.locationsCount === 1 ? 'ubicación' : 'ubicaciones'}`
          : null,
      };
    }
    default: {
      const _exhaustive: never = id;
      return _exhaustive;
    }
  }
}

/**
 * B3 · «Por área»: una card por módulo con su estado y una sola visual.
 * No son indicadores: el titular es el estado del área.
 */
export function DashboardAreaCards(props: DashboardAreaCardsProps) {
  const canReadCosts = useCanReadInventoryCosts();
  if (props.areaIds.length === 0) return null;

  return (
    <section aria-label="Por área" className="space-y-2">
      <p className="portal-eyebrow">Por área</p>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {props.areaIds.map((id) => {
          const health = props.health[id];
          const content = resolveAreaContent(id, props, canReadCosts);
          const { status, data } = content.source;

          if ((status === 'idle' || status === 'loading') && !data) {
            return (
              <Panel density="compact" region={false} key={id} title={health.label} busy>
                <div className="space-y-3">
                  <SkeletonBlock className="h-8 w-40 rounded-lg" />
                  <SkeletonBlock className="h-14 rounded-xl" />
                </div>
              </Panel>
            );
          }

          if (status === 'error' && !data) {
            return (
              <Panel density="compact" region={false} key={id} title={health.label}>
                <Alert
                  variant="error"
                  live="polite"
                  action={
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => props.onRetrySource(content.sourceId)}
                    >
                      Reintentar
                    </Button>
                  }
                >
                  <AlertTitle>
                    {content.source.error ??
                      'No pudimos cargar esta área. Reintenta en unos minutos.'}
                  </AlertTitle>
                </Alert>
              </Panel>
            );
          }

          const badge = healthBadge[status === 'error' ? 'unknown' : health.status];
          return (
            <Panel
              density="compact"
              region={false}
              key={id}
              title={health.label}
              actions={<Badge variant={badge.variant}>{badge.label}</Badge>}
            >
              <div className="flex h-full flex-col gap-3">
                {content.body}
                <div className="mt-auto flex items-center justify-between gap-3">
                  <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                    {content.footer}
                  </p>
                  <Button asChild variant="ghost" size="sm">
                    <Link href={health.href} aria-label={`Abrir ${health.label}`}>
                      Abrir
                    </Link>
                  </Button>
                </div>
              </div>
            </Panel>
          );
        })}
        {props.showNetworkAvailability ? (
          <Panel
            density="compact"
            region={false}
            title="Red"
            actions={<Badge variant="neutral">Sin medición</Badge>}
          >
            <div className="flex h-full flex-col">
              <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
                La disponibilidad de los routers aún no se mide.
              </p>
              <Button asChild variant="link" className="mt-auto self-start">
                <Link href="/dashboard/network/routers">Ver routers</Link>
              </Button>
            </div>
          </Panel>
        ) : null}
      </div>
    </section>
  );
}
