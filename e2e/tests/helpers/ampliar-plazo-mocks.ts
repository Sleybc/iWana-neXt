import type { Page } from '@playwright/test';
import { seedSession, setupMocks } from './consola-ot-fixtures';
import { mockEffectivePermissions } from './effective-permissions';

// MOD11 · Ampliar el plazo del historial (spec 2027-01-01). API simulada con estado, sobre las
// fixtures de la consola. Fechas y meses los calcula «el servidor»: el portal solo los muestra.

export const ORDER_ID = 'eo-hist';
export const ORDER_NUMBER = 'OTE-20261222-007';
export const BANDEJA = '/dashboard/operations/execution-orders';
export const CONSOLA = `${BANDEJA}?queue=ALL&executionOrderId=${ORDER_ID}`;

export const SUPERVISION = [
  'operations.execution_orders.read',
  'operations.execution_orders.supervise',
  'operations.tasks.read',
  'settings.read',
  'wfm.planning.read',
];
export const SOLO_LECTURA = SUPERVISION.filter(
  (permission) => permission !== 'operations.execution_orders.supervise',
);

/** Mediodía de Bogotá: el día civil no depende de la zona de la máquina. */
const noon = (day: string) => `${day}T17:00:00.000Z`;

export interface Retention {
  expiresAt: string;
  maxExpiresAt: string;
  available: boolean;
  options: Array<{ months: 6 | 12; expiresAt: string }>;
}

/** Orden cerrada el 22 de diciembre de 2026, sin ampliaciones. */
export const retention = (): Retention => ({
  expiresAt: noon('2028-12-22'),
  maxExpiresAt: noon('2030-12-22'),
  available: true,
  options: [
    { months: 6, expiresAt: noon('2029-06-22') },
    { months: 12, expiresAt: noon('2029-12-22') },
  ],
});

export const vencido = (): Retention => ({
  expiresAt: noon('2026-12-22'),
  maxExpiresAt: noon('2028-12-22'),
  available: false,
  options: [],
});

export interface SentExtension {
  path: string;
  method: string;
  ifMatch: string | undefined;
  key: string | undefined;
  body: unknown;
}

export interface ApiState {
  permissions: readonly string[];
  status: 'ASSIGNED' | 'COMPLETED' | 'CANCELLED';
  annulled: boolean;
  version: number;
  /** `null`: orden abierta, el detalle no trae `historyRetention`. */
  retention: Retention | null;
  /** Lo que deja el comando cuando sale bien. */
  afterExtension: Retention;
  failures: Array<{ code: string; retention: Retention }>;
  commandDelayMs: number;
  /** La visita puede volver a programación: segunda acción de una orden cerrada. */
  canReturn: boolean;
  /** Órdenes que devuelve el filtro «Historial por vencer». */
  expiring: Array<ReturnType<typeof row>>;
  sent: SentExtension[];
  listQueries: URLSearchParams[];
}

export function apiState(partial: Partial<ApiState> = {}): ApiState {
  const base = retention();
  return {
    permissions: SUPERVISION,
    status: 'COMPLETED',
    annulled: false,
    version: 3,
    retention: base,
    // +12: caben otros 12 bajo el tope de 24.
    afterExtension: {
      ...base,
      expiresAt: noon('2029-12-22'),
      options: [
        { months: 6, expiresAt: noon('2030-06-22') },
        { months: 12, expiresAt: noon('2030-12-22') },
      ],
    },
    failures: [],
    commandDelayMs: 0,
    canReturn: false,
    expiring: [
      row('eo-v1', 'OTE-20250110-001', 'CANCELLED', { annulled: true }),
      row('eo-v2', 'OTE-20250115-002', 'COMPLETED', { result: 'EXECUTED' }),
    ],
    sent: [],
    listQueries: [],
    ...partial,
  };
}

export function row(
  id: string,
  number: string,
  status: string,
  extra: { annulled?: boolean; result?: string } = {},
) {
  return {
    id,
    number,
    status,
    result: extra.result ?? null,
    annulled: extra.annulled ?? false,
    workType: 'INSTALLATION',
    schedule: {
      eventId: `event-${id}`,
      window: { startAt: '2026-12-22T14:00:00.000Z', endAt: '2026-12-22T16:00:00.000Z' },
    },
    customerDisplayLabel: 'Cliente de prueba',
    municipality: 'Bogotá',
    ticketId: null,
    taskId: null,
    visitRequestId: null,
    createdAt: '2026-12-20T12:00:00.000Z',
    updatedAt: '2026-12-22T17:00:00.000Z',
  };
}

