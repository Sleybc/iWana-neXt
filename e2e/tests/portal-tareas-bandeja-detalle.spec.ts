/**
 * Bandeja y detalle de tareas del portal: criterios CA-1 a CA-14 de la spec
 * `2027-01-01-mod11-bandeja-tareas-ux` §9 (pasos 1 y 2), C6-8 y C10-7 del plan del servidor.
 * HTTP simulado con la forma de los contratos de `@iwana/shared`; datos ficticios; sin PII.
 */
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page, type Route } from '@playwright/test';
import type {
  OperationalTaskRecord,
  TransitionOperationalTaskDto,
} from '../../packages/shared/src/contracts/operations/operational-tasks';
import type {
  TaskAssignmentHistoryEntry,
  TaskLinks,
  TaskTimelineEntry,
} from '../../packages/shared/src/contracts/operations/tasks-detail';
import type {
  ListTasksQuery,
  ListTasksResponse,
  SearchTasksRequest,
  TaskQueueCounts,
} from '../../packages/shared/src/contracts/operations/tasks-list';
import {
  COMPANY_TIME_ZONE,
  companyDay,
  companyInstantAt,
  mockCompanyZone,
} from './helpers/company-time';
import { mockEffectivePermissions } from './helpers/effective-permissions';
import { seedPortalSession } from './helpers/portal-session';

/**
 * El JSON que viaja: los enums del contrato llegan como texto. Si el contrato cambia un campo o un
 * valor, la comprobación de tipos de este archivo falla.
 */
type Wire<T> = T extends string
  ? `${T}`
  : T extends readonly (infer U)[]
    ? Wire<U>[]
    : T extends object
      ? { [K in keyof T]: Wire<T[K]> }
      : T;

type Task = Wire<OperationalTaskRecord>;
type Links = Wire<TaskLinks>;
type Queue = keyof TaskQueueCounts;

/** Parámetros que admiten `GET /tasks` y el cuerpo de `POST /tasks/search` (`.strict()`). */
const LIST_QUERY_KEYS: Record<keyof ListTasksQuery, true> = {
  status: true,
  type: true,
  responsibleRefId: true,
  ticketId: true,
  page: true,
  limit: true,
  sortBy: true,
  sortDir: true,
  queue: true,
  priority: true,
  due: true,
};
const SEARCH_BODY_KEYS: Record<keyof SearchTasksRequest, true> = {
  ...LIST_QUERY_KEYS,
  search: true,
};

const uid = (n: number) => `aaaaaaaa-0000-4000-8000-${String(n).padStart(12, '0')}`;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const ME = uid(1);
const CASE_ID = uid(55);
const TOKEN = `e30.${Buffer.from(
  JSON.stringify({ sub: ME, role: 'ADMIN', type: 'tenant', exp: 4102444800 }),
).toString('base64')}.firma`;

const ADMIN = [
  'operations.tasks.read',
  'operations.tasks.create',
  'operations.tasks.manage',
  'operations.tasks.transition',
  'users.read',
  'wfm.schedule.read',
  'wfm.schedule.manage',
  'wfm.dispatch.read',
  'wfm.visit_requests.read',
  'operations.execution_orders.read',
  'assurance.tickets.read',
];
const EXECUTOR = [
  'operations.tasks.read_assigned',
  'operations.tasks.transition_assigned',
  'operations.execution_orders.read_assigned',
];

/** Identificadores y valores internos que ninguna pantalla debe mostrar (CA-8). */
const INTERNAL_VALUES =
  /[0-9a-f]{8}-[0-9a-f]{4}-|\b[A-Z]+_[A-Z_]+\b|\b(OPEN|RESOLVED|BLOCKED|NORMAL|URGENT|SUBSCRIBER|COLLECTION)\b|-area\b/;

function task(n: number, patch: Partial<Task> = {}): Task {
  return {
    id: uid(100 + n),
    tenantId: uid(2),
    taskNumber: `TSK-EJEMPLO-${String(n).padStart(4, '0')}`,
    type: 'FIELD_VISIT',
    status: 'OPEN',
    priority: 'NORMAL',
    title: `Revisar caja ${n}`,
    description: null,
    originContext: 'MANUAL',
    originRefId: null,
    ticketId: null,
    responsibleType: 'USER',
    responsibleRefId: uid(9),
    responsibleLabel: 'Técnico de ejemplo A',
    recipientType: 'SUBSCRIBER',
    recipientRefId: uid(8),
    recipientLabel: 'Cliente de ejemplo 1',
    queueName: null,
    executionMode: 'FIELD_SERVICE',
    dueAt: new Date(Date.now() + 60 * 86_400_000).toISOString(),
    scheduledRequired: false,
    scheduleEventId: null,
    workOrderId: null,
    createdByUserId: null,
    resolvedAt: null,
    closedAt: null,
    createdAt: '2026-12-28T14:00:00.000Z',
    updatedAt: '2026-12-28T14:00:00.000Z',
    ...patch,
  };
}

const companyDayOf = (instant: string) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: COMPANY_TIME_ZONE }).format(new Date(instant));

const isActive = (row: Task) => row.status !== 'RESOLVED' && row.status !== 'CANCELLED';

/** Predicado de cada cola, como lo calcula el servidor (plan C1 y C3). */
const IN_QUEUE: Record<Queue, (row: Task) => boolean> = {
  ACTIVE: isActive,
  MINE: (row) => isActive(row) && row.responsibleRefId === ME,
  OVERDUE: (row) => isActive(row) && !!row.dueAt && companyDayOf(row.dueAt) < companyDay(0),
  DUE_TODAY: (row) => isActive(row) && !!row.dueAt && companyDayOf(row.dueAt) === companyDay(0),
  BLOCKED: (row) => row.status === 'BLOCKED',
  ALL: () => true,
};

function matchesDue(row: Task, due: string): boolean {
  if (due === 'NONE') return !row.dueAt;
  if (!row.dueAt || !isActive(row)) return false;
  const day = companyDayOf(row.dueAt);
  if (due === 'OVERDUE') return day < companyDay(0);
  if (due === 'TODAY') return day === companyDay(0);
  return day >= companyDay(0) && day <= companyDay(7);
}

const fold = (value: string) =>
  value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/gu, '')
    .toLowerCase();

function listTasks(rows: Task[], params: URLSearchParams): Wire<ListTasksResponse> {
  const limit = Number(params.get('limit') ?? 20);
  const page = Number(params.get('page') ?? 1);
  const queue = params.get('queue') as Queue | null;
  const search = params.get('search');
  const due = params.get('due');
  const filtered = rows.filter(
    (row) =>
      (['status', 'type', 'responsibleRefId', 'ticketId', 'priority'] as const).every(
        (key) => !params.get(key) || row[key] === params.get(key),
      ) &&
      (!due || matchesDue(row, due)) &&
      (!search ||
        [row.taskNumber, row.title, row.recipientLabel ?? ''].some((text) =>
          fold(text).includes(fold(search)),
        )),
  );
  const sortByDue = params.get('sortBy') === 'dueAt';
  const data = (queue ? filtered.filter(IN_QUEUE[queue]) : filtered).sort((a, b) =>
    sortByDue
      ? (a.dueAt ?? '9').localeCompare(b.dueAt ?? '9') || a.id.localeCompare(b.id)
      : b.createdAt.localeCompare(a.createdAt),
  );
  const count = (name: Queue) => filtered.filter(IN_QUEUE[name]).length;
  const totalPages = Math.max(1, Math.ceil(data.length / limit));
  return {
    data: data.slice((page - 1) * limit, page * limit),
    total: data.length,
    page,
    limit,
    meta: {
      total: data.length,
      page,
      limit,
      totalPages,
      hasMore: page < totalPages,
      mode: 'page',
      capabilities: { randomAccess: true, sortableFields: queue ? ['dueAt'] : [] },
      sort: sortByDue ? { by: 'dueAt', dir: 'asc' } : null,
      nextCursor: null,
      totalIsEstimate: false,
    },
    ...(queue
      ? {
          queueCounts: {
            ACTIVE: count('ACTIVE'),
            MINE: count('MINE'),
            OVERDUE: count('OVERDUE'),
            DUE_TODAY: count('DUE_TODAY'),
            BLOCKED: count('BLOCKED'),
            ALL: count('ALL'),
          },
        }
      : {}),
  };
}

interface Options {
  rows?: Task[];
  permissions?: readonly string[];
  openWork?: boolean;
}

