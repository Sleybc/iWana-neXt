import { createRequire } from 'node:module';
import { expect, type Page } from '@playwright/test';
import type {
  PlatformHealthComponent,
  PlatformHealthDay,
  PlatformHealthHistory,
  PlatformQueueSnapshot,
  PlatformUsersSummary,
  TenantStatusSummary,
  TenantUsage,
  TenantUsageItem,
} from '@iwana/shared';
import { nextTotpCode } from '../../../scripts/lib/platform-session.mjs';

export interface WebTenantMock {
  id: string;
  name: string;
  slug: string;
  schemaName: string;
  status: string;
  contactEmail: string;
  maxSubscribers: number;
  settings: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface WebAuditActorMock {
  id: string | null;
  type: 'tenant' | 'platform' | 'system' | 'unknown';
  displayName: string;
  role?: string;
  status?: string;
  isDeleted?: boolean;
}

export interface WebPlatformAuditEntryMock {
  id: string;
  userId: string | null;
  actor?: WebAuditActorMock | null;
  action: string;
  entityType: string;
  entityId: string | null;
  oldValue: Record<string, unknown> | null;
  newValue: Record<string, unknown> | null;
  ipAddress: string | null;
  userAgent: string | null;
  requestId: string | null;
  createdAt: string;
}

export interface WebTenantAuditEntryMock {
  id: string;
  tenantId: string;
  userId: string | null;
  actor?: WebAuditActorMock | null;
  action: string;
  entityType: string;
  entityId: string | null;
  oldValue: Record<string, unknown> | null;
  newValue: Record<string, unknown> | null;
  ipAddress: string | null;
  userAgent: string | null;
  requestId: string | null;
  createdAt: string;
}

type TenantStatusKey = keyof TenantStatusSummary['byStatus'];

/** Estados de TenantStatus v1.0; espejo literal para no exigir el build de @iwana/shared. */
const TENANT_STATUS_KEYS = [
  'PROVISIONING',
  'ACTIVE',
  'SUSPENDED',
  'INACTIVE',
  'MARKED_FOR_DELETION',
  'PROVISIONING_FAILED',
] as const satisfies readonly TenantStatusKey[];

/** Orden de severidad de `attention` según el contrato TenantStatusSummary v1.0. */
const ATTENTION_SEVERITY = ['PROVISIONING_FAILED', 'MARKED_FOR_DELETION', 'SUSPENDED'] as const;

export type WebHealthLevel = 'ok' | 'degraded' | 'down';

export interface WebHealthMockOptions {
  /** `error` responde 503 sin cuerpo útil. */
  mode?: 'ok' | 'partial' | 'error';
  db?: WebHealthLevel;
  redis?: WebHealthLevel;
}

// `@iwana/shared` no se resuelve en runtime desde e2e/ y es CommonJS (mismo patrón que
// portal-dashboard-empresa.spec.ts): se carga la fuente con el transformador de Playwright.
const requireShared = createRequire(import.meta.url);

export const { AuditAction } = requireShared(
  '../../../packages/shared/src/enums/audit-action.enum',
) as typeof import('../../../packages/shared/src/enums/audit-action.enum');

/**
 * Acciones que filtra el API: `excludeSessionEvents=true` (sesión) y `excludeAccessEvents=true`
 * (lecturas auditadas). Mismas listas que usa el servidor.
 */
export const { AUDIT_SESSION_ACTIONS, AUDIT_ACCESS_ACTIONS } = requireShared(
  '../../../packages/shared/src/enums/audit-session-actions.enum',
) as typeof import('../../../packages/shared/src/enums/audit-session-actions.enum');

const AUDIT_HISTORY = requireShared(
  '../../../packages/shared/src/enums/audit-history',
) as typeof import('../../../packages/shared/src/enums/audit-history');

type AuditMockEntry = {
  action: string;
  oldValue: Record<string, unknown> | null;
  newValue: Record<string, unknown> | null;
  createdAt: string;
};

/** Mismo reparto que `audit-history.query.ts` del API, sobre los datos del doble. */
function auditMatches(entry: AuditMockEntry, group: string | null, part: string | null): boolean {
  const { action, oldValue, newValue } = entry;
  const changed = [...new Set([...Object.keys(oldValue ?? {}), ...Object.keys(newValue ?? {})])]
    .filter((key) => JSON.stringify(oldValue?.[key]) !== JSON.stringify(newValue?.[key]))
    .map(String);
  const severity = AUDIT_HISTORY.deriveAuditSeverity(action, changed);
  const isIn = (list: readonly string[]) => list.includes(action);
  const groups: Record<string, boolean> = {
    critical: severity === 'critical',
    access: isIn(AUDIT_HISTORY.AUDIT_AUTH_ACTIONS),
    security: isIn([
      ...AUDIT_HISTORY.AUDIT_SECURITY_ACTIONS,
      ...AUDIT_HISTORY.AUDIT_TENANT_ACTIONS,
    ]),
  };
  if (group && !groups[group]) return false;
  if (!part) return true;
  if (!group) return severity === (part === 'normal' ? 'info' : part);
  const passwords = action.startsWith('PASSWORD_');
  const twoStep = action.startsWith('MFA_');
  const sensitive = action === 'UPDATE' && severity === 'critical';
  const parts: Record<string, Record<string, boolean>> = {
    critical: {
      failedLogins: action === 'LOGIN_FAILED',
      deletions: action === 'DELETE',
      sensitiveChanges: sensitive,
      other: !sensitive && action !== 'LOGIN_FAILED' && action !== 'DELETE',
    },
    access: {
      successful: action === 'LOGIN',
      failed: action === 'LOGIN_FAILED',
      other: action !== 'LOGIN' && action !== 'LOGIN_FAILED',
    },
    security: {
      passwords,
      twoStep,
      companies: isIn(AUDIT_HISTORY.AUDIT_TENANT_ACTIONS),
    },
  };
  return parts[group]?.[part] ?? false;
}

/** Filtros comunes de listado, exportación y resumen (fechas inclusivas). */
function filterAuditMock<T extends AuditMockEntry>(entries: T[], params: URLSearchParams): T[] {
  const from = params.get('fromDate');
  const to = params.get('toDate');
  const action = params.get('action');
  return entries.filter(
    (entry) =>
      (!from || new Date(entry.createdAt) >= new Date(from)) &&
      (!to || new Date(entry.createdAt) <= new Date(to)) &&
      (!action || entry.action === action) &&
      auditMatches(entry, params.get('group'), params.get('part')),
  );
}

/** Página por cursor (id de la última fila entregada), como los listados del API. */
function pageAuditMock<T extends AuditMockEntry & { id: string }>(
  entries: T[],
  params: URLSearchParams,
): { data: T[]; nextCursor: string | null; total: number } {
  const cursor = params.get('cursor');
  const start = cursor ? entries.findIndex((entry) => entry.id === cursor) + 1 : 0;
  const limit = Number(params.get('limit'));
  const end = Number.isInteger(limit) && limit > 0 ? start + limit : entries.length;
  const data = entries.slice(start, end);
  return {
    data,
    nextCursor: end < entries.length ? (data[data.length - 1]?.id ?? null) : null,
    total: entries.length,
  };
}

/** Doble de `…/audit-logs/export`: una línea por cambio del mismo corte que el listado. */
function exportAuditMock(entries: (AuditMockEntry & { id: string })[], params: URLSearchParams) {
  return {
    status: 200,
    contentType: 'text/csv; charset=utf-8',
    body: ['id,action', ...filterAuditMock(entries, params).map((e) => `${e.id},${e.action}`)].join(
      '\n',
    ),
  };
}

/** `GET …/audit-logs/summary`: `{ from, to, previousFrom, total, groups, parts, previous }`. */
function summarizeAuditMock(entries: AuditMockEntry[], params: URLSearchParams) {
  const explicit = params.has('fromDate') || params.has('toDate');
  const to = params.get('toDate') ? new Date(params.get('toDate')!) : new Date();
  const hours = params.get('window') === '7d' ? 168 : 24;
  const from = !explicit
    ? new Date(to.getTime() - hours * 3_600_000)
    : params.get('fromDate')
      ? new Date(params.get('fromDate')!)
      : null;
  const previousFrom = from ? new Date(2 * from.getTime() - to.getTime()) : null;
  const action = params.get('action');
  const matching = entries.filter((entry) => !action || entry.action === action);
  const between = (start: Date | null, end: Date) =>
    matching.filter(
      (entry) => (!start || new Date(entry.createdAt) >= start) && new Date(entry.createdAt) <= end,
    );
  const current = between(from, to);
  const count = (list: AuditMockEntry[], group: string | null, part: string | null = null) =>
    list.filter((entry) => auditMatches(entry, group, part)).length;
  const groups = (list: AuditMockEntry[]) => ({
    critical: count(list, 'critical'),
    access: count(list, 'access'),
    security: count(list, 'security'),
  });
  const previous = from ? between(previousFrom, new Date(from.getTime() - 1)) : null;

  return {
    from: from?.toISOString() ?? null,
    to: to.toISOString(),
    previousFrom: previousFrom?.toISOString() ?? null,
    total: current.length,
    groups: groups(current),
    parts: Object.fromEntries(
      Object.entries(AUDIT_HISTORY.AUDIT_HISTORY_PARTS).map(([name, keys]) => [
        name,
        Object.fromEntries(
          keys.map((key) => [key, count(current, name === 'total' ? null : name, key)]),
        ),
      ]),
    ),
    previous: previous ? { total: previous.length, ...groups(previous) } : null,
  };
}

/** `YYYY-MM` de `date` desplazado `offset` meses (calendario local del runner). */
function monthKey(date: Date, offset: number): string {
  const value = new Date(date.getFullYear(), date.getMonth() + offset, 1);
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}`;
}

type SummaryMonth = TenantStatusSummary['monthly'][number];

/** `[altas, bajas]` o `[altas, bajas, activas al cierre]` (número o `null` = sin dato). */
export type MonthlyMockValue = readonly [number, number] | readonly [number, number, number | null];

/** Largos de serie admitidos por `GET /tenants/summary?months=` (contrato v1.2). */
const SUMMARY_PERIODS = ['6', '12', '24'] as const;

/**
 * Meses cuyo `activeAtClose` no se fijó a mano: `buildTenantSummaryMock` los recalcula
 * desde `byStatus.ACTIVE` para que el mes en curso cumpla el contrato v1.2.
 */
const DERIVED_ACTIVE = new WeakSet<SummaryMonth>();

/**
 * Activas al cierre hacia atrás desde las de hoy: cierre(i) = cierre(i+1) − altas(i+1) +
 * bajas(i+1), nunca negativo. El mes en curso vale `activeNow` (= `byStatus.ACTIVE`). Los
 * meses fijados a mano (número o `null`) se respetan.
 */
function deriveActiveAtClose(monthly: SummaryMonth[], activeNow: number): void {
  let running = activeNow;
  for (let index = monthly.length - 1; index >= 0; index -= 1) {
    const month = monthly[index]!;
    if (index === monthly.length - 1) month.activeAtClose = activeNow;
    else if (DERIVED_ACTIVE.has(month)) month.activeAtClose = running;
    running = Math.max(0, running - month.created + month.removed);
  }
}

/**
 * Serie de `months` meses (antiguo → actual) de `TenantStatusSummary` v1.2. `values[i]` es
 * `[altas, bajas]` o `[altas, bajas, activas al cierre]` del mes i; si faltan, el mes queda en
 * 0. Sin tercer valor, las activas al cierre se derivan de `activeNow`;
 * `buildTenantSummaryMock` las vuelve a anclar en `byStatus.ACTIVE`.
 */
export function buildMonthlyMock(
  values: ReadonlyArray<MonthlyMockValue> = [],
  options: { months?: number; activeNow?: number } = {},
): TenantStatusSummary['monthly'] {
  const now = new Date();
  const length = options.months ?? 12;
  const monthly = Array.from({ length }, (_, index): SummaryMonth => {
    const value = values[index];
    const [created, removed] = value ?? [0, 0];
    const explicit = value !== undefined && value.length === 3;
    const month: SummaryMonth = {
      month: monthKey(now, index - (length - 1)),
      created,
      removed,
      activeAtClose: explicit ? (value[2] ?? null) : 0,
    };
    if (!explicit) DERIVED_ACTIVE.add(month);
    return month;
  });
  deriveActiveAtClose(monthly, options.activeNow ?? 0);
  return monthly;
}

/**
 * Resumen con la serie al largo pedido (`?months=`), como hace el API: recorta los meses
 * más antiguos o antepone meses sin eventos con activas al cierre derivadas.
 */
function resizeSummary(summary: TenantStatusSummary, months: number): TenantStatusSummary {
  const current = summary.monthly;
  if (current.length === months) return summary;
  if (current.length > months) {
    const monthly = current.slice(current.length - months);
    return { ...summary, monthly, period: monthly[monthly.length - 1]! };
  }
  const now = new Date();
  const missing = months - current.length;
  const oldest = current[0]!;
  let running = Math.max(0, (oldest.activeAtClose ?? 0) - oldest.created + oldest.removed);
  const prefix: SummaryMonth[] = [];
  for (let index = missing - 1; index >= 0; index -= 1) {
    prefix.unshift({
      month: monthKey(now, index - (months - 1)),
      created: 0,
      removed: 0,
      activeAtClose: running,
    });
  }
  const monthly = [...prefix, ...current];
  return { ...summary, monthly, period: monthly[monthly.length - 1]! };
}

/** Resumen de usuarios internos `PlatformUsersSummary` v1.0. Solo conteos, sin PII. */
export function buildPlatformUsersSummaryMock(
  overrides: Partial<PlatformUsersSummary> = {},
): PlatformUsersSummary {
  return {
    total: 9,
    byRole: { SYSTEM_ADMIN: 3, IWANA_SUPPORT: 6 },
    withoutMfa: 2,
    withoutAccess30d: 1,
    generatedAt: new Date().toISOString(),
    ...overrides,
  };
}

/**
 * Resumen por estado derivado de una lista de empresas, con la forma de
 * `TenantStatusSummary` v1.1. `overrides` permite fijar cifras mayores que la lista.
 * Por defecto la serie cuenta las altas de `tenants` por mes de `createdAt`.
 */
export function buildTenantSummaryMock(
  tenants: WebTenantMock[],
  overrides: Partial<TenantStatusSummary> = {},
): TenantStatusSummary {
  const byStatus = Object.fromEntries(TENANT_STATUS_KEYS.map((key) => [key, 0])) as Record<
    TenantStatusKey,
    number
  >;
  for (const tenant of tenants) {
    const key = tenant.status as TenantStatusKey;
    if (key in byStatus) byStatus[key] += 1;
  }
  const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
  const attention = tenants
    .filter((tenant) => (ATTENTION_SEVERITY as readonly string[]).includes(tenant.status))
    .sort((a, b) => {
      const bySeverity =
        ATTENTION_SEVERITY.indexOf(a.status as (typeof ATTENTION_SEVERITY)[number]) -
        ATTENTION_SEVERITY.indexOf(b.status as (typeof ATTENTION_SEVERITY)[number]);
      return bySeverity !== 0 ? bySeverity : b.updatedAt.localeCompare(a.updatedAt);
    })
    .slice(0, 5)
    .map(({ id, name, status, updatedAt }) => ({
      id,
      name,
      status: status as TenantStatusSummary['attention'][number]['status'],
      updatedAt,
    }));
  const monthly = buildMonthlyMock();
  for (const tenant of tenants) {
    const created = new Date(tenant.createdAt);
    const key = monthKey(created, 0);
    const month = monthly.find((entry) => entry.month === key);
    if (month) month.created += 1;
  }
  const provisioning = tenants
    .filter((tenant) => tenant.status === 'PROVISIONING')
    .map((tenant) => tenant.createdAt)
    .sort();
  const effectiveByStatus = (overrides.byStatus ?? byStatus) as TenantStatusSummary['byStatus'];
  // Copia: la misma serie puede servir a resúmenes con distinto `byStatus.ACTIVE`.
  const effectiveMonthly = (overrides.monthly ?? monthly).map((month) => {
    const copy = { ...month };
    if (DERIVED_ACTIVE.has(month)) DERIVED_ACTIVE.add(copy);
    return copy;
  });
  // v1.2: el mes en curso vale `byStatus.ACTIVE`; los meses derivados se recalculan desde ahí.
  deriveActiveAtClose(effectiveMonthly, effectiveByStatus.ACTIVE);
  const period = effectiveMonthly[effectiveMonthly.length - 1]!;
  return {
    total: tenants.length,
    oldestProvisioningAt: provisioning[0] ?? null,
    byStatus: byStatus as TenantStatusSummary['byStatus'],
    updatedLast7Days: tenants.filter((tenant) => new Date(tenant.updatedAt).getTime() >= weekAgo)
      .length,
    attention,
    generatedAt: new Date().toISOString(),
    ...overrides,
    monthly: effectiveMonthly,
    period,
  };
}

/** Empresas de la portada compartidas por los specs de `/dashboard` (Q17). Sin PII. */
export const DASHBOARD_TENANTS: WebTenantMock[] = [
  {
    id: 'tenant-1',
    name: 'Demo ISP',
    slug: 'demo-isp',
    schemaName: 'tenant_demo_isp',
    status: 'PROVISIONING_FAILED',
    contactEmail: 'hash:contact-1',
    maxSubscribers: 500,
    settings: {},
    createdAt: '2026-03-12T09:00:00.000Z',
    updatedAt: '2026-03-13T10:00:00.000Z',
  },
  {
    id: 'tenant-2',
    name: 'Fibernet Colombia',
    slug: 'fibernet-col',
    schemaName: 'tenant_fibernet_col',
    status: 'ACTIVE',
    contactEmail: 'hash:contact-2',
    maxSubscribers: 1200,
    settings: {},
    createdAt: '2026-03-11T10:00:00.000Z',
    updatedAt: '2026-03-13T09:30:00.000Z',
  },
];

interface SetupWebApiMocksOptions {
  tenants?: WebTenantMock[];
  /** Resumen de `/tenants/summary`; por defecto, derivado de `tenants`. */
  tenantSummary?: TenantStatusSummary;
  health?: WebHealthMockOptions;
  platformAuditData?: WebPlatformAuditEntryMock[];
  tenantAuditDataBySlug?: Record<string, WebTenantAuditEntryMock[]>;
  /** Resumen de `/platform-users/summary` (P3). */
  platformUsersSummary?: PlatformUsersSummary;
  onUnhandledApiRoute?: 'continue' | '404';
  /** Fuentes de la portada que responden 500 (CA-PP-04). */
  failSources?: readonly DashboardSource[];
  /** Retraso por fuente en ms, para observar el estado de carga (CA-PP-04). */
  delaySourcesMs?: Partial<Record<DashboardSource, number>>;
  /** Historia de salud P2 (`/platform/health/history`, Fase 3). */
  healthHistory?: PlatformHealthHistory;
  /** Uso por empresa P4 (`/tenants/usage`, Fase 4). */
  tenantUsage?: TenantUsage;
  /** Rol de `/auth/me` (`PlatformRole`, mayúsculas como el API real); por defecto `SYSTEM_ADMIN`. */
  platformRole?: string;
  /**
   * Roles concedidos para ver el uso por empresa (ADR-114 v1.3 §9); por defecto ninguno, como el
   * API real. El doble aplica la misma regla: `SYSTEM_ADMIN` siempre, los demás si están aquí;
   * `PUT /tenants/usage/visibility` solo para `SYSTEM_ADMIN` y cambia este valor en la página.
   */
  tenantUsageGrantedRoles?: readonly string[];
  /** Recibe, en orden, cada cuerpo válido de `PUT /tenants/usage/visibility`. */
  visibilityPutBodies?: unknown[];
}

/**
 * Uso P4 por empresa (ADR-114). `minutesAgo: null` = sin medición (`measuredAt` y
 * `activeSubscribers` en `null`). Solo conteos, sin PII.
 */
export function buildTenantUsageMock(
  rows: ReadonlyArray<{
    tenantId: string;
    name: string;
    activeSubscribers: number | null;
    maxSubscribers: number | null;
    minutesAgo: number | null;
  }>,
): TenantUsage {
  const now = Date.now();
  const items: TenantUsageItem[] = rows.map((row) => ({
    tenantId: row.tenantId,
    name: row.name,
    activeSubscribers: row.minutesAgo === null ? null : row.activeSubscribers,
    maxSubscribers: row.maxSubscribers,
    measuredAt:
      row.minutesAgo === null ? null : new Date(now - row.minutesAgo * 60_000).toISOString(),
  }));
  return { items, generatedAt: new Date(now).toISOString() };
}

/** Fuentes de `/dashboard` (Fase 1 + `users` de la Fase 2, P3). */
export type DashboardSource =
  | 'summary'
  | 'tenants'
  | 'audit'
  | 'health'
  | 'users'
  | 'healthHistory'
  | 'tenantUsage';

/**
 * Historia P2 de 30 días (antiguo → actual). `availability` por día y componente;
 * `null` deja el día sin muestras (CA-PP3-01). Por defecto, todo al 100 %.
 */
export function buildHealthHistoryMock(
  overrides: {
    availabilityByDay?: Record<number, Partial<Record<PlatformHealthComponent, number | null>>>;
    queues?: PlatformQueueSnapshot[];
    queuesSampledAt?: string | null;
  } = {},
): PlatformHealthHistory {
  const today = new Date();
  const days: PlatformHealthDay[] = Array.from({ length: 30 }, (_, index) => {
    const date = new Date(today);
    date.setDate(today.getDate() - (29 - index));
    const byComponent = overrides.availabilityByDay?.[index] ?? {};
    const component = (key: PlatformHealthComponent) => {
      const availability = key in byComponent ? (byComponent[key] ?? null) : 1;
      return { samples: availability === null ? 0 : 288, availability };
    };
    return {
      date: date.toISOString().slice(0, 10),
      components: { api: component('api'), db: component('db'), redis: component('redis') },
    };
  });
  return {
    days,
    queues: overrides.queues ?? [],
    queuesSampledAt:
      overrides.queuesSampledAt === undefined ? today.toISOString() : overrides.queuesSampledAt,
    generatedAt: today.toISOString(),
  };
}

export function buildMockJwt(expirationSecondsFromNow = 3600): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
  const payload = Buffer.from(
    JSON.stringify({ exp: Math.floor(Date.now() / 1000) + expirationSecondsFromNow }),
  )
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
  return `${header}.${payload}.signature`;
}

export function buildIsoAt(dayOffset: number, hour: number): string {
  const value = new Date();
  value.setDate(value.getDate() + dayOffset);
  value.setHours(hour, 0, 0, 0);
  return value.toISOString();
}

function buildDefaultTenants(): WebTenantMock[] {
  return [
    {
      id: 'tenant-1',
      name: 'Demo ISP',
      slug: 'demo-isp',
      schemaName: 'tenant_demo_isp',
      status: 'ACTIVE',
      contactEmail: 'hash:contact-1',
      maxSubscribers: 500,
      settings: {},
      createdAt: buildIsoAt(-10, 9),
      updatedAt: buildIsoAt(-1, 10),
    },
    {
      id: 'tenant-2',
      name: 'Fibernet Colombia',
      slug: 'fibernet-col',
      schemaName: 'tenant_fibernet_col',
      status: 'ACTIVE',
      contactEmail: 'hash:contact-2',
      maxSubscribers: 1200,
      settings: {},
      createdAt: buildIsoAt(-12, 8),
      updatedAt: buildIsoAt(-2, 9),
    },
  ];
}

function buildDefaultPlatformAuditData(): WebPlatformAuditEntryMock[] {
  return [
    {
      id: 'platform-audit-1',
      userId: 'platform-user-1',
      actor: {
        id: 'platform-user-1',
        type: 'platform',
        displayName: 'Administrador plataforma',
      },
      action: 'TENANT_ACTIVATED',
      entityType: 'tenant',
      entityId: 'tenant-1',
      oldValue: null,
      newValue: { status: 'ACTIVE' },
      ipAddress: '127.0.0.1',
      userAgent: 'Playwright',
      requestId: 'req-platform-1',
      createdAt: buildIsoAt(-2, 10),
    },
  ];
}

function buildDefaultTenantAuditDataBySlug(): Record<string, WebTenantAuditEntryMock[]> {
  return {
    'demo-isp': [
      {
        id: 'tenant-audit-demo-1',
        tenantId: 'tenant-1',
        userId: 'tenant-user-1',
        actor: {
          id: 'tenant-user-1',
          type: 'tenant',
          displayName: 'Operador demo',
        },
        action: 'UPDATE',
        entityType: 'subscriber',
        entityId: 'subscriber-1',
        oldValue: { plan: 'BASICO' },
        newValue: { plan: 'PREMIUM' },
        ipAddress: '127.0.0.1',
        userAgent: 'Playwright',
        requestId: 'req-tenant-demo-1',
        createdAt: buildIsoAt(-1, 15),
      },
    ],
    'fibernet-col': [
      {
        id: 'tenant-audit-fibernet-1',
        tenantId: 'tenant-2',
        userId: 'tenant-user-2',
        actor: {
          id: 'tenant-user-2',
          type: 'tenant',
          displayName: 'Operador fibernet',
        },
        action: 'UPDATE',
        entityType: 'subscriber',
        entityId: 'subscriber-2',
        oldValue: { plan: 'FIBER_300' },
        newValue: { plan: 'FIBER_500' },
        ipAddress: '127.0.0.1',
        userAgent: 'Playwright',
        requestId: 'req-tenant-fibernet-1',
        createdAt: buildIsoAt(-6, 15),
      },
    ],
  };
}

function buildDefaultPlatformBranding() {
  return {
    productName: 'iWana neXt',
    surfaceName: 'Portal administrativo',
    metadataTitle: 'iWana neXt — Portal Administrativo',
    metadataDescription: 'Portal administrativo para operadores ISP iWana neXt',
    logoUrl: '/brand/iwiso6.png' as string | null,
    logoAssetId: null as string | null,
    faviconUrl: '/brand/favicon-gecko.svg' as string | null,
    faviconAssetId: null as string | null,
    loginBackgroundLightUrl: null as string | null,
    loginBackgroundLightAssetId: null as string | null,
    loginBackgroundDarkUrl: null as string | null,
    loginBackgroundDarkAssetId: null as string | null,
    updatedAt: buildIsoAt(-3, 9),
  };
}

/** Perfil de `/platform-users/me`; correo ficticio, sin PII. */
function buildDefaultPlatformProfile(role: string) {
  return {
    id: '8f145de2-1111-4abc-9e08-3b768a194001',
    email: 'admin@iwana.local',
    role,
    status: 'ACTIVE',
    mfaEnabled: true,
    firstName: 'Admin',
    lastName: 'Plataforma',
    phone: null as string | null,
    timezone: 'America/Bogota',
    language: 'es-CO',
    lastLoginAt: buildIsoAt(-1, 8),
    createdAt: buildIsoAt(-30, 9),
    updatedAt: buildIsoAt(-1, 8),
  };
}

export function setupWebApiMocks(options: SetupWebApiMocksOptions = {}) {
  const tenants = options.tenants ?? buildDefaultTenants();
  const platformAuditData = options.platformAuditData ?? buildDefaultPlatformAuditData();
  const tenantAuditDataBySlug =
    options.tenantAuditDataBySlug ?? buildDefaultTenantAuditDataBySlug();
  const onUnhandledApiRoute = options.onUnhandledApiRoute ?? 'continue';
  const tenantSummary = options.tenantSummary ?? buildTenantSummaryMock(tenants);
  const health = options.health ?? {};
  const platformUsersSummary = options.platformUsersSummary ?? buildPlatformUsersSummaryMock();
  const failSources = new Set(options.failSources ?? []);
  const delaySourcesMs = options.delaySourcesMs ?? {};
  const healthHistory = options.healthHistory ?? buildHealthHistoryMock();
  const tenantUsage = options.tenantUsage ?? buildTenantUsageMock([]);
  const platformRole = options.platformRole ?? 'SYSTEM_ADMIN';

  return async ({ page }: { page: import('@playwright/test').Page }) => {
    let grantedUsageRoles: string[] = [...(options.tenantUsageGrantedRoles ?? [])];
    const visibilityPutBodies = options.visibilityPutBodies ?? [];
    const canViewUsage = () =>
      platformRole === 'SYSTEM_ADMIN' || grantedUsageRoles.includes(platformRole);
    let isLoggedIn = false;
    // Identidad de la consola y perfil propio (T7, plan 2026-11-25): mismo contrato que el API real.
    const defaultBranding = buildDefaultPlatformBranding();
    let branding = { ...defaultBranding };
    let profile = buildDefaultPlatformProfile(platformRole);

    // Mock central para flujos web de plataforma sin backend real.
    await page.route('**/api/v1/**', async (route) => {
      const request = route.request();
      const url = request.url();
      const method = request.method();

      if (url.endsWith('/auth/platform/login') && method === 'POST') {
        isLoggedIn = true;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: {
              accessToken: buildMockJwt(),
            },
          }),
        });
        return;
      }

      if (url.endsWith('/auth/me') && method === 'GET') {
        if (!isLoggedIn) {
          await route.fulfill({
            status: 401,
            contentType: 'application/json',
            body: JSON.stringify({ code: 'UNAUTHORIZED', message: 'No autenticado' }),
          });
          return;
        }

        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: {
              sub: '8f145de2-1111-4abc-9e08-3b768a194001',
              email: 'sha256:admin-hash',
              role: platformRole,
              tenantId: null,
              schemaName: null,
              jti: 'jti-123',
              type: 'platform',
            },
          }),
        });
        return;
      }

      if (url.endsWith('/auth/logout') && method === 'POST') {
        isLoggedIn = false;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: { message: 'Sesion cerrada correctamente.' } }),
        });
        return;
      }

      if (url.endsWith('/auth/refresh') && method === 'POST') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: { accessToken: buildMockJwt() } }),
        });
        return;
      }

      const pathname = new URL(url).pathname;
      const brandingWrite =
        (pathname.endsWith('/platform/branding') && method === 'PATCH') ||
        (pathname.endsWith('/platform/branding/reset') && method === 'POST');
      if (brandingWrite && platformRole !== 'SYSTEM_ADMIN') {
        // Igual que `platform-branding.controller.ts`: escribir es solo de SYSTEM_ADMIN.
        await route.fulfill({ status: 403, json: { code: 'FORBIDDEN', message: 'Prohibido' } });
        return;
      }

      if (pathname.endsWith('/platform/branding') && (method === 'GET' || method === 'PATCH')) {
        if (method === 'PATCH') {
          const body = request.postDataJSON() as Partial<typeof branding>;
          branding = { ...branding, ...body, updatedAt: new Date().toISOString() };
        }
        await route.fulfill({ status: 200, json: { data: branding } });
        return;
      }

      if (pathname.endsWith('/platform/branding/reset') && method === 'POST') {
        branding = { ...defaultBranding, updatedAt: new Date().toISOString() };
        await route.fulfill({ status: 200, json: { data: branding } });
        return;
      }

      if (pathname.endsWith('/platform-users/me') && (method === 'GET' || method === 'PATCH')) {
        if (method === 'PATCH') {
          const body = request.postDataJSON() as Partial<typeof profile>;
          profile = { ...profile, ...body, updatedAt: new Date().toISOString() };
        }
        await route.fulfill({ status: 200, json: { data: profile } });
        return;
      }

      const source: DashboardSource | null =
        method !== 'GET'
          ? null
          : new URL(url).pathname.endsWith('/tenants/usage')
            ? 'tenantUsage'
            : new URL(url).pathname.endsWith('/tenants/summary')
              ? 'summary'
              : new URL(url).pathname.endsWith('/platform-users/summary')
                ? 'users'
                : new URL(url).pathname.endsWith('/platform/health/history')
                  ? 'healthHistory'
                  : url.includes('/platform-audit-logs')
                    ? 'audit'
                    : url.includes('/health')
                      ? 'health'
                      : /\/api\/v1\/tenants(\?|$)/.test(url)
                        ? 'tenants'
                        : null;
      if (source && delaySourcesMs[source]) {
        await new Promise((resolve) => setTimeout(resolve, delaySourcesMs[source]));
      }
      if (source && failSources.has(source)) {
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ code: 'INTERNAL_ERROR', message: 'Fallo simulado' }),
        });
        return;
      }

      if (new URL(url).pathname.endsWith('/platform-users/summary') && method === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: platformUsersSummary }),
        });
        return;
      }

      if (new URL(url).pathname.endsWith('/tenants/usage/visibility')) {
        if (method === 'PUT') {
          if (platformRole !== 'SYSTEM_ADMIN') {
            await route.fulfill({
              status: 403,
              contentType: 'application/json',
              body: JSON.stringify({ code: 'FORBIDDEN', message: 'Prohibido' }),
            });
            return;
          }
          // Mismo contrato que `UpdateTenantUsageVisibilitySchema`: solo `grantedRoles`, sin
          // repetidos y solo roles autorizables; si no, 400 como el API real.
          const body = route.request().postDataJSON() as unknown;
          const roles =
            body && typeof body === 'object' && !Array.isArray(body)
              ? (body as Record<string, unknown>)['grantedRoles']
              : undefined;
          const valid =
            Object.keys(body ?? {}).join() === 'grantedRoles' &&
            Array.isArray(roles) &&
            roles.every((role) => role === 'IWANA_SUPPORT') &&
            new Set(roles).size === roles.length;
          if (!valid) {
            await route.fulfill({
              status: 400,
              contentType: 'application/json',
              body: JSON.stringify({ code: 'VALIDATION_ERROR', message: 'Cuerpo inválido' }),
            });
            return;
          }
          visibilityPutBodies.push(body);
          grantedUsageRoles = [...(roles as string[])];
        }
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: { grantedRoles: grantedUsageRoles, canView: canViewUsage() },
          }),
        });
        return;
      }

      if (new URL(url).pathname.endsWith('/tenants/usage') && method === 'GET' && !canViewUsage()) {
        await route.fulfill({
          status: 403,
          contentType: 'application/json',
          body: JSON.stringify({ code: 'FORBIDDEN', message: 'Prohibido' }),
        });
        return;
      }

      if (new URL(url).pathname.endsWith('/tenants/usage') && method === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: tenantUsage }),
        });
        return;
      }

      if (new URL(url).pathname.endsWith('/tenants/summary') && method === 'GET') {
        // Contrato v1.2: `months` = 6, 12 o 24 (12 si falta); otro valor → 400.
        const monthsParam = new URL(url).searchParams.get('months');
        if (monthsParam !== null && !(SUMMARY_PERIODS as readonly string[]).includes(monthsParam)) {
          await route.fulfill({
            status: 400,
            contentType: 'application/json',
            body: JSON.stringify({ code: 'VALIDATION_ERROR', message: 'months inválido' }),
          });
          return;
        }
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: resizeSummary(tenantSummary, Number(monthsParam ?? '12')),
          }),
        });
        return;
      }

      if (new URL(url).pathname.endsWith('/tenants/status-counts') && method === 'GET') {
        const search = new URL(url).searchParams.get('search')?.trim().toLowerCase() ?? '';
        const found = tenants.filter((tenant) =>
          [tenant.name, tenant.slug, tenant.contactEmail].join(' ').toLowerCase().includes(search),
        );
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            total: found.length,
            byStatus: Object.fromEntries(
              TENANT_STATUS_KEYS.map((key) => [
                key,
                found.filter((tenant) => tenant.status === key).length,
              ]),
            ),
          }),
        });
        return;
      }

      if (url.includes('/tenants') && method === 'GET') {
        const searchParams = new URL(url).searchParams;
        const status = searchParams.get('status');
        const search = searchParams.get('search')?.trim().toLowerCase();
        // Orden del API real (TenantService.findAll, DEF-1): createdAt DESC y, a igual
        // instante, id DESC; el corte por `limit` se aplica después de ordenar.
        let filtered = [...tenants].sort(
          (a, b) =>
            Date.parse(b.createdAt) - Date.parse(a.createdAt) ||
            (a.id < b.id ? 1 : a.id > b.id ? -1 : 0),
        );
        if (status) {
          const statuses = status.split(',');
          filtered = filtered.filter((tenant) => statuses.includes(tenant.status));
        }
        if (search) {
          filtered = filtered.filter((tenant) => {
            const haystack = [tenant.name, tenant.slug, tenant.contactEmail]
              .join(' ')
              .toLowerCase();
            return haystack.includes(search);
          });
        }

        const tenantOffset = Number(searchParams.get('offset')) || 0;
        const tenantLimit = Number(searchParams.get('limit'));
        if (Number.isInteger(tenantLimit) && tenantLimit > 0) {
          filtered = filtered.slice(tenantOffset, tenantOffset + tenantLimit);
        }

        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: filtered }),
        });
        return;
      }

      if (url.includes('/platform-audit-logs') && method === 'GET') {
        const searchParams = new URL(url).searchParams;
        if (new URL(url).pathname.endsWith('/summary')) {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(summarizeAuditMock(platformAuditData, searchParams)),
          });
          return;
        }

        if (new URL(url).pathname.endsWith('/export')) {
          await route.fulfill(exportAuditMock(platformAuditData, searchParams));
          return;
        }

        let filtered = filterAuditMock(platformAuditData, searchParams);
        if (searchParams.get('excludeSessionEvents') === 'true') {
          filtered = filtered.filter(
            (entry) => !(AUDIT_SESSION_ACTIONS as readonly string[]).includes(entry.action),
          );
        }
        if (searchParams.get('excludeAccessEvents') === 'true') {
          filtered = filtered.filter(
            (entry) => !(AUDIT_ACCESS_ACTIONS as readonly string[]).includes(entry.action),
          );
        }
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(pageAuditMock(filtered, searchParams)),
        });
        return;
      }

      if (source === 'healthHistory') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: healthHistory }),
        });
        return;
      }

      if (url.includes('/health') && method === 'GET') {
        if (health.mode === 'error') {
          await route.fulfill({
            status: 503,
            contentType: 'application/json',
            body: JSON.stringify({ code: 'SERVICE_UNAVAILABLE', message: 'Sin lectura' }),
          });
          return;
        }
        const toPublicLevel = (level: WebHealthLevel) => (level === 'ok' ? 'ok' : 'error');
        const db = toPublicLevel(health.db ?? (health.mode === 'partial' ? 'degraded' : 'ok'));
        const redis = toPublicLevel(health.redis ?? 'ok');
        const healthy = db === 'ok' && redis === 'ok';
        // PublicHealth v1.0: 503 con el mismo cuerpo si db o redis fallan; sin relay.
        await route.fulfill({
          status: healthy ? 200 : 503,
          contentType: 'application/json',
          body: JSON.stringify({
            status: healthy ? 'ok' : 'degraded',
            db,
            redis,
            timestamp: new Date().toISOString(),
          }),
        });
        return;
      }

      if (url.includes('/audit-logs') && method === 'GET') {
        const tenantSlug = (await request.headerValue('x-tenant-slug')) ?? '';
        const fallbackData = tenantAuditDataBySlug['demo-isp'] ?? [];
        const data = tenantAuditDataBySlug[tenantSlug] ?? fallbackData;

        const searchParams = new URL(url).searchParams;
        if (new URL(url).pathname.endsWith('/summary')) {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(summarizeAuditMock(data, searchParams)),
          });
          return;
        }
        if (new URL(url).pathname.endsWith('/export')) {
          await route.fulfill(exportAuditMock(data, searchParams));
          return;
        }

        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(pageAuditMock(filterAuditMock(data, searchParams), searchParams)),
        });
        return;
      }

      if (onUnhandledApiRoute === '404') {
        await route.fulfill({
          status: 404,
          contentType: 'application/json',
          body: JSON.stringify({ code: 'NOT_FOUND', message: 'Mock no implementado' }),
        });
        return;
      }

      await route.continue();
    });
  };
}

export async function submitPlatformLogin(
  page: Page,
  credentials: { email: string; password: string } = {
    email: 'admin@iwana.local',
    password: 'Password123!',
  },
): Promise<void> {
  await page.locator('input[type="email"]').first().fill(credentials.email);
  await page.getByPlaceholder('••••••••').fill(credentials.password);
  await page.getByRole('button', { name: 'Ingresar' }).click();
}

export async function loginAsPlatformAdmin(
  page: Page,
  credentials?: { email: string; password: string },
): Promise<void> {
  await page.goto('/auth/login');
  await expect(page.getByRole('heading', { name: 'Bienvenido' })).toBeVisible();
  await submitPlatformLogin(page, credentials);
  const secret = process.env['E2E_PLATFORM_TOTP_SECRET'];
  if (credentials && secret) {
    await page.waitForURL(/\/(dashboard|auth\/mfa\/verify)/);
    if (page.url().includes('/auth/mfa/verify')) {
      const field = page.getByLabel('Código de verificación', { exact: true });
      // Otro proceso pudo usar ese código: se intenta una vez más con el siguiente. Al sexto
      // dígito el formulario se envía solo.
      for (let attempt = 0; attempt < 2; attempt += 1) {
        await field.fill(await nextTotpCode(secret));
        const outcome = await Promise.race([
          page.waitForURL(/\/dashboard/).then(() => 'dentro'),
          page
            .getByText('Código incorrecto o ya usado')
            .waitFor()
            .then(() => 'rechazado'),
        ]).catch(() => 'sin respuesta');
        if (outcome !== 'rechazado') break;
      }
    }
  }
  await expect(page).toHaveURL(/\/dashboard/);
}

/** Login de plataforma hasta la portada «Centro de control» (compartido, Q17). */
export async function loginToDashboard(page: Page): Promise<void> {
  await loginAsPlatformAdmin(page);
  await expect(page.getByRole('heading', { name: 'Centro de control' })).toBeVisible();
}
