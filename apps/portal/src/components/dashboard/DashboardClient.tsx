// apps/portal/src/components/dashboard/DashboardClient.tsx
'use client';

import Link from 'next/link';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from 'react';
import {
  AccessPermissionKey,
  addCivilDays,
  COMPANY_ZONE_READ_PERMISSIONS,
  ExpedienteStatus,
  isValidTimeZone,
  resolveExpedienteViewForStatus,
  type SubscriberQueueCounts,
} from '@iwana/shared';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  AttentionQueue,
  Badge,
  Button,
  EmptyState,
  InfoHint,
  ListRow,
  PageHeader,
  Panel,
  ProgressMeter,
  PulseStrip,
  SegmentedControl,
  SkeletonBlock,
  StackedBar,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  cn,
  hasSeriesVariation,
  toneTextVariants,
  type PulseCellData,
  type PulseDeltaTone,
} from '@iwana/ui';
import { CircleAlert, CircleCheck, PackageOpen, RefreshCw } from 'lucide-react';
import { PortalSparkline } from '@/components/shared/portal-chart';
import { usePermissions } from '@/components/access-control/permissions-context';
import { MigrationPurgeNotice } from '@/components/settings/migration/MigrationPurgeNotice';
import { useAuth } from '@/components/auth/AuthProvider';
import { resolveTenantSlug } from '@/lib/tenant-resolution';
import { loadAuditFeed } from '@/lib/audit-feed-cache';
import {
  clearDashboardSessionCache,
  readDashboardSessionCache,
  writeDashboardSessionCache,
  type DashboardSessionCacheKey,
} from '@/lib/dashboard-session-cache';
import {
  ApiError,
  assuranceApi,
  billingCyclesApi,
  commercialApi,
  crmApi,
  dashboardApi,
  dashboardSeriesApi,
  inventoryApi,
  networkApi,
  subscribersApi,
  tenantSelfApi,
  wfmApi,
  type AssuranceDashboardSeries,
  type AssuranceDashboardSummary,
  type AuditLogEntry,
  type BillingDashboardSummary,
  type CommercialDashboardSummary,
  type DashboardSummary,
  type DashboardSummaryTenant,
  type InventoryDashboardSummary,
  type SubscribersDashboardSummary,
  type TenantPublicBranding,
  type TenantSelf,
  type TenantSelfSettings,
  type WfmDashboardAlert,
  type WfmDashboardSummary,
} from '@/lib/api-client';
import { TenantSummaryCard } from './TenantSummaryCard';
import { RecentActivityPanel } from './RecentActivityPanel';
import { DashboardTodayAgenda, type DashboardAgendaVisit } from './DashboardTodayAgenda';
import { dayKeyOf, dayRangeInstants } from '@/lib/agenda-time';
import {
  DASHBOARD_AREA_REGISTRY,
  DASHBOARD_ATTENTION_SOURCES,
  DASHBOARD_SOURCE_PERMISSIONS,
  DASHBOARD_TREND_REGISTRY,
  composeDashboard,
  resolveDashboardBlock,
  resolveDashboardDataSources,
  resolveDashboardMetric,
  splitDashboardModuleHealthIds,
  type DashboardAreaId,
  type DashboardAttentionId,
  type DashboardBlockId,
  type DashboardDataSourceId,
  type DashboardMetricId,
  type DashboardModuleHealthId,
  type DashboardComposition,
} from './dashboard-composition';
import { resolveModuleHealthChip, type ModuleHealthSnapshot } from './dashboard-module-health';
import { ModuleHealthChip } from './ModuleHealthChip';
import { attentionCounts, resolveAttentionQueue } from './dashboard-attention-queue';
import {
  DashboardAreaCards,
  casePrioritySegments,
  overdueBucketSegments,
  subscriberBaseSegments,
  type DashboardAreaHealth,
  type DashboardProvisioningCounts,
} from './DashboardAreaCards';
import {
  DASHBOARD_ATTENTION_COPY,
  DASHBOARD_ATTENTION_LABELS,
  DASHBOARD_PULSE_ARIA_LABEL,
  DASHBOARD_PULSE_LABELS,
} from './dashboard-copy';
import { formatDashboardMoneyCompact, formatDashboardNumber } from './dashboard-visuals';
import { DashboardTrend } from './DashboardTrend';
import {
  buildDashboardTrendTabs,
  DASHBOARD_PERIODS,
  readDashboardPeriod,
  type DashboardPeriod,
} from './dashboard-trend';
import { upcomingVisitsCount } from '@/components/scheduling/scheduling-ui';

type LoadStatus = 'idle' | 'loading' | 'updating' | 'success' | 'error';

interface SourceState<T> {
  status: LoadStatus;
  data: T | null;
  error: string | null;
  lastSuccessAt: string | null;
}

type CrmPipelineSummary = { data: Record<string, number>; total: number };

interface DashboardSourcesState {
  'public-branding': SourceState<TenantPublicBranding>;
  'tenant-summary': SourceState<DashboardSummary>;
  'tenant-me': SourceState<{ tenant: TenantSelf; settings: TenantSelfSettings }>;
  wfm: SourceState<WfmDashboardSummary>;
  'today-agenda': SourceState<{ day: string; visits: DashboardAgendaVisit[] }>;
  assurance: SourceState<AssuranceDashboardSummary>;
  commercial: SourceState<CommercialDashboardSummary>;
  inventory: SourceState<InventoryDashboardSummary>;
  crm: SourceState<CrmPipelineSummary>;
  audit: SourceState<AuditLogEntry[]>;
  subscribers: SourceState<SubscriberQueueCounts>;
  /** Servicios con corte programado hoy. */
  cutoff: SourceState<{ day: string; total: number }>;
  provisioning: SourceState<DashboardProvisioningCounts>;
  /** Productos con sugerencia de reposición. */
  replenishment: SourceState<number>;
  'billing-summary': SourceState<BillingDashboardSummary>;
  'subscribers-summary': SourceState<SubscribersDashboardSummary>;
  'cases-series': SourceState<AssuranceDashboardSeries>;
}

/** «Abiertas» = la vista `open` del listado de Oportunidades (P4): misma agrupación que su pestaña. */
const isOpenPipelineStatus = (status: string) =>
  resolveExpedienteViewForStatus(status as ExpedienteStatus) === 'open';

const TAB_REFRESH_MS = 5 * 60 * 1000;
const dashboardDateFormatter = new Intl.DateTimeFormat('es-CO', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  timeZone: 'UTC',
});

function emptySource<T>(): SourceState<T> {
  return { status: 'idle', data: null, error: null, lastSuccessAt: null };
}

function createInitialSources(): DashboardSourcesState {
  return {
    'public-branding': emptySource(),
    'tenant-summary': emptySource(),
    'tenant-me': emptySource(),
    wfm: emptySource(),
    'today-agenda': emptySource(),
    assurance: emptySource(),
    commercial: emptySource(),
    inventory: emptySource(),
    crm: emptySource(),
    audit: emptySource(),
    subscribers: emptySource(),
    cutoff: emptySource(),
    provisioning: emptySource(),
    replenishment: emptySource(),
    'billing-summary': emptySource(),
    'subscribers-summary': emptySource(),
    'cases-series': emptySource(),
  };
}

/**
 * Dato vigente de una fuente de la Fase 2: si la última lectura falló, no hay dato que mostrar
 * (HLD-MOD02 v3.0 §2: sin dato o en error, el bloque no se monta o lo dice).
 */
function currentData<T>(source: SourceState<T>): T | null {
  return source.status === 'error' ? null : source.data;
}

/** Recaudado sobre facturado del mes, en entero; `null` si no hubo facturación. */
function collectedPercent(summary: BillingDashboardSummary): number | null {
  const invoiced = Number(summary.invoicedAmount);
  if (!(invoiced > 0)) return null;
  return Math.round((Number(summary.collectedAmount) / invoiced) * 100);
}

function pluralCount(count: number, singular: string, plural: string): string {
  return `${formatDashboardNumber(count)} ${count === 1 ? singular : plural}`;
}

function assignSource(
  state: DashboardSourcesState,
  id: DashboardDataSourceId,
  value: { status: LoadStatus; data: unknown; error: string | null; lastSuccessAt: string | null },
): void {
  // Indexación heterogénea del fan-out: el discriminante es `id`.
  (state as Record<DashboardDataSourceId, SourceState<unknown>>)[id] = value;
}

const FORBIDDEN_SUMMARY_MESSAGE = 'No tienes acceso a este resumen.';
const EXPIRED_SUMMARY_MESSAGE = 'Tu sesión expiró. Inicia sesión nuevamente.';

function mapSourceError(error: unknown, fallback: string): string {
  const candidate =
    error instanceof ApiError
      ? error
      : error instanceof Error && typeof (error as Error & { status?: unknown }).status === 'number'
        ? (error as Error & { status: number })
        : null;
  if (candidate) {
    if (candidate.status === 401) return EXPIRED_SUMMARY_MESSAGE;
    if (candidate.status === 403) return FORBIDDEN_SUMMARY_MESSAGE;
    return candidate.message || fallback;
  }
  return fallback;
}