function detailOf(state: ApiState) {
  const supervises = state.permissions.includes('operations.execution_orders.supervise');
  const terminal = state.status !== 'ASSIGNED';
  // Como `computeAllowedActions`: terminal y con supervisión; ampliar, si alguna ampliación cabe.
  const actions = !terminal
    ? ['REASSIGN', 'ANNUL']
    : supervises
      ? [
          ...(state.canReturn ? ['CREATE_FOLLOW_UP'] : []),
          ...(state.retention?.options.length ? ['EXTEND_RETENTION'] : []),
        ]
      : [];
  return {
    ...row(ORDER_ID, ORDER_NUMBER, state.status, { annulled: state.annulled }),
    // Soporte: sin aprovisionamiento ni contrato, que aquí no se simulan.
    workType: 'SUPPORT',
    lastBlock: null,
    version: state.version,
    assignee: { type: 'TECHNICIAN', id: 'person-ada', displayLabel: 'Ada Ficticia' },
    template: {
      id: 'tpl',
      key: 'SOPORTE',
      version: 1,
      label: 'Soporte',
      requirements: [
        {
          key: 'work-photo',
          label: 'Evidencia fotográfica',
          required: true,
          kind: 'EVIDENCE',
          evidenceType: 'PHOTO',
        },
      ],
    },
    site: { id: 'site-1', label: 'Sitio de prueba' },
    completion: {
      progress: 100,
      completed: 1,
      total: 1,
      requirements: [
        {
          requirementId: 'work-photo',
          label: 'Evidencia fotográfica',
          kind: 'EVIDENCE',
          satisfied: true,
        },
      ],
    },
    syncState: 'IN_SYNC',
    inventoryReconciliation: 'NOT_REQUIRED',
    allowedActions: actions,
    ...(state.retention ? { historyRetention: state.retention } : {}),
  };
}

const meta = (total: number) => ({
  nextCursor: null,
  total,
  totalIsEstimate: false,
  page: 1,
  limit: 20,
  totalPages: 1,
  hasMore: false,
  mode: 'page',
  capabilities: { randomAccess: true, sortableFields: [] },
  sort: null,
});

export async function openApi(page: Page, state: ApiState): Promise<void> {
  await setupMocks(page);
  await seedSession(page);
  await mockEffectivePermissions(page, {
    userId: 'user-tech-uuid-consola-ola1',
    role: 'TECHNICIAN',
    effectivePermissions: state.permissions,
  });
  const json = (body: unknown, status = 200) => ({
    status,
    contentType: 'application/json',
    body: JSON.stringify(body),
  });

  await page.route(/\/api\/v1\/organization\/sites(\?.*)?$/, (route) =>
    route.fulfill(json({ data: [{ id: 'site-1', name: 'Sede de prueba' }], meta: meta(1) })),
  );
  await page.route(/\/api\/v1\/tasks\/execution-orders(\?.*)?$/, async (route) => {
    const query = new URL(route.request().url()).searchParams;
    state.listQueries.push(query);
    // Con `status` la lista sale vacía: es el vacío de «Limpiar filtros».
    const data = query.get('historyRetention')
      ? state.expiring
      : query.get('status')
        ? []
        : [row('eo-activa', 'OTE-20270101-009', 'ASSIGNED')];
    const count = data.length;
    await route.fulfill(
      json({
        data,
        meta: meta(count),
        queueCounts: {
          ALL: count,
          // Las que vencen están terminadas: ninguna es activa.
          ACTIVE: query.get('historyRetention') ? 0 : count,
          TO_SCHEDULE: 0,
          UNASSIGNED: 0,
          TODAY: 0,
          MINE: 0,
          OVERDUE: 0,
        },
      }),
    );
  });
  await page.route(/\/api\/v1\/tasks\/execution-orders\/eo-hist(\?.*)?$/, (route) =>
    route.fulfill(json(detailOf(state))),
  );
  await page.route(
    /\/api\/v1\/tasks\/execution-orders\/eo-hist\/extend-retention$/,
    async (route) => {
      const request = route.request();
      state.sent.push({
        path: new URL(request.url()).pathname,
        method: request.method(),
        ifMatch: request.headers()['if-match'],
        key: request.headers()['idempotency-key'],
        body: request.postDataJSON() as unknown,
      });
      if (state.commandDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, state.commandDelayMs));
      }
      const failure = state.failures.shift();
      if (failure) {
        state.retention = failure.retention;
        await route.fulfill(json({ code: failure.code, message: 'Error simulado' }, 409));
        return;
      }
      state.retention = state.afterExtension;
      state.version += 1;
      await route.fulfill(json({ id: ORDER_ID, status: state.status, version: state.version }));
    },
  );
}