interface Backend {
  /** Criterios de cada listado: la query de `GET /tasks` o el cuerpo de la búsqueda. */
  listQueries: URLSearchParams[];
  searchBodies: Wire<SearchTasksRequest>[];
  transitions: Wire<TransitionOperationalTaskDto>[];
  timeline: Wire<TaskTimelineEntry>[];
  assignments: Wire<TaskAssignmentHistoryEntry>[];
  /** `null`: los vínculos salen de los permisos y de `openWork`. */
  links: Links | null;
  linkRequests: number;
  /** Retiene las respuestas de `/links` mientras no se resuelva. */
  linksGate: Promise<void> | null;
  /** Retiene la búsqueda de ese texto. */
  searchGates: Map<string, Promise<void>>;
  searchError: { status: number; code?: string } | null;
  transitionError: { status: number; code?: string } | null;
  unexpected: string[];
}

/** Visibilidad de cada bloque según el servidor (C11-2, C11-5 y C11-7), sin sus casos de sede. */
function defaultLinks(row: Task, permissions: readonly string[], openWork: boolean): Links {
  const has = (permission: string) => permissions.includes(permission);
  const responsible = row.responsibleRefId === ME;
  const dispatch = has('wfm.dispatch.read');
  const readsOrders = has('operations.execution_orders.read');
  return {
    visit:
      !responsible && !dispatch
        ? { state: 'HIDDEN' }
        : openWork
          ? {
              state: 'FOUND',
              requestStatus: 'PENDING',
              appointmentStatus: null,
              scheduledStartAt: null,
              visitRequestId: dispatch && has('wfm.visit_requests.read') ? uid(700) : null,
              scheduleEventId: null,
            }
          : { state: 'NONE' },
    executionOrder:
      !responsible && !readsOrders
        ? { state: 'HIDDEN' }
        : openWork
          ? {
              state: 'FOUND',
              id: uid(800),
              number: 'OTE-EJEMPLO-0007',
              status: 'IN_PROGRESS',
              total: readsOrders ? 1 : null,
            }
          : { state: 'NONE' },
    supportTicket: !row.ticketId
      ? { state: 'NONE' }
      : has('assurance.tickets.read')
        ? { state: 'FOUND', id: row.ticketId, number: 'TCK-EJEMPLO-0003' }
        : { state: 'HIDDEN' },
  };
}

/** Ninguna prueba pide una ruta que la pantalla no debía pedir. */
const opened: Backend[] = [];
test.afterEach(() => {
  expect(opened.splice(0).flatMap((backend) => backend.unexpected)).toEqual([]);
});

async function open(page: Page, path: string, options: Options = {}): Promise<Backend> {
  const rows = options.rows ?? Array.from({ length: 20 }, (_, index) => task(index + 1));
  const permissions = options.permissions ?? ADMIN;
  const backend: Backend = {
    listQueries: [],
    searchBodies: [],
    transitions: [],
    timeline: [],
    assignments: [],
    links: null,
    linkRequests: 0,
    linksGate: null,
    searchGates: new Map(),
    searchError: null,
    transitionError: null,
    unexpected: [],
  };
  opened.push(backend);
  await seedPortalSession(page, { token: TOKEN, tenantSlug: 'tenant-test' });
  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace(/^.*\/api\/v1/u, '');
    const method = request.method();
    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    const fail = (error: { status: number; code?: string }) =>
      json({ statusCode: error.status, code: error.code, message: 'Error simulado' }, error.status);

    if (path === '/auth/me') {
      return json({ data: { sub: ME, role: 'ADMIN', type: 'tenant', tenantId: uid(2) } });
    }
    if (path === '/tasks' && method === 'GET') {
      const unknown = [...url.searchParams.keys()].filter((key) => !(key in LIST_QUERY_KEYS));
      if (unknown.length) backend.unexpected.push(`GET /tasks ${unknown.join(',')}`);
      backend.listQueries.push(url.searchParams);
      return json(listTasks(rows, url.searchParams));
    }
    if (path === '/tasks/search' && method === 'POST') {
      const body = request.postDataJSON() as Wire<SearchTasksRequest>;
      const unknown = Object.keys(body).filter((key) => !(key in SEARCH_BODY_KEYS));
      if (unknown.length) {
        backend.unexpected.push(`POST /tasks/search ${unknown.join(',')}`);
        return fail({ status: 400 });
      }
      const params = new URLSearchParams(
        Object.entries(body).map(([key, value]) => [key, String(value)]),
      );
      backend.searchBodies.push(body);
      backend.listQueries.push(params);
      await backend.searchGates.get(body.search);
      if (backend.searchError) return fail(backend.searchError);
      return json(listTasks(rows, params));
    }

    const sub = /^\/tasks\/([^/]+)\/(links|timeline|assignment-history|transition)$/u.exec(path);
    const row = rows.find((item) => item.id === sub?.[1]);
    if (sub && row) {
      if (sub[2] === 'links') {
        backend.linkRequests += 1;
        await backend.linksGate;
        return json(backend.links ?? defaultLinks(row, permissions, options.openWork ?? false));
      }
      if (sub[2] === 'timeline') {
        return json(backend.timeline.filter((event) => event.taskId === row.id));
      }
      if (sub[2] === 'assignment-history') {
        return json(backend.assignments.filter((entry) => entry.taskId === row.id));
      }
      const body = request.postDataJSON() as Wire<TransitionOperationalTaskDto>;
      backend.transitions.push(body);
      if (backend.transitionError) return fail(backend.transitionError);
      row.status = body.status;
      backend.timeline.push({
        id: uid(900 + backend.timeline.length),
        taskId: row.id,
        tenantId: row.tenantId,
        eventType:
          body.status === 'BLOCKED' || body.status === 'RESOLVED' || body.status === 'CANCELLED'
            ? body.status
            : 'STATUS_CHANGED',
        payload: { to: body.status, ...(body.notes ? { notes: body.notes } : {}) },
        actorUserId: ME,
        actorLabel: 'Coordinadora de ejemplo',
        occurredAt: new Date().toISOString(),
      });
      return json(row);
    }

    // Solo un identificador es el detalle: `/tasks/execution-orders` cuenta como inesperada.
    const one = /^\/tasks\/([^/]+)$/u.exec(path)?.[1];
    if (one && UUID.test(one) && method === 'GET') {
      const found = rows.find((item) => item.id === one);
      return found ? json(found) : fail({ status: 404 });
    }
    if (path === '/wfm/visit-requests' && method === 'POST') {
      return json({ id: uid(700), status: 'PENDING' }, 201);
    }
    if (path === '/users/search') return json({ data: [], total: 0 });
    if (path === `/assurance/tickets/${CASE_ID}`) {
      return json({ id: CASE_ID, ticketNumber: 'TCK-EJEMPLO-0003' });
    }
    if (method !== 'GET' || /^\/(tasks|wfm|assurance|crm)\//u.test(path)) {
      // El resumen de agenda lo pide el marco del portal, no la bandeja; y tras salir de ella
      // (p. ej. a Programación) las consultas son de otra pantalla.
      if (path !== '/wfm/dashboard/summary' && new URL(page.url()).pathname.startsWith(BASE)) {
        backend.unexpected.push(`${method} ${path}`);
      }
    }
    return json({ data: [] });
  });
  await mockEffectivePermissions(page, {
    userId: ME,
    role: 'ADMIN',
    effectivePermissions: permissions,
  });
  await mockCompanyZone(page);
  await page.goto(path);
  return backend;
}

const BASE = '/dashboard/operations/tasks';
const dialog = (page: Page) => page.getByRole('dialog').first();
const rowTitle = (page: Page, n: number) =>
  page.getByRole('table').getByRole('button', { name: `Revisar caja ${n}`, exact: true });
const tableRows = (page: Page) => page.locator('tbody tr');
const queueChip = (page: Page, label: string) =>
  page
    .getByRole('group', { name: 'Colas de tareas' })
    .getByRole('button', { name: new RegExp(`^${label}\\s*\\d*$`, 'u') });
const searchBox = (page: Page) => page.getByRole('searchbox', { name: 'Buscar tarea' });
const moreFilters = (page: Page) => page.getByRole('button', { name: /^Más filtros/u });
const filtersPanel = (page: Page) => page.getByRole('dialog', { name: 'Más filtros' });
const radio = (page: Page, group: string, name: string) =>
  filtersPanel(page).getByRole('radiogroup', { name: group }).getByRole('radio', { name });
const linkRow = (page: Page, label: string) =>
  dialog(page)
    .locator('dt')
    .filter({ hasText: new RegExp(`^${label}$`, 'u') })
    .locator('..');