/** Zona IANA válida o `undefined`: una zona guardada rota no debe llegar a `Intl` (RangeError). */
function validTimeZone(value: string | null | undefined): string | undefined {
  return value && isValidTimeZone(value) ? value : undefined;
}

function formatLastReadAt(iso: string | null, timeZone: string | null): string {
  if (!iso || !timeZone) return 'Sin lectura aún';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Sin lectura aún';
  return new Intl.DateTimeFormat('es-CO', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone,
  }).format(date);
}

function toSummaryTenant(tenant: TenantSelf): DashboardSummaryTenant {
  return {
    id: tenant.id,
    name: tenant.name,
    slug: tenant.slug,
    status: tenant.status,
    contactEmail: tenant.contactEmail,
    legalName: tenant.legalName,
    nit: tenant.nit,
    city: tenant.city,
    department: tenant.department,
    countryCode: tenant.countryCode,
    phone: tenant.phone,
    website: tenant.website,
    createdAt: tenant.createdAt,
  };
}

function commercialAttentionReasonLabel(reason: string): string {
  const labels: Record<string, string> = {
    expiring_soon: 'Vence pronto',
    near_use_limit: 'Cerca del cupo de usos',
    missing_current_price: 'Sin precio vigente',
    bundle_inactive_items: 'Combo con elementos inactivos',
    tax_rules_coverage_gap: 'Cobertura tributaria incompleta',
  };
  return labels[reason] ?? 'Requiere revisión';
}

function openPipelineCount(pipeline: CrmPipelineSummary | null): number | null {
  if (!pipeline) return null;
  let sum = 0;
  for (const [status, count] of Object.entries(pipeline.data)) {
    if (isOpenPipelineStatus(status)) {
      sum += count;
    }
  }
  return sum;
}

function metricValue(metricId: DashboardMetricId, sources: DashboardSourcesState): number | null {
  switch (metricId) {
    case 'P-1':
      return sources.subscribers.data?.active ?? null;
    case 'P-2': {
      const billing = sources['billing-summary'].data;
      return billing ? Number(billing.collectedAmount) : null;
    }
    case 'P-3': {
      const billing = sources['billing-summary'].data;
      return billing ? Number(billing.overdue.amount) : null;
    }
    case 'I-1':
      return sources.wfm.data?.todayCount ?? null;
    case 'I-2':
      return sources.wfm.data?.pendingInbox?.readyToScheduleCount ?? null;
    case 'I-3':
      return sources.assurance.data?.openCount ?? null;
    case 'I-4':
      return sources.assurance.data?.atRiskCount ?? null;
    case 'I-5':
      return sources.commercial.data?.missingCurrentPriceCount ?? null;
    case 'I-6':
      return sources.commercial.data?.offersAtRiskCount ?? null;
    case 'I-7':
      return openPipelineCount(sources.crm.data);
    default: {
      const _exhaustive: never = metricId;
      return _exhaustive;
    }
  }
}

function metricDelta(
  metricId: DashboardMetricId,
  sources: DashboardSourcesState,
): { label: string; tone: PulseDeltaTone } | undefined {
  if (metricId === 'P-1') {
    // Neto del mes: altas menos retiros (N2). El lima solo cuando la base crece.
    const movement = currentData(sources['subscribers-summary']);
    if (!movement) return undefined;
    const net = movement.activations - movement.cancellations;
    if (net > 0) return { label: `+${formatDashboardNumber(net)} este mes`, tone: 'progress' };
    if (net < 0) return { label: `${formatDashboardNumber(net)} este mes`, tone: 'warning' };
    return { label: 'Sin cambio neto este mes', tone: 'neutral' };
  }
  if (metricId === 'P-2') {
    // El porcentaje va en la señal; la barra compacta solo muestra el avance (y no pasa de 100).
    const billing = sources['billing-summary'].data;
    const percent = billing ? collectedPercent(billing) : null;
    if (percent !== null) {
      return { label: `${formatDashboardNumber(percent)} % de lo facturado`, tone: 'progress' };
    }
  }
  if (metricId === 'P-3') {
    const overdue = sources['billing-summary'].data?.overdue;
    if (overdue && overdue.subscriberCount > 0) {
      return {
        label: `${pluralCount(overdue.subscriberCount, 'suscriptor', 'suscriptores')} en mora`,
        tone: 'warning',
      };
    }
  }
  if (metricId === 'I-1') {
    const overdue = sources.wfm.data?.overdueCount ?? 0;
    if (overdue > 0) return { label: pluralCount(overdue, 'atrasada', 'atrasadas'), tone: 'error' };
    const today = sources.wfm.data?.todayCount ?? 0;
    if (today > 0) return { label: 'Sin atrasadas', tone: 'progress' };
  }
  if (metricId === 'I-2') {
    const overdueSla = sources.wfm.data?.pendingInbox?.overdueSlaCount ?? 0;
    if (overdueSla > 0) return { label: `${overdueSla} con atención vencida`, tone: 'warning' };
  }
  if (metricId === 'I-3') {
    const breached = sources.assurance.data?.breachedCount ?? 0;
    if (breached > 0) return { label: `${breached} fuera de tiempo`, tone: 'error' };
    const atRisk = sources.assurance.data?.atRiskCount ?? 0;
    if (atRisk > 0) return { label: `${atRisk} en riesgo`, tone: 'warning' };
  }
  if (metricId === 'I-4') {
    const breached = sources.assurance.data?.breachedCount ?? 0;
    if (breached > 0)
      return { label: pluralCount(breached, 'incumplido', 'incumplidos'), tone: 'error' };
  }
  return undefined;
}

/** Frase que interpreta la cifra con datos de la misma fuente. */
function metricHint(
  metricId: DashboardMetricId,
  sources: DashboardSourcesState,
): string | undefined {
  const n = formatDashboardNumber;
  switch (metricId) {
    case 'P-1': {
      const movement = currentData(sources['subscribers-summary']);
      if (movement) {
        return `${pluralCount(movement.activations, 'alta', 'altas')} · ${pluralCount(
          movement.cancellations,
          'retiro',
          'retiros',
        )}`;
      }
      const data = sources.subscribers.data;
      return data ? pluralCount(data.suspended, 'suspendido', 'suspendidos') : undefined;
    }
    case 'P-2': {
      const billing = sources['billing-summary'].data;
      if (!billing) return undefined;
      return Number(billing.invoicedAmount) > 0
        ? `Facturado ${formatDashboardMoneyCompact(Number(billing.invoicedAmount))}`
        : 'Sin facturas emitidas este mes';
    }
    case 'P-3': {
      const overdue = sources['billing-summary'].data?.overdue;
      if (!overdue) return undefined;
      if (Number(overdue.amount) === 0) return 'Sin cartera vencida';
      const oldest = overdue.buckets.find((bucket) => bucket.bucket === '90_plus');
      const oldestAmount = Number(oldest?.amount ?? 0);
      return oldestAmount > 0
        ? `${formatDashboardMoneyCompact(oldestAmount)} con más de 90 días`
        : 'Nada con más de 90 días';
    }
    case 'I-1': {
      const data = sources.wfm.data;
      const upcoming = upcomingVisitsCount(data);
      return data
        ? [
            `${n(data.enRouteCount)} en ruta`,
            ...(upcoming === undefined ? [] : [`${n(upcoming)} en los próximos 7 días`]),
          ].join(' · ')
        : undefined;
    }
    case 'I-2': {
      const inbox = sources.wfm.data?.pendingInbox;
      return inbox
        ? `${pluralCount(inbox.totalOpen, 'abierta', 'abiertas')} en la bandeja`
        : undefined;
    }
    case 'I-3': {
      const data = sources.assurance.data;
      return data
        ? `${pluralCount(data.resolvedTodayCount, 'resuelto', 'resueltos')} hoy`
        : undefined;
    }
    case 'I-5': {
      const data = sources.commercial.data;
      return data ? `${n(data.catalogActiveCount)} en el catálogo activo` : undefined;
    }
    case 'I-7': {
      const data = sources.crm.data;
      return data ? `${pluralCount(data.total, 'registrada', 'registradas')} en total` : undefined;
    }
    case 'I-4':
    case 'I-6':
      return undefined;
    default: {
      const _exhaustive: never = metricId;
      return _exhaustive;
    }
  }
}

const DASHBOARD_PERIOD_OPTIONS = DASHBOARD_PERIODS.map(({ id, label }) => ({ value: id, label }));

/** Mini visual de la celda; solo con dato real de la misma fuente. */
function metricVisual(metricId: DashboardMetricId, sources: DashboardSourcesState): ReactNode {
  const history = currentData(sources['subscribers-summary'])?.series;
  const netSeries = history?.map(({ activations, cancellations }) => activations - cancellations);
  if (metricId === 'P-1' && netSeries && hasSeriesVariation(netSeries)) {
    return <PortalSparkline data={netSeries} />;
  }
  if (metricId === 'P-1' && sources.subscribers.data) {
    return (
      <StackedBar
        size="sm"
        segments={subscriberBaseSegments(sources.subscribers.data)}
        ariaLabel="Base de suscriptores"
      />
    );
  }
  if (metricId === 'P-2' && sources['billing-summary'].data) {
    const percent = collectedPercent(sources['billing-summary'].data);
    // Avance del recaudo: único uso del degradado azul→lima en el inicio (CA-PA-04).
    if (percent === null || percent > 100) return null;
    return (
      <ProgressMeter
        compact
        value={percent}
        label="De lo facturado"
        ariaLabel={`Recaudo: ${percent} % de lo facturado`}
      />
    );
  }
  if (metricId === 'P-3' && sources['billing-summary'].data) {
    return (
      <StackedBar
        size="sm"
        segments={overdueBucketSegments(sources['billing-summary'].data.overdue.buckets)}
        ariaLabel="Cartera vencida por antigüedad"
        formatValue={formatDashboardMoneyCompact}
      />
    );
  }
  if (metricId === 'I-3' && sources.assurance.data) {
    return (
      <StackedBar
        size="sm"
        segments={casePrioritySegments(sources.assurance.data.byPriority ?? {})}
        ariaLabel="Casos abiertos por prioridad"
      />
    );
  }
  return null;
}

function metricSourceStatus(
  metricId: DashboardMetricId,
  sources: DashboardSourcesState,
): LoadStatus {
  const def = resolveDashboardMetric(metricId);
  const statuses = def.sources.map((id) => sources[id].status);
  if (statuses.some((s) => s === 'error')) return 'error';
  if (statuses.some((s) => s === 'loading')) return 'loading';
  if (statuses.some((s) => s === 'updating')) return 'updating';
  if (statuses.every((s) => s === 'success' || s === 'idle')) return 'success';
  return 'loading';
}

function buildModuleHealthSnapshot(
  sources: DashboardSourcesState,
  requestedSources: readonly DashboardDataSourceId[],
  todayLocalDate: string,
): ModuleHealthSnapshot {
  return {
    requestedSources: new Set(requestedSources),
    sourceStatus: (id) => sources[id].status,
    todayLocalDate,
    wfm: sources.wfm.data
      ? {
          overdueCount: sources.wfm.data.overdueCount,
          readyToScheduleCount: sources.wfm.data.pendingInbox?.readyToScheduleCount ?? null,
          overdueSlaCount: sources.wfm.data.pendingInbox?.overdueSlaCount ?? null,
          alertsCount: sources.wfm.data.alerts.length,
        }
      : null,
    assurance: sources.assurance.data
      ? {
          atRiskCount: sources.assurance.data.atRiskCount,
          breachedCount: sources.assurance.data.breachedCount,
        }
      : null,
    commercial: sources.commercial.data
      ? {
          offersAtRiskCount: sources.commercial.data.offersAtRiskCount,
          missingCurrentPriceCount: sources.commercial.data.missingCurrentPriceCount,
        }
      : null,
    inventory: sources.inventory.data
      ? {
          itemsCount: sources.inventory.data.itemsCount,
          totalOnHand: sources.inventory.data.totalOnHand,
        }
      : null,
    configurationAlertCount: sources['tenant-summary'].data
      ? sources['tenant-summary'].data.alerts.length
      : null,
  };
}

/** Etapas abiertas del embudo con su conteo, para la card de Oportunidades. */
function openPipelineByStatus(pipeline: CrmPipelineSummary | null) {
  if (!pipeline) return null;
  const openByStatus: Record<string, number> = {};
  for (const [status, count] of Object.entries(pipeline.data)) {
    if (isOpenPipelineStatus(status)) openByStatus[status] = count;
  }
  return { openByStatus, open: openPipelineCount(pipeline) ?? 0 };
}

/** Áreas cuyo estado ya deriva `dashboard-module-health`. */
const MODULE_HEALTH_AREA_IDS = ['help-desk', 'scheduling', 'opportunities', 'inventory'] as const;

function subscribersAreaHealth(sources: DashboardSourcesState): DashboardAreaHealth {
  const { label, href } = DASHBOARD_AREA_REGISTRY.subscribers;
  const data = sources.subscribers.data;
  if (!data) return { label, status: 'unknown', href };
  if (data.fiscalIncomplete > 0) {
    return { label, status: 'attention', href: `${href}?queue=fiscalIncomplete` };
  }
  if (data.contactPending > 0) {
    return { label, status: 'attention', href: `${href}?queue=contactPending` };
  }
  return { label, status: 'ok', href };
}

function billingAreaHealth(sources: DashboardSourcesState): DashboardAreaHealth {
  const { label, href } = DASHBOARD_AREA_REGISTRY.billing;
  const overdue = sources['billing-summary'].data?.overdue;
  if (!overdue) return { label, status: 'unknown', href };
  if (Number(overdue.amount) === 0) return { label, status: 'ok', href };
  const overdueHref = `${href}?paymentState=VENCIDO`;
  const oldest = overdue.buckets.find((bucket) => bucket.bucket === '90_plus');
  if (Number(oldest?.amount ?? 0) > 0) return { label, status: 'at-risk', href: overdueHref };
  return { label, status: 'attention', href: overdueHref };
}

function provisioningAreaHealth(sources: DashboardSourcesState): DashboardAreaHealth {
  const { label, href } = DASHBOARD_AREA_REGISTRY.provisioning;
  const data = sources.provisioning.data;
  if (!data) return { label, status: 'unknown', href };
  if (data.failed > 0) return { label, status: 'at-risk', href: `${href}?queue=FAILED` };
  if (data.closedUnprovisioned > 0) {
    return { label, status: 'attention', href: `${href}?queue=CLOSED_UNPROVISIONED` };
  }
  return { label, status: 'ok', href };
}

/** R-5 · última lectura del inicio; la clave (persona, perfil y empresa) vive en el módulo de caché. */
interface DashboardCacheEntry {
  sources: DashboardSourcesState;
  lastFetchedAt: string | null;
  partialStale: boolean;
}

async function fetchSource(
  sourceId: Exclude<DashboardDataSourceId, 'tenant-summary'>,
  slug: string,
  date: Date,
  timeZone: string,
): Promise<unknown> {
  switch (sourceId) {
    case 'public-branding':
      return tenantSelfApi.getPublicBranding(slug);
    case 'tenant-me': {
      const [tenant, settings] = await Promise.all([
        tenantSelfApi.getMe(slug),
        tenantSelfApi.getSettings(slug),
      ]);
      return { tenant, settings };
    }
    case 'wfm':
      return wfmApi.dashboard.getSummary(slug);
    case 'today-agenda': {
      const day = dayKeyOf(date, timeZone);
      // Hasta la medianoche siguiente de la empresa, como antes (el contrato del resumen).
      const { from } = dayRangeInstants(day, day, timeZone);
      const { from: to } = dayRangeInstants(addCivilDays(day, 1), addCivilDays(day, 1), timeZone);
      const { data } = await wfmApi.events.list(
        { from: from.toISOString(), to: to.toISOString(), limit: 4 },
        slug,
      );
      return {
        day,
        visits: data.map(({ id, scheduledStartAt, type, status }) => ({
          id,
          scheduledStartAt,
          type,
          status,
        })),
      };
    }
    case 'assurance':
      return assuranceApi.dashboard.getSummary(slug);
    case 'commercial':
      return commercialApi.getDashboardSummary(slug);
    case 'inventory':
      return inventoryApi.dashboard(slug);
    case 'crm':
      return crmApi.getPipelineSummary(slug);
    case 'audit':
      return loadAuditFeed({ slug, force: true });
    case 'subscribers':
      return subscribersApi.queueCounts(slug);
    case 'cutoff': {
      // Solo interesa el total: se pide la página mínima.
      const day = dayKeyOf(date, timeZone);
      const agenda = await billingCyclesApi.cutoffAgenda({ date: day, limit: 1 }, slug);
      return { day, total: agenda.meta.total };
    }
    case 'provisioning': {
      // Solo interesan los totales de cada cola.
      const [inExecution, failed, closedUnprovisioned] = await Promise.all(
        (['IN_EXECUTION', 'FAILED', 'CLOSED_UNPROVISIONED'] as const).map((queue) =>
          networkApi.listProvisioningInbox({ queue, limit: 1 }, slug),
        ),
      );
      return {
        inExecution: inExecution!.meta.total,
        failed: failed!.meta.total,
        closedUnprovisioned: closedUnprovisioned!.meta.total,
      };
    }
    case 'replenishment':
      return (await inventoryApi.listReplenishmentSuggestions(slug)).length;
    case 'billing-summary':
      return dashboardSeriesApi.billingSummary(slug);
    case 'subscribers-summary':
      return dashboardSeriesApi.subscribersSummary(slug);
    case 'cases-series':
      return dashboardSeriesApi.casesSeries(slug, 31);
    default: {
      const _exhaustive: never = sourceId;
      return _exhaustive;
    }
  }
}