const lastQuery = (backend: Backend) => Object.fromEntries(backend.listQueries.at(-1) ?? []);
const urlParams = (page: Page) => Object.fromEntries(new URL(page.url()).searchParams);

async function choose(page: Page, item: string) {
  await page.getByRole('button', { name: 'Más acciones' }).click();
  await page.getByRole('menuitem', { name: item }).click();
}

async function chooseSort(page: Page, option: string) {
  await page.getByRole('button', { name: 'Ordenar', exact: true }).click();
  await page.getByRole('menuitemradio', { name: option }).click();
}

async function axeViolations(page: Page, theme: 'light' | 'dark', state: string) {
  await page.evaluate(async (dark) => {
    document.documentElement.classList.toggle('dark', dark);
    await Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getComputedTiming().endTime !== Infinity)
        .map((a) => a.finished.catch(() => undefined)),
    );
  }, theme === 'dark');
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  return result.violations.map((violation) => `${state}: ${violation.id}`);
}

const overflow = (page: Page) =>
  page.evaluate(() => {
    const table = document.querySelector('table');
    const box = table?.getClientRects().length ? table.parentElement : null;
    return {
      page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      table: box ? box.scrollWidth - box.clientWidth : 0,
    };
  });

/** Una fila en cada cola: propia y vencida, de hoy, bloqueada, futura y resuelta. */
const queueRows = (): Task[] => [
  task(1, { responsibleRefId: ME, dueAt: companyInstantAt(-3, 12) }),
  task(2, { status: 'IN_PROGRESS', dueAt: companyInstantAt(0, 12) }),
  task(3, { status: 'BLOCKED', dueAt: companyInstantAt(20, 12) }),
  task(4, { dueAt: companyInstantAt(30, 12) }),
  task(5, { status: 'RESOLVED', dueAt: companyInstantAt(-1, 12) }),
];