function IdentityOnlyCard({ branding }: { branding: TenantPublicBranding | null }) {
  const name = branding?.displayName ?? branding?.productName ?? 'Tu empresa';
  return (
    <Panel
      density="compact"
      title={name}
      description="Identidad visible de tu organización"
      actions={
        <Button asChild variant="link" size="lg">
          <Link href="/dashboard/profile">Ver mi perfil</Link>
        </Button>
      }
    >
      <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
        El detalle operativo vive en Configuración cuando tu perfil lo permita.
      </p>
    </Panel>
  );
}

function BlockError({
  title,
  message,
  onRetry,
}: {
  title: string;
  message: string;
  onRetry: () => void;
}) {
  return (
    <Panel density="compact" title={title}>
      <Alert
        variant="error"
        density="compact"
        live="polite"
        icon={<CircleAlert />}
        action={
          <Button type="button" variant="link" size="lg" onClick={onRetry}>
            Reintentar
          </Button>
        }
      >
        <AlertTitle as="p">{message}</AlertTitle>
      </Alert>
    </Panel>
  );
}

function BlockLoading({ title, rows = 3 }: { title: string; rows?: number }) {
  return (
    <Panel density="compact" title={title} busy>
      <div className="space-y-3">
        {Array.from({ length: rows }).map((_, i) => (
          <SkeletonBlock key={i} className="h-12 rounded-xl" />
        ))}
      </div>
    </Panel>
  );
}

function BlockEmpty({
  icon,
  title,
  description,
  action,
}: {
  icon?: ReactNode;
  title?: string;
  description: string;
  action: ReactNode;
}) {
  return (
    <EmptyState
      variant="block"
      {...(icon ? { icon } : {})}
      title={title ?? 'Sin pendientes'}
      message={description}
      action={action}
    />
  );
}

/** Aviso `aria-live` de una fuente que se vuelve a leer sin perder la última lectura. */
function UpdatingNotice() {
  return (
    <p
      className="mb-3 text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400"
      aria-live="polite"
    >
      Actualizando
    </p>
  );
}

function fieldAlertSeverityLabel(severity: 'critical' | 'warning' | 'info'): string {
  if (severity === 'critical') return 'Crítico';
  if (severity === 'warning') return 'Atención';
  return 'Informativo';
}

const FIELD_ALERT_SEVERITY_ORDER: Record<WfmDashboardAlert['severity'], number> = {
  critical: 0,
  warning: 1,
  info: 2,
};

/** Orden estable de atención: el riesgo más alto aparece primero. */
export function sortFieldAlertsBySeverity(
  alerts: readonly WfmDashboardAlert[],
): WfmDashboardAlert[] {
  return alerts
    .map((alert, index) => ({ alert, index }))
    .sort(
      (left, right) =>
        FIELD_ALERT_SEVERITY_ORDER[left.alert.severity] -
          FIELD_ALERT_SEVERITY_ORDER[right.alert.severity] || left.index - right.index,
    )
    .map(({ alert }) => alert);
}

function fieldAlertSeverityVariant(
  severity: 'critical' | 'warning' | 'info',
): 'error' | 'warning' | 'info' {
  if (severity === 'critical') return 'error';
  if (severity === 'warning') return 'warning';
  return 'info';
}