test.describe('Bandeja de tareas', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('CA-1 y CA-3: un título de 200 caracteres no produce desplazamiento lateral', async ({
    page,
  }) => {
    const title = 'Revisar la caja de distribución del sector norte '.repeat(5).slice(0, 200);
    await open(page, BASE, { rows: [task(1, { title, priority: 'URGENT' })] });
    const number = page.getByRole('table').getByText('TSK-EJEMPLO-0001');
    await expect(number).toBeVisible();

    await expect(page.getByRole('columnheader')).toHaveCount(6);
    for (const width of [1440, 1280, 768]) {
      await page.setViewportSize({ width, height: 900 });
      await expect.poll(() => overflow(page), `${width}px`).toEqual({ page: 0, table: 0 });
      expect(await number.evaluate((node) => node.getClientRects().length), `${width}px`).toBe(1);
    }

    // CA-3: también abre el detalle una celda sin controles (la de estado).
    await tableRows(page).first().locator('td').nth(1).click();
    await expect(dialog(page).getByRole('heading', { name: title })).toBeVisible();
  });

  test('CA-2: a 1440×900 se ven al menos 7 filas con título de una línea', async ({ page }) => {
    await open(page, BASE);
    await expect(rowTitle(page, 20)).toBeAttached();

    const visible = await tableRows(page).evaluateAll(
      (rows) =>
        rows.filter((row) => row.getBoundingClientRect().bottom <= window.innerHeight).length,
    );
    expect(visible).toBeGreaterThanOrEqual(7);
  });

  test('CA-2: a 1440×900 se ven al menos 6 filas con título de dos líneas', async ({ page }) => {
    const title = 'Revisar la caja de distribución del sector norte y confirmar sus conexiones';
    const rows = Array.from({ length: 20 }, (_, index) =>
      task(index + 1, { title: `${title} ${index + 1}` }),
    );
    await open(page, BASE, { rows });
    await expect(tableRows(page)).toHaveCount(20);

    const measured = await tableRows(page).evaluateAll((list) =>
      list.map((row) => {
        const name = row.querySelector('button')!;
        return {
          visible: row.getBoundingClientRect().bottom <= window.innerHeight,
          lines: Math.round(
            name.getBoundingClientRect().height / parseFloat(getComputedStyle(name).lineHeight),
          ),
        };
      }),
    );
    expect(new Set(measured.map((row) => row.lines))).toEqual(new Set([2]));
    expect(measured.filter((row) => row.visible).length).toBeGreaterThanOrEqual(6);
  });

  test('CA-4: a 375×812 no hay desplazamiento lateral y la primera tarjeta sube a y ≤ 500', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await open(page, BASE);
    const card = page.getByRole('list', { name: 'Tareas' }).getByRole('listitem').first();
    await expect(card).toBeVisible();

    expect(await overflow(page)).toEqual({ page: 0, table: 0 });
    expect((await card.boundingBox())!.y).toBeLessThanOrEqual(500);
  });

  test('CA-12 y CA-13: sin parámetros abre «Activas» y cada cola muestra tantas filas como su conteo', async ({
    page,
  }) => {
    const backend = await open(page, BASE, { rows: queueRows() });
    await expect(queueChip(page, 'Activas')).toHaveAttribute('aria-pressed', 'true');
    await expect(tableRows(page)).toHaveCount(4);
    await expect(rowTitle(page, 5)).toHaveCount(0);
    expect(urlParams(page)).toEqual({});
    expect(lastQuery(backend)).toMatchObject({ queue: 'ACTIVE', sortBy: 'dueAt', sortDir: 'asc' });
    await expect(page.getByText('Orden: Vencen primero', { exact: true })).toBeVisible();

    for (const [label, queue, count, first] of [
      ['Mías', 'MINE', 1, 1],
      ['Vencidas', 'OVERDUE', 1, 1],
      ['Vencen hoy', 'DUE_TODAY', 1, 2],
      ['Bloqueadas', 'BLOCKED', 1, 3],
      ['Todas', 'ALL', 5, 1],
      ['Activas', 'ACTIVE', 4, 1],
    ] as const) {
      const chip = queueChip(page, label);
      await expect(chip).toHaveText(new RegExp(`${count}$`, 'u'));
      await chip.click();
      await expect(chip).toHaveAttribute('aria-pressed', 'true');
      await expect.poll(() => lastQuery(backend).queue).toBe(queue);
      await expect(tableRows(page)).toHaveCount(count);
      await expect(rowTitle(page, first)).toBeVisible();
      expect(urlParams(page).queue).toBe(queue === 'ACTIVE' ? undefined : queue);
    }
    expect(backend.unexpected).toEqual([]);
  });

  test('CA-5: los enlaces viejos conservan su filtro y un valor desconocido se ignora', async ({
    page,
  }) => {
    const rows = [task(1, { status: 'RESOLVED', ticketId: CASE_ID }), task(2)];
    const backend = await open(page, `${BASE}?status=RESOLVED`, { rows });

    for (const [query, queue, pressed, chip] of [
      ['?status=RESOLVED', 'ALL', 'Todas', 'Estado: Resuelta'],
      [`?ticketId=${CASE_ID}`, 'ALL', 'Todas', 'Caso TCK-EJEMPLO-0003'],
      ['?queue=INVENTADA&sortBy=title', 'ACTIVE', 'Activas', null],
    ] as const) {
      await page.goto(`${BASE}${query}`);
      await expect(queueChip(page, pressed), query).toHaveAttribute('aria-pressed', 'true');
      await expect(tableRows(page), query).toHaveCount(1);
      if (chip) await expect(page.getByText(chip, { exact: true }), query).toBeVisible();
      expect(lastQuery(backend).queue, query).toBe(queue);
    }

    await page.goto(`${BASE}?taskId=${uid(102)}`);
    await expect(dialog(page).getByRole('heading', { name: 'Revisar caja 2' })).toBeVisible();
    expect(lastQuery(backend).queue).toBe('ACTIVE');
    expect(backend.unexpected).toEqual([]);
  });

  test('CA-5: cola, caso y detalle quedan en la URL y sobreviven a recargar', async ({ page }) => {
    const rows = [task(1, { status: 'BLOCKED', ticketId: CASE_ID }), task(2)];
    const backend = await open(page, `${BASE}?ticketId=${CASE_ID}`, { rows });
    await expect(page.getByText('Caso TCK-EJEMPLO-0003')).toBeVisible();

    await queueChip(page, 'Bloqueadas').click();
    await expect(page).toHaveURL(/queue=BLOCKED/u);
    await rowTitle(page, 1).click();
    await expect(page).toHaveURL(new RegExp(`taskId=${uid(101)}`, 'u'));
    const before = backend.listQueries.length;
    await page.reload();

    await expect(dialog(page).getByRole('heading', { name: 'Revisar caja 1' })).toBeVisible();
    await expect.poll(() => backend.listQueries.length).toBeGreaterThan(before);
    expect(lastQuery(backend)).toMatchObject({ ticketId: CASE_ID, queue: 'BLOCKED' });
  });

  test('CA-5: recargar conserva la cola, los filtros y el orden elegidos', async ({ page }) => {
    const rows = [
      task(1, { responsibleRefId: ME, priority: 'HIGH', dueAt: companyInstantAt(3, 12) }),
      task(2),
    ];
    const backend = await open(page, BASE, { rows });
    await queueChip(page, 'Mías').click();
    await expect(page).toHaveURL(/queue=MINE/u);
    await moreFilters(page).click();
    await radio(page, 'Prioridad', 'Alta').check();
    await radio(page, 'Vence', 'En los próximos 7 días').check();
    await filtersPanel(page).getByRole('button', { name: 'Aplicar' }).click();
    await expect(page).toHaveURL(/due=NEXT_7_DAYS/u);
    await chooseSort(page, 'Más recientes primero');

    const chosen = { queue: 'MINE', priority: 'HIGH', due: 'NEXT_7_DAYS' };
    await expect.poll(() => urlParams(page)).toEqual({ ...chosen, sortBy: 'createdAt' });
    const before = backend.listQueries.length;
    await page.reload();

    await expect(queueChip(page, 'Mías')).toHaveAttribute('aria-pressed', 'true');
    const active = page.getByLabel('Filtros activos');
    await expect(active.getByText('Prioridad: Alta', { exact: true })).toBeVisible();
    await expect(active.getByText('Vence: En los próximos 7 días', { exact: true })).toBeVisible();
    await expect(page.getByText('Orden: Más recientes primero', { exact: true })).toBeVisible();
    await expect.poll(() => backend.listQueries.length).toBeGreaterThan(before);
    expect(lastQuery(backend)).toMatchObject(chosen);
    expect(lastQuery(backend)).not.toHaveProperty('sortBy');
  });

  test('CA-5: el tamaño de página de la URL sobrevive a recargar', async ({ page }) => {
    const backend = await open(page, `${BASE}?limit=50`);
    await expect(rowTitle(page, 1)).toBeVisible();
    const before = backend.listQueries.length;
    await page.reload();

    await expect.poll(() => backend.listQueries.length).toBeGreaterThan(before);
    expect(lastQuery(backend).limit).toBe('50');
  });

  test('CA-11: «Actualizar» por teclado conserva el foco mientras recarga', async ({ page }) => {
    await open(page, BASE, { rows: [task(1)] });
    await expect(tableRows(page)).toHaveCount(1);
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let requests = 0;
    await page.route(/\/api\/v1\/tasks\?/u, async (route) => {
      requests += 1;
      await held;
      await route.fallback();
    });
    const refresh = page.getByRole('button', { name: 'Actualizar', exact: true });
    await refresh.focus();
    await page.keyboard.press('Enter');
    const busy = page.getByRole('button', { name: 'Actualizando…' });
    await expect(busy).toBeFocused();
    await expect(busy).toHaveAttribute('aria-disabled', 'true');
    // Pulsarlo otra vez mientras carga no repite la consulta.
    await page.keyboard.press('Enter');
    release();
    await expect(refresh).toBeFocused();
    expect(requests).toBe(1);
  });

  test('«Ordenar» cambia el orden pedido y la cola vuelve a su orden propio', async ({ page }) => {
    const rows = [
      task(1, { createdAt: '2026-12-30T14:00:00.000Z', dueAt: companyInstantAt(20, 12) }),
      task(2, { createdAt: '2026-12-28T14:00:00.000Z', dueAt: companyInstantAt(5, 12) }),
    ];
    const backend = await open(page, BASE, { rows });
    await expect(tableRows(page).first()).toContainText('Revisar caja 2');

    await chooseSort(page, 'Más recientes primero');
    await expect(page).toHaveURL(/sortBy=createdAt/u);
    await expect(tableRows(page).first()).toContainText('Revisar caja 1');
    expect(lastQuery(backend)).not.toHaveProperty('sortBy');

    await queueChip(page, 'Todas').click();
    await expect(page).toHaveURL(/queue=ALL/u);
    await expect(page).not.toHaveURL(/sortBy=/u);
    await expect(page.getByText('Orden: Más recientes primero', { exact: true })).toBeVisible();
    await chooseSort(page, 'Vencen primero');
    await expect(page).toHaveURL(/sortBy=dueAt/u);
    await expect(tableRows(page).first()).toContainText('Revisar caja 2');
    expect(lastQuery(backend)).toMatchObject({ queue: 'ALL', sortBy: 'dueAt', sortDir: 'asc' });
  });

  test('«Prioridad» y «Vence» filtran desde «Más filtros» y se quitan por su chip', async ({
    page,
  }) => {
    const rows = [
      task(1, { priority: 'URGENT', dueAt: companyInstantAt(-3, 12) }),
      task(2, { dueAt: companyInstantAt(10, 12) }),
      task(3, { priority: 'URGENT', dueAt: companyInstantAt(10, 12) }),
    ];
    const backend = await open(page, BASE, { rows });
    await moreFilters(page).click();
    await radio(page, 'Prioridad', 'Urgente').check();
    await radio(page, 'Vence', 'Vencidas').check();
    await filtersPanel(page).getByRole('button', { name: 'Aplicar' }).click();

    await expect(tableRows(page)).toHaveCount(1);
    expect(urlParams(page)).toEqual({ queue: 'ACTIVE', priority: 'URGENT', due: 'OVERDUE' });
    expect(lastQuery(backend)).toMatchObject({ priority: 'URGENT', due: 'OVERDUE' });

    await page.getByRole('button', { name: 'Quitar filtro: Vence: Vencidas' }).click();
    await expect(tableRows(page)).toHaveCount(2);
    await expect(page).not.toHaveURL(/due=/u);
    await page.getByRole('button', { name: 'Limpiar filtros' }).click();
    await expect(tableRows(page)).toHaveCount(3);
    await expect(moreFilters(page)).toBeFocused();
    expect(backend.unexpected).toEqual([]);
  });

  test('a 375 px «Ordenar», «Prioridad» y «Vence» viven dentro de «Más filtros»', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    const rows = [task(1, { priority: 'HIGH', dueAt: null }), task(2)];
    const backend = await open(page, BASE, { rows });
    const cards = page.getByRole('list', { name: 'Tareas' }).getByRole('listitem');
    await expect(cards).toHaveCount(2);
    await expect(page.getByRole('button', { name: 'Ordenar', exact: true })).toHaveCount(0);
    await expect(page.getByRole('radio')).toHaveCount(0);

    await moreFilters(page).click();
    await expect(radio(page, 'Ordenar', 'Vencen primero')).toBeChecked();
    await radio(page, 'Ordenar', 'Más recientes primero').check();
    await radio(page, 'Prioridad', 'Alta').check();
    await radio(page, 'Vence', 'Sin fecha').check();
    await filtersPanel(page).getByRole('button', { name: 'Aplicar' }).click();

    await expect(cards).toHaveCount(1);
    expect(urlParams(page)).toEqual({
      queue: 'ACTIVE',
      priority: 'HIGH',
      due: 'NONE',
      sortBy: 'createdAt',
    });
    expect(lastQuery(backend)).toMatchObject({ priority: 'HIGH', due: 'NONE' });
    await expect(page.getByText('Orden: Más recientes primero', { exact: true })).toBeVisible();
    await expect(moreFilters(page)).toBeFocused();
    expect(await overflow(page)).toEqual({ page: 0, table: 0 });
  });
});

test.describe('Búsqueda de tareas', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('C6-8: el texto viaja en el cuerpo, no queda en la URL ni en el almacenamiento y al recargar se pierde', async ({
    page,
  }) => {
    const rows = [task(1, { recipientLabel: 'Cliente Zafíro' }), task(2)];
    const backend = await open(page, BASE, { rows });
    await expect(tableRows(page)).toHaveCount(2);
    const urls: string[] = [];
    page.on('request', (request) => urls.push(request.url()));

    await searchBox(page).fill('zafiro');
    await expect(tableRows(page)).toHaveCount(1);
    expect(backend.searchBodies.at(-1)).toMatchObject({
      search: 'zafiro',
      queue: 'ACTIVE',
      sortBy: 'dueAt',
    });
    await rowTitle(page, 1).click();
    await expect(page).toHaveURL(/taskId=/u);
    await expect(dialog(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    // El diálogo se va antes que `taskId`: se espera también la búsqueda del cierre (escribir, abrir, cerrar).
    await expect(page).not.toHaveURL(/taskId=/u);
    await expect.poll(() => backend.searchBodies.length).toBe(3);

    const kept = await page.evaluate(() =>
      JSON.stringify([
        { ...window.localStorage },
        { ...window.sessionStorage },
        window.history.state,
        document.cookie,
      ]),
    );
    const newTask = await page.getByRole('link', { name: 'Nueva tarea' }).getAttribute('href');
    for (const text of [kept, page.url(), newTask ?? '', ...urls]) {
      expect(text.toLowerCase()).not.toContain('zafiro');
    }

    const searches = backend.searchBodies.length;
    await page.reload();
    await expect(tableRows(page)).toHaveCount(2);
    await expect(searchBox(page)).toHaveValue('');
    expect(backend.searchBodies).toHaveLength(searches);
    expect(backend.unexpected).toEqual([]);
  });

  test('«demasiadas coincidencias» y el servicio no disponible conservan las filas', async ({
    page,
  }) => {
    const backend = await open(page, BASE, { rows: [task(1), task(2)] });
    await expect(tableRows(page)).toHaveCount(2);
    const retry = page.getByRole('button', { name: 'Reintentar' });

    backend.searchError = { status: 422, code: 'TASK_SEARCH_TOO_BROAD' };
    await searchBox(page).fill('caja');
    await expect(page.getByText(/Hay demasiadas coincidencias/u)).toBeVisible();
    await expect(page.getByText('No pudimos buscar', { exact: true })).toBeVisible();
    await expect(page.getByText(/Abajo sigue la lista anterior/u)).toBeVisible();
    await expect(tableRows(page)).toHaveCount(2);
    await expect(retry).toHaveCount(0);

    backend.searchError = { status: 500 };
    await searchBox(page).fill('caja 2');
    await expect(page.getByText(/Revisa tu conexión e inténtalo de nuevo\./u)).toBeVisible();
    await expect(page.getByText('Error simulado')).toHaveCount(0);
    await expect(retry).toBeVisible();

    backend.searchError = { status: 503, code: 'TASK_SEARCH_HOLDER_CHECK_UNAVAILABLE' };
    await searchBox(page).fill('caja 1');
    await expect(page.getByText(/No pudimos comprobar los datos de los clientes/u)).toBeVisible();
    await expect(tableRows(page)).toHaveCount(2);

    backend.searchError = null;
    await retry.click();
    await expect(tableRows(page)).toHaveCount(1);
    await expect(page.getByText('No pudimos buscar', { exact: true })).toHaveCount(0);
    expect(backend.searchBodies.at(-1)).toMatchObject({ search: 'caja 1' });
  });

  test('una respuesta atrasada no pisa la búsqueda vigente', async ({ page }) => {
    const backend = await open(page, BASE, { rows: [task(1), task(2)] });
    await expect(tableRows(page)).toHaveCount(2);
    let release = () => {};
    backend.searchGates.set(
      'caja 1',
      new Promise<void>((resolve) => {
        release = resolve;
      }),
    );

    const stale = page.waitForResponse(
      (response) =>
        response.url().endsWith('/tasks/search') &&
        (response.request().postDataJSON() as { search: string }).search === 'caja 1',
    );
    await searchBox(page).fill('caja 1');
    await expect.poll(() => backend.searchBodies.length).toBe(1);
    await searchBox(page).fill('caja 2');
    await expect(rowTitle(page, 1)).toHaveCount(0);
    await expect(rowTitle(page, 2)).toBeVisible();

    release();
    await (await stale).finished();
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
    await expect(rowTitle(page, 1)).toHaveCount(0);
    await expect(rowTitle(page, 2)).toBeVisible();
  });
});

test.describe('Detalle de la tarea', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('CA-7 y CA-8: quien solo ejecuta no recibe consultas ajenas ni ve identificadores', async ({
    page,
  }) => {
    const rows = [task(1, { responsibleRefId: ME, ticketId: CASE_ID })];
    const { unexpected } = await open(page, `${BASE}?taskId=${uid(101)}`, {
      rows,
      permissions: EXECUTOR,
    });
    await expect(dialog(page).getByText('Caso vinculado')).toBeVisible();
    await expect(
      dialog(page).getByRole('button', { name: 'Marcar en progreso', exact: true }),
    ).toBeVisible();

    expect(await dialog(page).innerText()).not.toMatch(INTERNAL_VALUES);
    expect(await page.locator('main#main').innerText()).not.toMatch(INTERNAL_VALUES);
    expect(unexpected).toEqual([]);
  });

  test('CA-8: historial y responsable, con y sin nombre, sin ningún identificador', async ({
    page,
  }) => {
    const rows = [task(1, { responsibleLabel: null }), task(2)];
    const backend = await open(page, BASE, { rows });
    await expect(tableRows(page)).toHaveCount(2);
    const event = {
      taskId: uid(101),
      tenantId: uid(2),
      actorUserId: uid(3),
    };
    const assignment = {
      taskId: uid(101),
      tenantId: uid(2),
      previousResponsibleType: 'USER',
      previousResponsibleRefId: uid(9),
      newResponsibleType: 'USER',
      newResponsibleRefId: uid(10),
      actorUserId: uid(3),
    } as const;
    backend.timeline.push(
      {
        ...event,
        id: uid(901),
        eventType: 'CREATED',
        payload: {},
        actorLabel: 'Coordinadora de ejemplo',
        occurredAt: '2026-12-28T14:00:00.000Z',
      },
      {
        ...event,
        id: uid(902),
        eventType: 'REASSIGNED',
        payload: { newResponsibleRefId: uid(10) },
        actorLabel: null,
        occurredAt: '2026-12-29T14:00:00.000Z',
      },
    );
    backend.assignments.push({
      ...assignment,
      id: uid(903),
      reason: 'Cambio de turno',
      actorLabel: null,
      previousResponsibleLabel: null,
      newResponsibleLabel: 'Técnico de ejemplo B',
      createdAt: '2026-12-29T14:00:00.000Z',
    });

    await expect(page.getByRole('row', { name: /TSK-EJEMPLO-0001/u })).toContainText(
      'Responsable asignado',
    );
    await expect(page.getByRole('row', { name: /TSK-EJEMPLO-0002/u })).toContainText(
      'Técnico de ejemplo A',
    );
    expect(await page.locator('main#main').innerText()).not.toMatch(INTERNAL_VALUES);

    await rowTitle(page, 1).click();
    const history = dialog(page).getByRole('list', { name: /^Historial de la tarea/u });
    await expect(history.getByRole('listitem')).toHaveCount(2);
    await expect(history).toContainText(
      'Antes: Responsable asignado · Ahora: Técnico de ejemplo B',
    );
    await expect(history).toContainText('Cambio de turno');
    // Solo el evento con nombre dice quién lo hizo.
    await expect(history.getByText(/^Por /u)).toHaveText(['Por Coordinadora de ejemplo']);
    await expect(dialog(page).getByText('Responsable asignado', { exact: true })).toBeVisible();
    expect(await dialog(page).innerText()).not.toMatch(INTERNAL_VALUES);
  });

  test('CA-14 y C10-7: el bloqueo pide motivo, un rechazo lo conserva y se lee al reabrir', async ({
    page,
  }) => {
    const motive = 'Falta el acceso al armario del sector';
    const backend = await open(page, BASE, { rows: [task(1, { status: 'IN_PROGRESS' })] });
    await rowTitle(page, 1).click();
    await choose(page, 'Bloquear');

    const confirm = page.getByRole('alertdialog', { name: '¿Bloquear esta tarea?' });
    const field = confirm.getByRole('textbox', { name: /^Motivo del bloqueo/u });
    await expect(field).toBeFocused();
    await expect(confirm.getByText(/No escribas datos del cliente/u)).toBeVisible();
    await confirm.getByRole('button', { name: 'Bloquear' }).click();
    await expect(confirm.getByText('Escribe un motivo de 10 a 500 caracteres.')).toBeVisible();
    expect(backend.transitions).toHaveLength(0);

    backend.transitionError = { status: 400 };
    await field.fill(motive);
    await confirm.getByRole('button', { name: 'Bloquear' }).click();
    await expect(confirm.getByText(/No se cambió nada\. Revisa que el motivo/u)).toBeVisible();
    await expect(field).toHaveValue(motive);

    backend.transitionError = null;
    await confirm.getByRole('button', { name: 'Bloquear' }).click();
    await expect(confirm).toHaveCount(0);
    await expect(
      dialog(page).getByText('La tarea pasó de «En progreso» a «Bloqueada».'),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Más acciones' })).toBeFocused();
    expect(backend.transitions).toEqual([
      { status: 'BLOCKED', notes: motive },
      { status: 'BLOCKED', notes: motive },
    ]);

    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await rowTitle(page, 1).click();
    await expect(dialog(page).getByText(`Motivo: ${motive}`)).toBeVisible();
    await page.reload();
    await expect(dialog(page).getByText(`Motivo: ${motive}`)).toBeVisible();
    expect(page.url()).not.toContain('armario');
    expect(backend.unexpected).toEqual([]);
  });

  test.describe('con el navegador en una zona distinta de la empresa', () => {
    test.use({ timezoneId: 'Asia/Tokyo' });

    test('vínculos encontrados: enlaza caso, visita y orden, con «Abrir orden» de primaria', async ({
      page,
    }) => {
      const backend = await open(page, BASE, {
        rows: [task(1, { status: 'IN_PROGRESS', ticketId: CASE_ID })],
      });
      backend.links = {
        visit: {
          state: 'FOUND',
          requestStatus: 'SCHEDULED',
          appointmentStatus: 'SCHEDULED',
          scheduledStartAt: '2027-01-15T13:00:00.000Z',
          visitRequestId: uid(700),
          scheduleEventId: uid(750),
        },
        executionOrder: {
          state: 'FOUND',
          id: uid(800),
          number: 'OTE-EJEMPLO-0007',
          status: 'IN_PROGRESS',
          total: 2,
        },
        supportTicket: { state: 'FOUND', id: CASE_ID, number: 'TCK-EJEMPLO-0003' },
      };
      await rowTitle(page, 1).click();

      await expect(
        linkRow(page, 'Caso').getByRole('link', { name: 'TCK-EJEMPLO-0003' }),
      ).toHaveAttribute('href', new RegExp(CASE_ID, 'u'));
      // 13:00 UTC son las 8:00 en la empresa; en la zona del navegador serían las 22:00.
      await expect(linkRow(page, 'Visita')).toContainText('Programada · 15/01/2027, 8:00 a. m.');
      await expect(
        linkRow(page, 'Visita').getByRole('link', { name: 'Ver visita' }),
      ).toHaveAttribute('href', new RegExp(uid(750), 'u'));
      const order = linkRow(page, 'Orden de trabajo');
      await expect(order).toContainText('OTE-EJEMPLO-0007');
      await expect(order.getByRole('link', { name: 'Abrir orden' })).toHaveAttribute(
        'href',
        new RegExp(`executionOrderId=${uid(800)}`, 'u'),
      );
      await expect(order.getByRole('link', { name: 'Ver las 2 órdenes' })).toHaveAttribute(
        'href',
        new RegExp(`taskId=${uid(101)}`, 'u'),
      );
      // La fila y la primaria del pie.
      await expect(dialog(page).getByRole('link', { name: 'Abrir orden' })).toHaveCount(2);
      await expect(dialog(page).getByRole('button', { name: 'Resolver' })).toHaveCount(0);
      expect(await dialog(page).innerText()).not.toMatch(INTERNAL_VALUES);
    });
  });

  test('vínculos inexistentes: «Sin solicitud», sin orden ni caso, y «Pedir visita» de primaria', async ({
    page,
  }) => {
    await open(page, `${BASE}?taskId=${uid(101)}`, { rows: [task(1)] });

    await expect(linkRow(page, 'Visita')).toContainText('Sin solicitud');
    await expect(linkRow(page, 'Orden de trabajo')).toHaveCount(0);
    await expect(linkRow(page, 'Caso')).toHaveCount(0);
    await expect(
      dialog(page).getByRole('button', { name: 'Pedir visita', exact: true }),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Más acciones' }).click();
    await expect(page.getByRole('menuitem', { name: 'Marcar en progreso' })).toBeVisible();
  });

  test('vínculos ocultos: no afirma que no existan ni ofrece pedir visita', async ({ page }) => {
    const backend = await open(page, BASE, {
      rows: [task(1, { status: 'IN_PROGRESS', ticketId: CASE_ID })],
    });
    backend.links = {
      visit: { state: 'HIDDEN' },
      executionOrder: { state: 'HIDDEN' },
      supportTicket: { state: 'HIDDEN' },
    };
    await rowTitle(page, 1).click();

    await expect(linkRow(page, 'Caso')).toContainText('Caso vinculado');
    await expect(linkRow(page, 'Caso').getByRole('link')).toHaveCount(0);
    await expect(linkRow(page, 'Visita')).toHaveCount(0);
    await expect(linkRow(page, 'Orden de trabajo')).toHaveCount(0);
    await page.getByRole('button', { name: 'Más acciones' }).click();
    await expect(page.getByRole('menuitem', { name: 'Editar' })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: 'Pedir visita' })).toHaveCount(0);
    await page.keyboard.press('Escape');

    await dialog(page).getByRole('button', { name: 'Resolver', exact: true }).click();
    const confirm = page.getByRole('alertdialog');
    await expect(confirm).toContainText(
      'Si tiene una visita o una orden abierta, seguirán abiertas.',
    );
    await expect(confirm.getByRole('link')).toHaveCount(0);
  });

  test('vínculos sin consultar: tres bloques con «Reintentar» y cada uno repite solo el suyo', async ({
    page,
  }) => {
    const backend = await open(page, BASE, { rows: [task(1, { ticketId: CASE_ID })] });
    backend.links = {
      visit: { state: 'UNAVAILABLE' },
      executionOrder: { state: 'UNAVAILABLE' },
      supportTicket: { state: 'UNAVAILABLE' },
    };
    await rowTitle(page, 1).click();

    for (const [label, name] of [
      ['Caso', 'el caso'],
      ['Visita', 'la visita'],
      ['Orden de trabajo', 'la orden'],
    ] as const) {
      await expect(linkRow(page, label)).toContainText(`No pudimos consultar ${name}`);
    }
    await expect(dialog(page).getByRole('button', { name: 'Pedir visita' })).toHaveCount(0);
    await expect(
      dialog(page).getByRole('button', { name: 'Marcar en progreso', exact: true }),
    ).toBeVisible();

    // El servidor ya responde los tres: solo cambia el bloque reintentado.
    backend.links = null;
    const requests = backend.linkRequests;
    await linkRow(page, 'Visita').getByRole('button', { name: 'Reintentar' }).click();
    await expect(linkRow(page, 'Visita')).toContainText('Sin solicitud');
    await expect(linkRow(page, 'Caso')).toContainText('No pudimos consultar el caso');
    await expect(linkRow(page, 'Orden de trabajo')).toContainText('No pudimos consultar la orden');
    expect(backend.linkRequests).toBe(requests + 1);
  });

  test('CA-11: reintentar un vínculo por teclado no quita el bloque ni saca el foco del detalle', async ({
    page,
  }) => {
    const backend = await open(page, BASE, { rows: [task(1)] });
    backend.links = {
      visit: { state: 'NONE' },
      executionOrder: { state: 'UNAVAILABLE' },
      supportTicket: { state: 'NONE' },
    };
    await rowTitle(page, 1).click();
    const retry = linkRow(page, 'Orden de trabajo').getByRole('button', { name: 'Reintentar' });
    await retry.focus();

    let release = () => {};
    backend.linksGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const requests = backend.linkRequests;
    await page.keyboard.press('Enter');
    // Con la consulta en curso la pantalla ya pintó la carga: el bloque sigue a la vista.
    await expect.poll(() => backend.linkRequests).toBeGreaterThan(requests);
    await expect.soft(linkRow(page, 'Orden de trabajo')).toBeVisible({ timeout: 2_000 });
    await expect(linkRow(page, 'Orden de trabajo').locator('dd')).toBeFocused();
    release();
    await expect(linkRow(page, 'Orden de trabajo')).toContainText('No pudimos consultar la orden');
    await expect(retry).toBeFocused();
  });

  test('CA-11: reintentar el historial por teclado conserva el foco en su bloque', async ({
    page,
  }) => {
    await open(page, BASE, { rows: [task(1)] });
    let recovered = false;
    let held: Promise<void> | undefined;
    await page.route(/\/api\/v1\/tasks\/[^/]+\/timeline$/u, async (route) => {
      await held;
      await route.fulfill(recovered ? { json: [] } : { status: 500, json: {} });
    });
    await rowTitle(page, 1).click();
    const history = dialog(page).getByRole('group', { name: 'Historial', exact: true });
    const retry = history.getByRole('button', { name: 'Reintentar' });
    await retry.focus();

    let release = () => {};
    held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.keyboard.press('Enter');
    await expect(history).toHaveAttribute('aria-busy', 'true');
    await expect(history).toBeFocused();
    release();
    // Vuelve a fallar: el foco regresa al botón.
    await expect(retry).toBeFocused();

    recovered = true;
    await page.keyboard.press('Enter');
    await expect(history).toContainText('Sin eventos registrados.');
    await expect(history).toBeFocused();
  });

  test('un `taskId` que no es un identificador muestra el aviso sin pedir la tarea', async ({
    page,
  }) => {
    // Sin el filtro del portal, este valor pediría la lista de órdenes de la API.
    const backend = await open(page, `${BASE}?taskId=execution-orders`, { rows: [task(1)] });

    await expect(page.getByText('No pudimos abrir esta tarea')).toBeVisible();
    await expect(tableRows(page)).toHaveCount(1);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(backend.unexpected).toEqual([]);

    await page.getByRole('link', { name: 'Ver todas las tareas' }).click();
    await expect(page.getByText('No pudimos abrir esta tarea')).toHaveCount(0);
    expect(urlParams(page)).toEqual({});
  });

  test('CA-9: resolver y cancelar con visita y orden abiertas avisan antes', async ({ page }) => {
    await open(page, `${BASE}?taskId=${uid(101)}`, {
      rows: [task(1, { status: 'IN_PROGRESS' })],
      openWork: true,
    });

    for (const [action, keep, verb] of [
      ['Resolver', 'Cancelar', 'Resolver'],
      ['Cancelar tarea', 'Mantener la tarea', 'Cancelar'],
    ] as const) {
      await choose(page, action);
      const confirm = page.getByRole('alertdialog');
      await expect(confirm).toContainText(
        `La visita y la orden de esta tarea siguen abiertas. ${verb} la tarea no las cierra`,
      );
      await expect(confirm.getByRole('link', { name: 'Ver visita' })).toBeVisible();
      await expect(confirm.getByRole('button', { name: keep, exact: true })).toBeFocused();
      await confirm.getByRole('button', { name: keep, exact: true }).click();
      await expect(confirm).toHaveCount(0);
    }
  });

  test('CA-10: una tarea de campo sin visita permite pedirla', async ({ page }) => {
    await open(page, `${BASE}?taskId=${uid(101)}`, { rows: [task(1)] });
    await dialog(page).getByRole('button', { name: 'Pedir visita', exact: true }).click();
    // El perfil no tiene `wfm.visit_requests.manage`: no se ofrece agendar.
    await expect(page.getByRole('button', { name: 'Agendar ahora' })).toHaveCount(0);

    const sent = page.waitForRequest(
      (request) => request.method() === 'POST' && request.url().includes('/wfm/visit-requests'),
    );
    await page.getByRole('button', { name: 'Enviar a pendientes' }).click();
    expect((await sent).postDataJSON()).toMatchObject({
      originContext: 'TASKS',
      originRef: uid(101),
    });
    await expect(page).toHaveURL(/\/dashboard\/scheduling\/pending-visits/u);
  });

  test('CA-11: por teclado, Escape cierra solo el menú y el foco vuelve a la fila', async ({
    page,
  }) => {
    await open(page, BASE, { rows: [task(1, { status: 'IN_PROGRESS' })] });
    await rowTitle(page, 1).focus();
    await page.keyboard.press('Enter');
    const trigger = page.getByRole('button', { name: 'Más acciones' });
    await trigger.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('menuitem').first()).toBeFocused();

    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu')).toHaveCount(0);
    await expect(trigger).toBeFocused();

    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(rowTitle(page, 1)).toBeFocused();
  });

  test('CA-11: elegir un orden por teclado devuelve el foco a «Ordenar»', async ({ page }) => {
    await open(page, BASE, { rows: [task(1), task(2)] });
    await expect(tableRows(page)).toHaveCount(2);
    const sort = page.getByRole('button', { name: 'Ordenar', exact: true });
    await sort.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('menuitemradio', { name: 'Vencen primero' })).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/sortBy=createdAt/u);
    await expect(sort).toBeFocused();
  });

  test('CA-11: colas, «Más filtros» y el bloqueo por teclado devuelven el foco', async ({
    page,
  }) => {
    const backend = await open(page, BASE, {
      rows: [task(1, { status: 'BLOCKED' }), task(2, { status: 'IN_PROGRESS' })],
    });
    const blocked = queueChip(page, 'Bloqueadas');
    await blocked.focus();
    await page.keyboard.press('Enter');
    await expect(tableRows(page)).toHaveCount(1);
    await expect(blocked).toBeFocused();
    await queueChip(page, 'Activas').focus();
    await page.keyboard.press('Space');
    await expect(tableRows(page)).toHaveCount(2);

    await moreFilters(page).focus();
    await page.keyboard.press('Enter');
    await expect(filtersPanel(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(filtersPanel(page)).toHaveCount(0);
    await expect(moreFilters(page)).toBeFocused();

    await rowTitle(page, 2).focus();
    await page.keyboard.press('Enter');
    const trigger = page.getByRole('button', { name: 'Más acciones' });
    await trigger.focus();
    await page.keyboard.press('Enter');
    // El menú enfoca su primer ítem al abrir: después se elige «Bloquear».
    await expect(page.getByRole('menuitem').first()).toBeFocused();
    await page.getByRole('menuitem', { name: 'Bloquear' }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('textbox', { name: /^Motivo del bloqueo/u })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('alertdialog')).toHaveCount(0);
    await expect(trigger).toBeFocused();
    expect(backend.transitions).toHaveLength(0);
  });

  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 375, height: 812 },
  ]) {
    test(`CA-11: a ${viewport.width}px «Más acciones» se abre anclado encima sin mover el pie`, async ({
      page,
    }) => {
      await page.setViewportSize(viewport);
      await open(page, `${BASE}?taskId=${uid(101)}`, {
        rows: [task(1, { status: 'IN_PROGRESS' })],
      });
      const trigger = page.getByRole('button', { name: 'Más acciones' });
      const closedY = (await trigger.boundingBox())!.y;
      await trigger.click();

      const menu = (await page.getByRole('menu').boundingBox())!;
      expect((await trigger.boundingBox())!.y).toBe(closedY);
      expect(menu.y + menu.height).toBeLessThanOrEqual(closedY);
      expect(menu.x).toBeGreaterThanOrEqual(0);
      expect(menu.x + menu.width).toBeLessThanOrEqual(viewport.width);
    });
  }

  test('a 375 px el pie cabe en una fila y «Más acciones» no se mueve al cargar', async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 375, height: 812 });
    const backend = await open(page, BASE, {
      rows: [task(1, { type: 'INTERNAL_OPERATION', executionMode: 'IMMEDIATE' })],
    });
    let release = () => {};
    backend.linksGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const settled = () =>
      page.evaluate(async () => {
        await Promise.all(
          document
            .getAnimations()
            .filter((a) => a.effect?.getComputedTiming().endTime !== Infinity)
            .map((a) => a.finished.catch(() => undefined)),
        );
      });
    await page
      .getByRole('list', { name: 'Tareas' })
      .getByRole('button', { name: 'Revisar caja 1', exact: true })
      .click();
    const more = page.getByRole('button', { name: 'Más acciones' });
    await expect(more).toBeVisible();
    await settled();
    const loading = (await more.boundingBox())!;

    release();
    // El rótulo más largo de la acción principal.
    const primary = dialog(page).getByRole('button', { name: 'Marcar en progreso', exact: true });
    await expect(primary).toBeVisible();
    await settled();
    expect(await more.boundingBox()).toEqual(loading);
    const box = (await primary.boundingBox())!;
    expect(box.y).toBe(loading.y);
    expect(box.x + box.width).toBeLessThanOrEqual(375);
    expect(await primary.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0);
  });

  test('CA-11: el foco va al título al editar y vuelve a «Más acciones» al descartar', async ({
    page,
  }) => {
    const { unexpected } = await open(page, `${BASE}?taskId=${uid(101)}`, { rows: [task(1)] });
    const trigger = page.getByRole('button', { name: 'Más acciones' });
    await trigger.click();
    await page.getByRole('menuitem', { name: 'Editar' }).click();
    await expect(page.getByRole('textbox', { name: 'Título' })).toBeFocused();
    // Sin permiso de suscriptores el destinatario no se busca.
    await expect(dialog(page).getByText('Cliente de ejemplo 1')).toBeVisible();
    expect(unexpected).toEqual([]);

    await page.getByRole('button', { name: 'Descartar' }).click();
    await expect(trigger).toBeFocused();
  });

  test('las tarjetas del detalle separan el contenido del borde', async ({ page }) => {
    await open(page, `${BASE}?taskId=${uid(101)}`, { rows: [task(1)] });
    const heading = dialog(page).getByRole('heading', { name: 'Datos clave' });
    await expect(heading).toBeVisible();

    const indent = await heading.evaluate(
      (node) =>
        node.getBoundingClientRect().left - node.parentElement!.getBoundingClientRect().left,
    );
    expect(indent).toBeGreaterThanOrEqual(12);
  });

  for (const theme of ['light', 'dark'] as const) {
    test(`CA-11: axe sin violaciones en bandeja, filtros, detalle y diálogos (${theme})`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      await open(page, BASE, { rows: [task(1, { status: 'IN_PROGRESS' })], openWork: true });
      await expect(rowTitle(page, 1)).toBeVisible();
      const violations = (state: string) => axeViolations(page, theme, state);
      const found = await violations('bandeja');

      await moreFilters(page).click();
      found.push(...(await violations('filtros')));

      // Contrato DS §3.41.1, CA 14 y 17: en un cajón, la trampa de Tab no saca el foco de «Reintentar».
      const failSearch = (route: Route) => route.fulfill({ status: 500, json: {} });
      await page.route(/\/api\/v1\/users\/search/u, failSearch);
      const filters = filtersPanel(page);
      await filters.getByRole('combobox', { name: 'Responsable' }).fill('Falla');
      const retryFilter = page.getByRole('button', { name: 'Reintentar' });
      await expect(retryFilter).toBeVisible();
      found.push(...(await violations('filtros con error')));
      await page.keyboard.press('Tab');
      await expect(retryFilter).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(retryFilter).toHaveCount(0);
      await expect(filters).toBeVisible();
      await page.unroute(/\/api\/v1\/users\/search/u, failSearch);

      await page.keyboard.press('Escape');
      await expect(filters).toHaveCount(0);
      await rowTitle(page, 1).click();
      await expect(dialog(page).getByRole('link', { name: 'Ver visita' })).toBeVisible();
      found.push(...(await violations('detalle')));

      await choose(page, 'Resolver');
      await expect(page.getByRole('alertdialog')).toBeVisible();
      found.push(...(await violations('confirmación')));
      await page.getByRole('alertdialog').getByRole('button', { name: 'Cancelar' }).click();
      await choose(page, 'Editar');
      await expect(page.getByRole('textbox', { name: 'Título' })).toBeVisible();
      found.push(...(await violations('edición')));
      await page.getByRole('button', { name: 'Descartar' }).click();
      // La respuesta a «Persona» se retiene para auditar la fase de carga.
      let release = () => {};
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      // Y el reintento de «Falla», para ver dónde está el foco mientras busca.
      let retryHeld: Promise<void> | undefined;
      await page.route(/\/api\/v1\/users\/search/u, async (route) => {
        const query = new URL(route.request().url()).searchParams.get('q');
        if (query === 'Persona') await held;
        if (query === 'Falla') await retryHeld;
        const data =
          query === 'Persona'
            ? [{ id: uid(10), label: 'Técnico de ejemplo B', sublabel: null }]
            : [];
        await route.fulfill({
          status: query === 'Falla' ? 500 : 200,
          contentType: 'application/json',
          body: JSON.stringify({ data, total: data.length }),
        });
      });

      await choose(page, 'Reasignar');
      const reassign = page.getByRole('dialog', { name: 'Reasignar tarea' });
      await expect(reassign).toBeVisible();
      await expect(
        reassign.getByText('No escribas datos del cliente. Queda en el historial de la tarea.'),
      ).toBeVisible();
      const search = reassign.getByRole('combobox', { name: 'Nuevo responsable' });
      const results = { name: 'Resultados de personas' };
      // Solo con opciones hay `listbox`, y solo entonces el campo se declara expandido.
      const audit = async (phase: string, listed = false) => {
        const surface = page.getByRole(listed ? 'listbox' : 'group', results);
        await expect(surface).toBeVisible();
        await expect(page.getByRole(listed ? 'group' : 'listbox', results)).toHaveCount(0);
        await expect(search).toHaveAttribute('aria-expanded', String(listed));
        if (listed) {
          await expect(search).toHaveAttribute(
            'aria-controls',
            (await surface.getAttribute('id'))!,
          );
        } else {
          await expect(search).not.toHaveAttribute('aria-controls');
        }
        found.push(...(await violations(`reasignar, ${phase}`)));
      };
      const panel = page.getByRole('group', results);

      await expect(panel).toHaveText('Escribe al menos 2 caracteres');
      await audit('umbral');
      await search.fill('Persona');
      await expect(panel).toHaveAttribute('aria-busy', 'true');
      await audit('cargando');
      release();
      await expect(page.getByRole('option', { name: 'Técnico de ejemplo B' })).toBeVisible();
      await audit('resultados', true);
      await search.fill('Nadie');
      await expect(panel).toHaveText('Sin resultados de la búsqueda');
      await audit('vacío');
      await search.fill('Falla');
      await expect(panel.getByRole('button', { name: 'Reintentar' })).toBeVisible();
      await audit('error');
      expect(found).toEqual([]);

      // Contrato DS §3.41.1 v2.71: «Reintentar» por teclado, con un motivo ya escrito.
      const reason = reassign.getByRole('textbox', { name: 'Motivo (opcional)' });
      const retry = panel.getByRole('button', { name: 'Reintentar' });
      await reason.fill('Cambio de turno');
      await search.focus();
      await page.keyboard.press('Tab');
      await expect(retry).toBeFocused();

      let failAgain = () => {};
      retryHeld = new Promise<void>((resolve) => {
        failAgain = resolve;
      });
      await page.keyboard.press('Enter');
      await expect(panel).toHaveAttribute('aria-busy', 'true');
      await expect(search).toBeFocused();
      failAgain();
      await expect(retry).toBeFocused();

      await page.keyboard.press('Escape');
      await expect(panel).toHaveCount(0);
      await expect(search).toBeFocused();
      await expect(reassign).toBeVisible();
      await expect(reason).toHaveValue('Cambio de turno');
    });

    test(`CA-11: axe sin violaciones a 375 px en filtros, error de búsqueda, vínculos caídos y bloqueo (${theme})`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      await page.setViewportSize({ width: 375, height: 812 });
      const backend = await open(page, BASE, {
        rows: [task(1, { status: 'IN_PROGRESS', ticketId: CASE_ID })],
      });
      backend.links = {
        visit: { state: 'UNAVAILABLE' },
        executionOrder: { state: 'UNAVAILABLE' },
        supportTicket: { state: 'UNAVAILABLE' },
      };
      const card = page
        .getByRole('list', { name: 'Tareas' })
        .getByRole('button', { name: 'Revisar caja 1', exact: true });
      await expect(card).toBeVisible();
      const violations = (state: string) => axeViolations(page, theme, state);
      const found: string[] = [];

      await moreFilters(page).click();
      await expect(radio(page, 'Ordenar', 'Vencen primero')).toBeVisible();
      found.push(...(await violations('filtros')));
      await page.keyboard.press('Escape');
      await expect(filtersPanel(page)).toHaveCount(0);

      backend.searchError = { status: 503, code: 'TASK_SEARCH_HOLDER_CHECK_UNAVAILABLE' };
      await searchBox(page).fill('caja');
      await expect(page.getByText(/No pudimos comprobar los datos/u)).toBeVisible();
      found.push(...(await violations('búsqueda con error')));

      await card.click();
      await expect(linkRow(page, 'Visita')).toContainText('No pudimos consultar la visita');
      found.push(...(await violations('vínculos caídos')));

      await choose(page, 'Bloquear');
      const confirm = page.getByRole('alertdialog');
      await confirm.getByRole('button', { name: 'Bloquear' }).click();
      await expect(confirm.getByText('Escribe un motivo de 10 a 500 caracteres.')).toBeVisible();
      found.push(...(await violations('bloqueo sin motivo')));

      backend.transitionError = { status: 400 };
      await confirm.getByRole('textbox').fill('Falta el acceso al armario');
      await confirm.getByRole('button', { name: 'Bloquear' }).click();
      await expect(confirm.getByText('No pudimos bloquear la tarea')).toBeVisible();
      found.push(...(await violations('bloqueo rechazado')));

      backend.transitionError = null;
      await confirm.getByRole('button', { name: 'Bloquear' }).click();
      await expect(dialog(page).getByText(/^Motivo: /u)).toBeVisible();
      found.push(...(await violations('historial con motivo')));

      expect(found).toEqual([]);
    });
  }
});