function FieldAttentionBlock({
  sources,
  onRetry,
  maxItems = 5,
}: {
  sources: DashboardSourcesState;
  onRetry: () => void;
  maxItems?: number;
}) {
  const state = sources.wfm;
  const title = resolveDashboardBlock('field-attention').title;
  if (state.status === 'loading' && !state.data) {
    return <BlockLoading title={title} rows={3} />;
  }
  if (state.status === 'error' && !state.data) {
    return (
      <BlockError
        title={title}
        message="No pudimos cargar el resumen de operaciones de campo. Reintenta en unos minutos."
        onRetry={onRetry}
      />
    );
  }
  const alerts = sortFieldAlertsBySeverity(state.data?.alerts ?? []);
  return (
    <Panel density="compact" title={title}>
      {state.status === 'updating' ? <UpdatingNotice /> : null}
      {alerts.length === 0 ? (
        <BlockEmpty
          icon={<CircleCheck />}
          title="Sin avisos de campo"
          description="No hay avisos pendientes en operaciones de campo. Revisa la agenda si necesitas programar visitas."
          action={
            <Button asChild variant="link" size="lg">
              <Link href="/dashboard/scheduling/agenda">Ver la agenda de hoy</Link>
            </Button>
          }
        />
      ) : (
        <Table caption="Avisos de campo">
          <TableHeader>
            <TableRow>
              <TableHead>Aviso</TableHead>
              <TableHead>Estado</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {alerts.slice(0, maxItems).map((alert) => (
              <TableRow key={alert.id}>
                <TableCell>
                  <Button asChild variant="bare" size="lg">
                    <Link href="/dashboard/scheduling/agenda">
                      <span className="block">
                        <span className="text-sm font-medium">{alert.title}</span>
                        <span className="mt-1 block text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                          {alert.description}
                        </span>
                      </span>
                    </Link>
                  </Button>
                </TableCell>
                <TableCell>
                  <Badge variant={fieldAlertSeverityVariant(alert.severity)}>
                    {fieldAlertSeverityLabel(alert.severity)}
                  </Badge>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </Panel>
  );
}

function CommercialAttentionBlock({
  sources,
  onRetry,
  highlight,
  accountantOnly,
  headingRef,
}: {
  sources: DashboardSourcesState;
  onRetry: () => void;
  highlight?: boolean;
  accountantOnly?: boolean;
  headingRef?: Ref<HTMLHeadingElement> | undefined;
}) {
  const state = sources.commercial;
  const title = resolveDashboardBlock('commercial-attention').title;
  const headingProps = {
    id: 'commercial-attention',
    ...(headingRef ? { titleRef: headingRef } : {}),
  };
  if (state.status === 'loading' && !state.data) {
    return <BlockLoading title={title} rows={5} />;
  }
  if (state.status === 'error' && !state.data) {
    return (
      <BlockError
        title={title}
        message="No pudimos cargar la atención comercial. Reintenta en unos minutos."
        onRetry={onRetry}
      />
    );
  }

  const priceReasons = new Set([
    'missing_current_price',
    'tax_rules_coverage_gap',
    'bundle_inactive_items',
  ]);
  let items = state.data?.attentionItems ?? [];
  if (accountantOnly) {
    items = items.filter((item) => priceReasons.has(item.reason));
  }
  items = items.slice(0, 5);

  return (
    <Panel density="compact" title={title} {...headingProps}>
      {highlight ? (
        <p
          role="status"
          aria-live="polite"
          aria-label="Atención comercial. Revisa las ofertas en riesgo."
          className={cn('mb-3 text-xs font-medium', toneTextVariants({ tone: 'warning' }))}
        >
          Atención comercial. Revisa las ofertas en riesgo.
        </p>
      ) : null}
      {state.status === 'updating' ? <UpdatingNotice /> : null}
      {items.length === 0 ? (
        (state.data?.catalogActiveCount ?? 0) === 0 ? (
          <BlockEmpty
            icon={<PackageOpen />}
            title="Aún no has creado tu catálogo"
            description="Crea el primer plan para empezar a vender y facturar sin huecos."
            action={
              <Button asChild variant="link" size="lg">
                <Link href="/dashboard/commercial?tab=plans">Crear el primer plan</Link>
              </Button>
            }
          />
        ) : (state.data?.offersAtRiskCount ?? 0) > 0 ? (
          // Sin `commercial.offers.read` el resumen no nombra ofertas: no se puede decir «completo».
          <BlockEmpty
            title="Hay ofertas que requieren atención"
            description="Pide a quien administra las ofertas que las revise."
            action={
              <Button asChild variant="link" size="lg">
                <Link href="/dashboard/commercial">Ver el catálogo</Link>
              </Button>
            }
          />
        ) : (
          <BlockEmpty
            icon={<CircleCheck />}
            title="Tu catálogo está completo"
            description="No hay ofertas que requieran atención ahora. Puedes revisar el catálogo cuando quieras."
            action={
              <Button asChild variant="link" size="lg">
                <Link href="/dashboard/commercial">Ver el catálogo</Link>
              </Button>
            }
          />
        )
      ) : (
        <ul className="space-y-3">
          {items.map((item) => (
            <li key={item.id}>
              <ListRow asChild size="lg">
                <Link
                  href={`/dashboard/commercial?tab=${encodeURIComponent(item.destinoTab)}&focus=${encodeURIComponent(item.id)}`}
                >
                  <span className="text-sm font-medium text-iwana-primary dark:text-white/90">
                    {item.name}
                  </span>
                  <span className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                    {commercialAttentionReasonLabel(item.reason)}
                  </span>
                </Link>
              </ListRow>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function renderDashboardBlock({
  blockId,
  sources,
  highlightCommercial,
  onRetrySource,
  historyMinimized,
  plansOnlyCommercial,
  fieldAttentionMax,
  today,
  timeZone,
  commercialHeadingRef,
}: {
  blockId: DashboardBlockId;
  sources: DashboardSourcesState;
  highlightCommercial: boolean;
  onRetrySource: (sourceId: DashboardDataSourceId) => void;
  /** El historial es lo único que se compone: vista breve, sin «ver todo». */
  historyMinimized: boolean;
  /** Sin `commercial.offers.read` la atención comercial solo lista lo de precios y reglas. */
  plansOnlyCommercial: boolean;
  fieldAttentionMax: number;
  today: string;
  timeZone: string | null;
  commercialHeadingRef?: Ref<HTMLHeadingElement> | undefined;
}) {
  switch (blockId) {
    case 'today-agenda': {
      const visits = sources['today-agenda'];
      const cutoff = sources.cutoff;
      const visitsAllowed = visits.error !== FORBIDDEN_SUMMARY_MESSAGE;
      const cutoffAllowed = cutoff.error !== FORBIDDEN_SUMMARY_MESSAGE;
      if (!visitsAllowed && !cutoffAllowed) return null;
      const failedSources = (['today-agenda', 'cutoff'] as const).filter(
        (id) => sources[id].status === 'error' && sources[id].error !== FORBIDDEN_SUMMARY_MESSAGE,
      );
      return (
        <DashboardTodayAgenda
          key={blockId}
          day={today}
          timeZone={timeZone}
          visits={visits.data?.day === today ? (currentData(visits)?.visits ?? []) : []}
          visitsAllowed={visitsAllowed}
          cutoff={cutoff.data?.day === today ? (currentData(cutoff)?.total ?? null) : null}
          loading={[visits, cutoff].some(({ status }) => status === 'idle' || status === 'loading')}
          unavailable={failedSources.map((id) =>
            id === 'today-agenda' ? 'las visitas' : 'los cortes',
          )}
          onRetry={() => {
            for (const id of failedSources) onRetrySource(id);
          }}
        />
      );
    }
    case 'field-attention':
      return (
        <FieldAttentionBlock
          key={blockId}
          sources={sources}
          maxItems={fieldAttentionMax}
          onRetry={() => onRetrySource('wfm')}
        />
      );
    case 'commercial-attention':
      return (
        <CommercialAttentionBlock
          key={blockId}
          sources={sources}
          highlight={highlightCommercial}
          accountantOnly={plansOnlyCommercial}
          headingRef={commercialHeadingRef}
          onRetry={() => onRetrySource('commercial')}
        />
      );
    case 'change-history': {
      const audit = sources.audit;
      // Sin `audit.logs.read` no es un fallo: el bloque no se compone para esta persona.
      if (audit.error === FORBIDDEN_SUMMARY_MESSAGE) return null;
      return (
        <section key={blockId} aria-label={resolveDashboardBlock(blockId).title}>
          <RecentActivityPanel
            dashboardPreview={!historyMinimized}
            entries={audit.data}
            status={audit.status}
            error={audit.error}
            onRetry={() => onRetrySource('audit')}
            minimized={historyMinimized}
          />
        </section>
      );
    }
    default: {
      const _exhaustive: never = blockId;
      return _exhaustive;
    }
  }
}

function ModuleHealthBand({
  moduleHealthIds,
  sources,
  requestedSources,
  today,
  firstLoadPending,
  overflowOpen,
  onToggleOverflow,
  onRetrySource,
}: {
  moduleHealthIds: readonly DashboardModuleHealthId[];
  sources: DashboardSourcesState;
  requestedSources: readonly DashboardDataSourceId[];
  today: string;
  firstLoadPending: boolean;
  overflowOpen: boolean;
  onToggleOverflow: () => void;
  onRetrySource: (sourceId: DashboardDataSourceId) => void;
}) {
  const snapshot = buildModuleHealthSnapshot(sources, requestedSources, today);
  const { visibleIds, overflowIds } = splitDashboardModuleHealthIds(moduleHealthIds);
  const renderedIds = overflowOpen ? [...visibleIds, ...overflowIds] : visibleIds;
  const chips = renderedIds.map((id) => resolveModuleHealthChip(id, snapshot));
  const failedSources = new Set<DashboardDataSourceId>();
  for (const chip of chips) {
    if (chip.state === 'error') {
      for (const sourceId of chip.sources) failedSources.add(sourceId);
    }
  }

  return (
    <section aria-label="Salud de la operación" className="space-y-2">
      <p className="portal-eyebrow">Salud de la operación</p>
      {failedSources.size > 0 ? (
        <Alert
          variant="error"
          density="compact"
          live="polite"
          icon={<CircleAlert />}
          action={
            <Button
              type="button"
              variant="link"
              size="lg"
              onClick={() => {
                for (const sourceId of failedSources) onRetrySource(sourceId);
              }}
            >
              Reintentar
            </Button>
          }
        >
          <AlertTitle as="p">No pudimos cargar el estado de algunos módulos. Reintenta.</AlertTitle>
        </Alert>
      ) : null}
      {firstLoadPending ? (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-4" aria-busy="true">
          {Array.from({ length: Math.min(4, moduleHealthIds.length) || 4 }).map((_, index) => (
            <SkeletonBlock key={index} className="h-11 rounded-2xl" />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-4">
          {chips.map((chip) => (
            <ModuleHealthChip
              key={chip.id}
              label={chip.label}
              status={chip.status}
              value={chip.value}
              state={chip.state}
              {...(chip.state === 'error' ? {} : { href: chip.href })}
            />
          ))}
        </div>
      )}
      {overflowIds.length > 0 ? (
        <Button
          type="button"
          variant="link"
          size="lg"
          aria-expanded={overflowOpen}
          onClick={onToggleOverflow}
        >
          {overflowOpen ? 'Ocultar módulos' : 'Ver más módulos'}
        </Button>
      ) : null}
    </section>
  );
}

const DASHBOARD_SOURCE_IDS = Object.keys(DASHBOARD_SOURCE_PERMISSIONS) as DashboardDataSourceId[];

/** Conserva la misma referencia mientras el valor no cambie: un refetch de permisos que no altera nada no recarga el inicio. */
function useStableValue<T>(value: T): T {
  const ref = useRef(value);
  if (JSON.stringify(ref.current) !== JSON.stringify(value)) ref.current = value;
  return ref.current;
}

/**
 * Cliente del inicio empresarial del portal.
 * Composición por permiso efectivo + fan-out `Promise.allSettled` con degradación por bloque.
 * HLD-MOD02-DASHBOARD-EMPRESA-v2.0 §4.4 / §5 · UX spec §4 / §9
 */
export function DashboardClient() {
  const { user } = useAuth();
  /** La categoría solo identifica la caché de sesión; no decide qué se compone. */
  const cacheRole = user?.role ?? '';
  /** `sub` de la sesión: parte de la clave de la caché del inicio (P2-2). */
  const userId = user?.id ?? '';
  const {
    status: permissionsStatus,
    effectivePermissions,
    hasPermission,
    retry,
  } = usePermissions();
  // La composición y las fuentes salen de las claves efectivas (ADR-120, F-06). Con los permisos aún
  // sin cargar no hay qué componer; degradados y sin ningún conjunto confirmado antes, tampoco.
  const permissionsResolved = permissionsStatus !== 'loading';
  const permissionsUnavailable =
    permissionsStatus === 'degraded' && effectivePermissions.size === 0;
  // `loadSources` no depende de los permisos: lee siempre los vigentes.
  const hasPermissionRef = useRef(hasPermission);
  hasPermissionRef.current = hasPermission;
  const composition = useStableValue(composeDashboard(hasPermission));
  // Una fuente sin la clave de su endpoint no se pide y queda como «sin acceso».
  const deniedIds = useStableValue(
    DASHBOARD_SOURCE_IDS.filter(
      (id) => !DASHBOARD_SOURCE_PERMISSIONS[id].every((key) => hasPermission(key)),
    ),
  );
  const deniedSources = useMemo<ReadonlySet<DashboardDataSourceId>>(
    () => new Set(deniedIds),
    [deniedIds],
  );
  const requestedSources = useStableValue(resolveDashboardDataSources(composition, hasPermission));

  const [sources, setSources] = useState<DashboardSourcesState>(() => createInitialSources());
  const [lastFetchedAt, setLastFetchedAt] = useState<string | null>(null);
  const [partialStale, setPartialStale] = useState(false);
  const [initialLoadDone, setInitialLoadDone] = useState(false);
  const [highlightCommercial, setHighlightCommercial] = useState(false);
  const [moduleHealthOverflowOpen, setModuleHealthOverflowOpen] = useState(false);
  const [period, setPeriod] = useState<DashboardPeriod>('mes');
  const [refreshing, setRefreshing] = useState(false);
  const activeLoadsRef = useRef(0);
  const lastFetchedAtRef = useRef<string | null>(null);
  const tenantTimeZoneRef = useRef<string | undefined>(undefined);
  const [companyTimeZone, setCompanyTimeZone] = useState<string | null>(null);
  const commercialHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const pendingCacheWriteRef = useRef<{
    key: DashboardSessionCacheKey;
    value: DashboardCacheEntry;
  } | null>(null);

  useEffect(() => {
    const pending = pendingCacheWriteRef.current;
    if (!pending) return;
    pendingCacheWriteRef.current = null;
    writeDashboardSessionCache<DashboardCacheEntry>(pending.key, pending.value);
  }, [sources]);

  const loadSources = useCallback(
    async (options: {
      sourceIds: readonly DashboardDataSourceId[];
      silent: boolean;
      slug: string;
      cacheKey: DashboardSessionCacheKey;
      /** Fuentes sin la clave de permiso: no se piden y quedan como «sin acceso». */
      deniedSources?: ReadonlySet<DashboardDataSourceId>;
    }) => {
      const { sourceIds, silent, slug, cacheKey, deniedSources } = options;
      const date = new Date();
      if (sourceIds.length === 0) {
        setInitialLoadDone(true);
        return;
      }
      activeLoadsRef.current += 1;

      setSources((prev) => {
        const next: DashboardSourcesState = { ...prev };
        for (const id of sourceIds) {
          const current = prev[id];
          const patch = {
            data: current.data,
            error: null,
            lastSuccessAt: current.lastSuccessAt,
            status: (silent && current.data ? 'updating' : 'loading') as LoadStatus,
          };
          assignSource(next, id, patch);
        }
        return next;
      });

      const summary = sourceIds.includes('tenant-summary') ? dashboardApi.getSummary(slug) : null;
      const tenantTimeZone = summary?.then(
        ({ settings }) => {
          const zone = validTimeZone(settings.timezone);
          tenantTimeZoneRef.current = zone;
          return zone;
        },
        () => tenantTimeZoneRef.current,
      );
      // Zona de la empresa según lo que la persona puede leer, nunca la del navegador: resumen de
      // empresa; si no, `tenant.read` (ajustes de la empresa); si no, la zona de la agenda con
      // cualquiera de `COMPANY_ZONE_READ_PERMISSIONS`. Sin ninguna clave no se pide nada.
      let companyZone: Promise<string | undefined> | undefined;
      const resolveCompanyTimeZone = async (): Promise<string | undefined> => {
        const fromSummary = await (tenantTimeZone ?? tenantTimeZoneRef.current);
        if (fromSummary) return fromSummary;
        const read = hasPermissionRef.current(AccessPermissionKey.TENANT_READ)
          ? async () => (await tenantSelfApi.getSettings(slug)).timezone
          : COMPANY_ZONE_READ_PERMISSIONS.some((key) => hasPermissionRef.current(key))
            ? async () => (await wfmApi.agendaSettings(slug)).timezone
            : null;
        if (!read) return undefined;
        companyZone ??= read().then(
          (timezone) => {
            const zone = validTimeZone(timezone);
            if (!zone) return undefined;
            tenantTimeZoneRef.current = zone;
            setCompanyTimeZone(zone);
            return zone;
          },
          () => undefined,
        );
        return companyZone;
      };
      const settled = await Promise.allSettled(
        sourceIds.map(async (id) => {
          if (id === 'tenant-summary') return { id, data: await summary };
          if (deniedSources?.has(id)) {
            throw Object.assign(new Error(FORBIDDEN_SUMMARY_MESSAGE), { status: 403 });
          }
          const timeZone =
            id === 'today-agenda' || id === 'cutoff' ? await resolveCompanyTimeZone() : undefined;
          // Sin la zona de la empresa no se pide el día: nunca se usa la del navegador.
          if ((id === 'today-agenda' || id === 'cutoff') && !timeZone) {
            throw new Error('No pudimos obtener la zona horaria de la empresa.');
          }
          return { id, data: await fetchSource(id, slug, date, timeZone ?? '') };
        }),
      );

      const fetchedAt = new Date().toISOString();
      const allSucceeded = settled.every((result) => result.status === 'fulfilled');
      setSources((prev) => {
        const next: DashboardSourcesState = { ...prev };
        for (let i = 0; i < settled.length; i++) {
          const result = settled[i]!;
          const sourceId = sourceIds[i]!;
          if (result.status === 'fulfilled') {
            assignSource(next, sourceId, {
              status: 'success',
              data: result.value.data,
              error: null,
              lastSuccessAt: fetchedAt,
            });
          } else {
            const previous = prev[sourceId];
            const error = mapSourceError(
              result.reason,
              'No pudimos cargar este resumen. Reintenta en unos minutos.',
            );
            const accessLost =
              error === FORBIDDEN_SUMMARY_MESSAGE || error === EXPIRED_SUMMARY_MESSAGE;
            assignSource(next, sourceId, {
              status: 'error',
              data: accessLost ? null : previous.data,
              error,
              lastSuccessAt: accessLost ? null : previous.lastSuccessAt,
            });
          }
        }
        const previousComplete = lastFetchedAtRef.current;
        const nextLastFetchedAt = allSucceeded ? fetchedAt : previousComplete;
        const nextPartialStale = !allSucceeded && Boolean(nextLastFetchedAt);
        // R-5 · snapshot de sesión para volver con «Atrás» sin refetch (clave con la persona).
        // Se guarda tras el commit: escribir aquí avisa al menú en pleno render (setState ajeno).
        pendingCacheWriteRef.current = {
          key: cacheKey,
          value: {
            sources: next,
            lastFetchedAt: nextLastFetchedAt,
            partialStale: nextPartialStale,
          },
        };
        return next;
      });

      if (allSucceeded) {
        lastFetchedAtRef.current = fetchedAt;
        setLastFetchedAt(fetchedAt);
        setPartialStale(false);
      } else {
        setPartialStale(Boolean(lastFetchedAtRef.current));
      }
      setInitialLoadDone(true);
      activeLoadsRef.current -= 1;
    },
    [],
  );

  useEffect(() => {
    const syncPeriod = () => setPeriod(readDashboardPeriod(window.location.search));
    syncPeriod();
    window.addEventListener('popstate', syncPeriod);
    return () => window.removeEventListener('popstate', syncPeriod);
  }, []);

  const selectPeriod = (next: DashboardPeriod) => {
    if (period === next) return;
    const url = new URL(window.location.href);
    url.searchParams.set('periodo', next);
    window.history.pushState(null, '', url);
    setPeriod(next);
  };

  const refresh = async () => {
    if (!user || permissionsUnavailable || activeLoadsRef.current > 0) return;
    const slug = resolveTenantSlug().slug;
    if (!slug) return;
    setRefreshing(true);
    try {
      await loadSources({
        sourceIds: requestedSources,
        silent: true,
        slug,
        cacheKey: { userId, role: cacheRole, slug },
        deniedSources,
      });
    } finally {
      setRefreshing(false);
    }
  };

  const retrySource = useCallback(
    (sourceId: DashboardDataSourceId) => {
      if (!user) return;
      const slug = resolveTenantSlug().slug;
      if (!slug) return;
      void loadSources({
        sourceIds: [sourceId],
        silent: true,
        slug,
        cacheKey: { userId, role: cacheRole, slug },
        deniedSources,
      });
    },
    [cacheRole, deniedSources, loadSources, user, userId],
  );

  const hasUser = Boolean(user);
  useEffect(() => {
    if (!hasUser) {
      setInitialLoadDone(true);
      return;
    }

    // Los permisos deciden qué se compone y qué fuentes se piden: se espera a conocerlos.
    if (!permissionsResolved) return;
    if (permissionsUnavailable) {
      setInitialLoadDone(true);
      return;
    }

    const slug = resolveTenantSlug().slug;
    if (!slug) {
      setInitialLoadDone(true);
      return;
    }

    const cacheKey: DashboardSessionCacheKey = { userId, role: cacheRole, slug };
    const cached = readDashboardSessionCache<DashboardCacheEntry>(cacheKey);
    tenantTimeZoneRef.current = validTimeZone(
      cached?.sources['tenant-summary'].data?.settings.timezone,
    );
    const today = tenantTimeZoneRef.current ? dayKeyOf(new Date(), tenantTimeZoneRef.current) : '';
    if (
      cached &&
      // Si ahora se compone una fuente que la lectura guardada nunca pidió, se vuelve a pedir.
      requestedSources.every(
        (id) => deniedSources.has(id) || cached.sources[id].status !== 'idle',
      ) &&
      (['today-agenda', 'cutoff'] as const).every((id) => {
        const data = cached.sources[id].data;
        return !data || data.day === today;
      })
    ) {
      // R-5 · restaurar último estado leído; no disparar red.
      setSources(cached.sources);
      lastFetchedAtRef.current = cached.lastFetchedAt;
      setLastFetchedAt(cached.lastFetchedAt);
      setPartialStale(cached.partialStale);
      setInitialLoadDone(true);
      return;
    }

    void loadSources({
      sourceIds: requestedSources,
      silent: false,
      slug,
      cacheKey,
      deniedSources,
    });
  }, [
    cacheRole,
    deniedSources,
    hasUser,
    loadSources,
    permissionsResolved,
    permissionsUnavailable,
    requestedSources,
    userId,
  ]);

  useEffect(() => {
    const onVisibility = () => {
      if (
        document.visibilityState !== 'visible' ||
        !hasUser ||
        permissionsUnavailable ||
        !lastFetchedAt ||
        activeLoadsRef.current > 0
      )
        return;
      const elapsed = Date.now() - new Date(lastFetchedAt).getTime();
      const timeZone = tenantTimeZoneRef.current;
      if (
        elapsed < TAB_REFRESH_MS &&
        (!timeZone || dayKeyOf(new Date(), timeZone) === dayKeyOf(lastFetchedAt, timeZone))
      )
        return;
      const slug = resolveTenantSlug().slug;
      if (!slug) return;
      const operational = requestedSources.filter(
        (id) => id !== 'public-branding' && id !== 'tenant-summary' && id !== 'tenant-me',
      );
      if (operational.length === 0) return;
      void loadSources({
        sourceIds: operational,
        silent: true,
        slug,
        cacheKey: { userId, role: cacheRole, slug },
        deniedSources,
      });
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [
    cacheRole,
    deniedSources,
    hasUser,
    lastFetchedAt,
    loadSources,
    permissionsUnavailable,
    requestedSources,
    userId,
  ]);

  useLayoutEffect(() => {
    if (!highlightCommercial) return;
    const heading = commercialHeadingRef.current;
    if (!heading) return;
    heading.focus();
    const reduceMotion =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!reduceMotion && typeof heading.scrollIntoView === 'function') {
      heading.scrollIntoView({ block: 'start' });
    }
  }, [highlightCommercial]);

  if (!user) {
    return (
      <div className="space-y-4">
        <PageHeader title="Inicio" description="No pudimos determinar tu perfil de acceso." />
      </div>
    );
  }

  if (!permissionsResolved) {
    return (
      <div className="space-y-4" aria-busy="true">
        <PageHeader title="Inicio" description="Verificando tu acceso" />
        <SkeletonBlock className="h-24" />
        <SkeletonBlock className="h-64" />
      </div>
    );
  }

  // Sin accesos confirmados no hay con qué componer el inicio: se avisa y se deja reintentar.
  if (permissionsUnavailable) {
    return (
      <div className="space-y-4">
        <PageHeader title="Inicio" />
        <Alert
          variant="error"
          live="polite"
          icon={<CircleAlert />}
          action={
            <Button type="button" variant="link" onClick={retry}>
              Reintentar
            </Button>
          }
        >
          <AlertTitle as="p">No pudimos verificar tu acceso</AlertTitle>
          <AlertDescription>
            Intenta nuevamente en unos segundos. Si el problema continúa, contacta a un
            administrador.
          </AlertDescription>
        </Alert>
      </div>
    );
  }

  const branding = sources['public-branding'].data;
  const summaryTenant = sources['tenant-summary'].data?.tenant;
  const meTenant = sources['tenant-me'].data
    ? toSummaryTenant(sources['tenant-me'].data.tenant)
    : null;
  const operationalTenant = summaryTenant ?? meTenant;
  const operationalSettings =
    sources['tenant-summary'].data?.settings ?? sources['tenant-me'].data?.settings ?? null;

  const companyTitle =
    operationalTenant?.name ?? branding?.displayName ?? branding?.productName ?? 'Inicio';

  const firstLoadPending = !initialLoadDone;
  // Solo la zona de la empresa: mientras no llega no hay día ni hora (nunca la del navegador).
  const timeZone =
    validTimeZone(sources['tenant-summary'].data?.settings.timezone) ?? companyTimeZone;
  const today = timeZone ? dayKeyOf(new Date(), timeZone) : '';

  const hasAttention = composition.attentionIds.length > 0;
  // Sin permiso sobre una fuente no es un fallo: esa fila no se compone para esta persona.
  const attentionQueue = resolveAttentionQueue({
    allowedIds: composition.attentionIds.filter(
      (id) => sources[DASHBOARD_ATTENTION_SOURCES[id]].error !== FORBIDDEN_SUMMARY_MESSAGE,
    ),
    sourceStatus: (id) => sources[id].status,
    counts: attentionCounts(sources, today),
    todayLocalDate: today,
    totals: { 'requests-overdue': sources.wfm.data?.pendingInbox?.totalOpen ?? null },
    incompleteIds:
      sources.wfm.data?.pendingInbox === null ? ['requests-overdue', 'requests-ready'] : [],
  });

  const healthSnapshot = buildModuleHealthSnapshot(sources, requestedSources, today);
  const areaHealth = {
    ...Object.fromEntries(
      MODULE_HEALTH_AREA_IDS.map((id) => {
        const chip = resolveModuleHealthChip(id, healthSnapshot);
        return [id, { label: chip.label, status: chip.status, href: chip.href }];
      }),
    ),
    billing: billingAreaHealth(sources),
    subscribers: subscribersAreaHealth(sources),
    provisioning: provisioningAreaHealth(sources),
  } as Record<DashboardAreaId, DashboardAreaHealth>;

  // Sin permiso sobre su fuente, la celda no se monta: no es un fallo ni un cero (HLD v3.0 §2).
  const isForbidden = (sourceId: DashboardDataSourceId) =>
    sources[sourceId].status === 'error' && sources[sourceId].error === FORBIDDEN_SUMMARY_MESSAGE;
  const pulseMetricIds = composition.metricIds.filter(
    (metricId) => !resolveDashboardMetric(metricId).sources.every(isForbidden),
  );

  const pulseCells: PulseCellData[] = pulseMetricIds.map((metricId) => {
    const def = resolveDashboardMetric(metricId);
    const status = metricSourceStatus(metricId, sources);
    const href = def.buildHref(today);
    return {
      id: metricId,
      label: def.label,
      value: metricValue(metricId, sources),
      formatValue: def.sources.includes('billing-summary')
        ? formatDashboardMoneyCompact
        : undefined,
      delta: metricDelta(metricId, sources),
      hint: metricHint(metricId, sources),
      visual: metricVisual(metricId, sources),
      state: status === 'loading' ? 'loading' : status === 'error' ? 'error' : 'idle',
      updating: status === 'updating',
      href,
      // I-6 no tiene filtro único en destino: enfoca la atención comercial del propio inicio.
      onClick: href ? undefined : () => setHighlightCommercial(true),
      onRetry: () => {
        for (const sourceId of def.sources) retrySource(sourceId);
      },
    };
  });

  const hasAreas = composition.areaIds.length > 0;
  const hasSupport = composition.supportBlockIds.length > 0;

  // B2 izquierda · solo las pestañas cuya fuente respondió con dato.
  const trendSourceOf = (id: (typeof composition.trendIds)[number]) =>
    sources[DASHBOARD_TREND_REGISTRY[id].source];
  const trendTabs = buildDashboardTrendTabs({
    trendIds: composition.trendIds,
    period,
    subscribers: {
      data: currentData(sources['subscribers-summary']),
      updating: sources['subscribers-summary'].status === 'updating',
    },
    collections: {
      data: currentData(sources['billing-summary']),
      updating: sources['billing-summary'].status === 'updating',
    },
    cases: {
      data: currentData(sources['cases-series']),
      updating: sources['cases-series'].status === 'updating',
    },
  });
  const trendLoading =
    firstLoadPending ||
    composition.trendIds.some((id) => {
      const { status } = trendSourceOf(id);
      return status === 'idle' || status === 'loading';
    });
  const hasTrend = trendTabs.length > 0 || (trendLoading && composition.trendIds.length > 0);
  const showDashboardControls = composition.trendIds.length > 0;

  // Sin nada operativo que componer, el historial es lo único del inicio: vista breve, sin «ver todo».
  const { historyMinimized } = composition;
  // El inicio completo (ficha de la empresa por su clave) lleva fecha y encabezado sin marco.
  const fullView = hasPermission(AccessPermissionKey.TENANT_SUMMARY_READ);

  const renderBlock = (blockId: DashboardBlockId) =>
    renderDashboardBlock({
      blockId,
      sources,
      highlightCommercial,
      onRetrySource: retrySource,
      historyMinimized,
      plansOnlyCommercial: composition.commercialAttentionPlansOnly,
      fieldAttentionMax: composition.fieldAttentionMax,
      today,
      timeZone,
      commercialHeadingRef,
    });

  // Con controles, la ayuda va en su fila (ya de 44 px); sin ellos, en una fila propia.
  const trendHint =
    !firstLoadPending &&
    pulseCells.some(({ id, state }) => id === 'P-1' && state === 'idle') &&
    (currentData(sources['subscribers-summary'])?.series.length ?? 0) > 1 ? (
      <InfoHint label="Consultar el gráfico de altas y retiros" text="Altas y retiros">
        El gráfico muestra las altas menos los retiros de suscriptores de cada mes, durante los
        últimos 12 meses.
      </InfoHint>
    ) : null;

  return (
    <div className="space-y-3">
      {/* B0 · Identidad (U-B0bis: sin controles en el encabezado) */}
      <PageHeader
        title={companyTitle}
        actions={
          showDashboardControls ? (
            <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
              <SegmentedControl
                aria-label="Periodo de tendencia"
                options={DASHBOARD_PERIOD_OPTIONS}
                value={period}
                wrap="scroll"
                onValueChange={(next) => selectPeriod(next as DashboardPeriod)}
              />
              <Button
                type="button"
                variant="secondary"
                size="lg"
                disabled={!initialLoadDone || refreshing}
                onClick={() => void refresh()}
              >
                <RefreshCw className="size-4" aria-hidden="true" />
                {refreshing ? 'Actualizando' : 'Actualizar'}
              </Button>
              {trendHint}
            </div>
          ) : null
        }
        description={
          <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1">
            {fullView ? (
              <time dateTime={today} className="first-letter:uppercase">
                {today ? dashboardDateFormatter.format(new Date(`${today}T00:00:00Z`)) : ''}
              </time>
            ) : null}
            <span>
              Última lectura:{' '}
              {lastFetchedAt ? (
                <time dateTime={lastFetchedAt} className="font-mono tabular-nums">
                  {formatLastReadAt(lastFetchedAt, timeZone)}
                </time>
              ) : (
                formatLastReadAt(lastFetchedAt, timeZone)
              )}
            </span>
            {partialStale ? (
              <span role="status" className={toneTextVariants({ tone: 'warning' })}>
                Algunos datos no se actualizaron. Revisa los avisos.
              </span>
            ) : null}
            {Object.values(sources).some((s) => s.status === 'updating') ? (
              <span
                className="text-iwana-secondary-700 dark:text-iwana-secondary-300"
                aria-live="polite"
              >
                Actualizando
              </span>
            ) : null}
          </span>
        }
      />

      <MigrationPurgeNotice />

      {/* B1 · Pulso: una superficie con hasta cinco celdas */}
      <PulseStrip
        cells={pulseCells}
        loading={firstLoadPending}
        ariaLabel={DASHBOARD_PULSE_ARIA_LABEL}
        labels={DASHBOARD_PULSE_LABELS}
        linkComponent={Link}
      />
      {trendHint && !showDashboardControls ? (
        <div className="flex justify-end">{trendHint}</div>
      ) : null}
      {showDashboardControls && !hasTrend && period !== 'mes' ? (
        <p role="status" className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
          No hay series disponibles para este periodo.
        </p>
      ) : null}

      {/* Chips de navegación: solo roles de ejecución en campo */}
      {composition.moduleHealthIds.length > 0 ? (
        <ModuleHealthBand
          moduleHealthIds={composition.moduleHealthIds}
          sources={sources}
          requestedSources={requestedSources}
          today={today}
          firstLoadPending={firstLoadPending}
          overflowOpen={moduleHealthOverflowOpen}
          onToggleOverflow={() => setModuleHealthOverflowOpen((open) => !open)}
          onRetrySource={retrySource}
        />
      ) : null}

      {/* B2 · Tendencia (8) + Requiere tu atención (4) */}
      {hasAttention || hasTrend ? (
        <div className="grid grid-cols-1 items-start gap-3 xl:grid-cols-12">
          {hasAttention ? (
            // Primera en el DOM (lectura y móvil); a la derecha en escritorio.
            <div className={hasTrend ? 'xl:order-last xl:col-span-4' : 'xl:col-span-12'}>
              <AttentionQueue
                state={attentionQueue.state}
                rows={attentionQueue.rows}
                partial={attentionQueue.failedSources.length > 0}
                title={DASHBOARD_ATTENTION_COPY.title}
                description={DASHBOARD_ATTENTION_COPY.description}
                labels={DASHBOARD_ATTENTION_LABELS}
                linkComponent={Link}
                onRetry={() => {
                  for (const sourceId of attentionQueue.failedSources) retrySource(sourceId);
                }}
              />
            </div>
          ) : null}
          {hasTrend ? (
            <div className={hasAttention ? 'xl:col-span-8' : 'xl:col-span-12'}>
              <DashboardTrend tabs={trendTabs} loading={trendLoading} />
            </div>
          ) : null}
        </div>
      ) : null}

      {/* B3 · Por área, en una fila de tres columnas */}
      {hasAreas ? (
        <DashboardAreaCards
          areaIds={composition.areaIds}
          showNetworkAvailability={hasPermission(AccessPermissionKey.NETWORK_CATALOG_READ)}
          health={areaHealth}
          assurance={sources.assurance}
          wfm={sources.wfm}
          pipeline={{
            status: sources.crm.status,
            data: openPipelineByStatus(sources.crm.data),
            error: sources.crm.error,
          }}
          billing={sources['billing-summary']}
          subscribers={sources.subscribers}
          provisioning={sources.provisioning}
          inventory={sources.inventory}
          onRetrySource={retrySource}
        />
      ) : null}

      {/* B4 · Detalle del rol (7) + historial (5) */}
      {composition.dominantBlockId || hasSupport ? (
        <div
          className={cn(
            'grid grid-cols-1 gap-3',
            composition.dominantBlockId && hasSupport && 'xl:grid-cols-12',
          )}
        >
          {/* Las dos columnas miden lo mismo: el último panel de cada una crece hasta el borde de la fila. */}
          {composition.dominantBlockId ? (
            <div className={cn('flex flex-col [&>*]:grow', hasSupport && 'xl:col-span-7')}>
              {renderBlock(composition.dominantBlockId)}
            </div>
          ) : null}
          {hasSupport ? (
            <div
              className={cn(
                'flex flex-col gap-3 [&>:last-child]:grow',
                composition.dominantBlockId && 'xl:col-span-5',
              )}
            >
              {composition.supportBlockIds.map(renderBlock)}
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Identidad de la empresa: solo roles sin composición operativa */}
      {composition.showOperationalTenantCard ? (
        <section aria-label="Estado de la empresa">
          {(() => {
            const requested = new Set(requestedSources);
            const waitsForMe = requested.has('tenant-me');
            const waitsForSummary = requested.has('tenant-summary');
            const meStatus = sources['tenant-me'].status;
            const summaryStatus = sources['tenant-summary'].status;
            const brandingStatus = sources['public-branding'].status;
            const hasOperational = Boolean(operationalTenant && operationalSettings);
            const sourcePending = (status: typeof meStatus) =>
              status === 'idle' || status === 'loading';
            // Solo esperar fuentes que el rol pide. Vista base no llama tenant-me
            // ni summary: si se espera idle, la ficha queda en esqueleto para siempre.
            const b3Pending =
              !hasOperational &&
              (waitsForMe || waitsForSummary
                ? (waitsForMe && sourcePending(meStatus)) ||
                  (waitsForSummary && sourcePending(summaryStatus))
                : sourcePending(brandingStatus));
            const b3Failed =
              !hasOperational &&
              (waitsForMe || waitsForSummary
                ? (waitsForMe && meStatus === 'error') ||
                  (waitsForSummary && summaryStatus === 'error')
                : brandingStatus === 'error');

            if (b3Pending) {
              return <BlockLoading title="Estado de la empresa" rows={2} />;
            }
            if (b3Failed) {
              return (
                <BlockError
                  title="Estado de la empresa"
                  message="No pudimos cargar el resumen de tu empresa. Reintenta en unos minutos."
                  onRetry={() => {
                    if (waitsForSummary) retrySource('tenant-summary');
                    if (waitsForMe) retrySource('tenant-me');
                    if (!waitsForMe && !waitsForSummary) retrySource('public-branding');
                  }}
                />
              );
            }
            if (operationalTenant && operationalSettings) {
              return (
                <TenantSummaryCard tenant={operationalTenant} settings={operationalSettings} />
              );
            }
            return <IdentityOnlyCard branding={branding} />;
          })()}
        </section>
      ) : null}
    </div>
  );
}

/** Expone limpieza de caché de sesión para pruebas. */
export function __resetDashboardSessionCacheForTests(): void {
  clearDashboardSessionCache();
}
