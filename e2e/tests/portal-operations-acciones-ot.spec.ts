import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { requirementLine, seedSession, setupMocks } from './helpers/consola-ot-fixtures';
import { mockEffectivePermissions } from './helpers/effective-permissions';
import { chooseSelectOption } from './helpers/select-option';

// MOD11 · Acciones de la orden y bandeja (spec 2027-01-01: CA-1 a CA-16).
// API simulada con estado sobre las fixtures de la consola: las rutas de este archivo se
// registran después de `setupMocks`, así que tienen prioridad. La matriz de textos por error
// (§1.1) y la de acciones por estado viven en Jest; aquí solo lo que pide navegador real.

const ORDER_ID = 'eo-acc';
const ORDER_NUMBER = 'OTE-20270101-001';
const BANDEJA = '/dashboard/operations/execution-orders';
const CONSOLA = `${BANDEJA}?queue=ALL&executionOrderId=${ORDER_ID}`;

const SUPERVISION = [
  'operations.execution_orders.read',
  'operations.execution_orders.supervise',
  'operations.tasks.read',
  'settings.read',
  'wfm.planning.read',
];
const CAMPO = [
  'operations.execution_orders.read_assigned',
  'operations.execution_orders.execute',
  'operations.tasks.read_assigned',
  'settings.read',
];

const PEOPLE = [
  {
    id: 'person-ada',
    firstName: 'Ada',
    lastName: 'Ficticia',
    email: 'ada@prueba.test',
    role: 'TECHNICIAN',
    status: 'ACTIVE',
    jobTitle: 'Técnica de campo',
    isOperationalResource: true,
  },
  {
    id: 'person-bruno',
    firstName: 'Bruno',
    lastName: 'Ficticio',
    email: 'bruno@prueba.test',
    role: 'ADMIN',
    status: 'ACTIVE',
    jobTitle: 'Coordinador',
    isOperationalResource: false,
  },
];

type Status =
  | 'CREATED'
  | 'ASSIGNED'
  | 'IN_PROGRESS'
  | 'BLOCKED'
  | 'COMPLETED'
  | 'COMPLETED_WITH_OBSERVATIONS'
  | 'CANCELLED';

interface BlockActor {
  id: string;
  displayLabel?: string;
}

/** `ExecutionOrderLastBlock` del contrato v1.10. */
interface LastBlock {
  reasonCode: string | null;
  note: string | null;
  blockedAt: string;
  blockedBy: BlockActor | null;
  resolution: {
    resolutionCode: string | null;
    note: string | null;
    resolvedAt: string;
    resolvedBy: BlockActor | null;
  } | null;
}

const ADA: BlockActor = { id: 'person-ada', displayLabel: 'Ada Ficticia' };
const BRUNO: BlockActor = { id: 'person-bruno', displayLabel: 'Bruno Ficticio' };

interface SentCommand {
  command: string;
  ifMatch: string | undefined;
  key: string | undefined;
  body: unknown;
}

interface ApiState {
  permissions: readonly string[];
  status: Status;
  annulled: boolean;
  assigneeId: string | null;
  version: number;
  /** Sustituye las acciones por estado. */
  actions?: string[];
  /** La solicitud de visita puede volver a programación (orden cerrada). */
  canReturn: boolean;
  /** La orden nació sin cita. */
  noVisit: boolean;
  lastBlock: LastBlock | null;
  /** Respuestas de error que consumen los siguientes comandos, en orden. */
  failures: Array<{ status: number; code: string; bumpVersion?: boolean }>;
  commandDelayMs: number;
  sent: SentCommand[];
  listQueries: URLSearchParams[];
  detailReads: number;
}

function apiState(partial: Partial<ApiState> = {}): ApiState {
  return {
    permissions: SUPERVISION,
    status: 'CREATED',
    annulled: false,
    assigneeId: null,
    version: 1,
    canReturn: false,
    noVisit: false,
    lastBlock: null,
    failures: [],
    commandDelayMs: 0,
    sent: [],
    listQueries: [],
    detailReads: 0,
    ...partial,
  };
}

/** Como `computeAllowedActions` de la API, para un actor que supervisa la sede o ejecuta. */
function actionsFor(state: ApiState): string[] {
  if (state.actions) return state.actions;
  if (state.permissions === CAMPO) {
    if (state.status === 'ASSIGNED') return ['START'];
    if (state.status === 'BLOCKED') return ['UNBLOCK'];
    if (state.status === 'IN_PROGRESS')
      return ['REGISTER_ACTIVITY', 'REGISTER_ITEM_USAGE', 'REGISTER_EVIDENCE', 'BLOCK', 'CLOSE'];
    return [];
  }
  if (state.status === 'CANCELLED') return [];
  if (state.status === 'COMPLETED_WITH_OBSERVATIONS') {
    return state.canReturn ? ['CREATE_FOLLOW_UP'] : [];
  }
  if (state.status === 'CREATED') return ['ASSIGN', 'ANNUL'];
  if (state.status === 'ASSIGNED') return ['REASSIGN', 'ANNUL'];
  if (state.status === 'BLOCKED') return ['UNBLOCK_SUPERVISED', 'REASSIGN', 'ANNUL'];
  return ['ANNUL'];
}

function assigneeOf(state: ApiState) {
  const person = PEOPLE.find((entry) => entry.id === state.assigneeId);
  return person
    ? {
        type: 'TECHNICIAN',
        id: person.id,
        displayLabel: `${person.firstName} ${person.lastName}`,
      }
    : undefined;
}

const WINDOW = { startAt: '2027-01-05T14:00:00.000Z', endAt: '2027-01-05T16:00:00.000Z' };

function row(id: string, number: string, status: string, result: string | null = null) {
  return {
    id,
    number,
    status,
    result,
    annulled: false,
    workType: 'INSTALLATION',
    schedule: { eventId: `event-${id}`, window: WINDOW },
    customerDisplayLabel: 'Cliente de prueba',
    municipality: 'Bogotá',
    ticketId: null,
    taskId: null,
    visitRequestId: null,
    createdAt: '2027-01-01T12:00:00.000Z',
    updatedAt: '2027-01-01T12:00:00.000Z',
  };
}

function detailOf(state: ApiState) {
  const requirements = [
    {
      key: 'work-photo',
      label: 'Evidencia fotográfica',
      required: true,
      kind: 'EVIDENCE',
      evidenceType: 'PHOTO',
    },
  ];
  return {
    ...row(ORDER_ID, ORDER_NUMBER, state.status),
    ...(state.noVisit ? { schedule: { eventId: null, window: null } } : {}),
    lastBlock: state.lastBlock,
    annulled: state.annulled,
    version: state.version,
    assignee: assigneeOf(state),
    template: { id: 'tpl', key: 'INSTALACION', version: 1, label: 'Instalación', requirements },
    site: { id: 'site-1', label: 'Sitio de prueba' },
    completion: {
      progress: 0,
      completed: 0,
      total: 1,
      requirements: [
        {
          requirementId: 'work-photo',
          label: 'Evidencia fotográfica',
          kind: 'EVIDENCE',
          satisfied: false,
        },
      ],
    },
    syncState: 'IN_SYNC',
    inventoryReconciliation: 'NOT_REQUIRED',
    allowedActions: actionsFor(state),
  };
}

function meta(total: number, limit = 20) {
  const totalPages = Math.max(1, Math.ceil(total / limit));
  return {
    nextCursor: null,
    total,
    totalIsEstimate: false,
    page: 1,
    limit,
    totalPages,
    hasMore: totalPages > 1,
    mode: 'page',
    capabilities: { randomAccess: true, sortableFields: [] },
    sort: null,
  };
}

async function openApi(
  page: Page,
  state: ApiState,
  options: {
    rows?: Array<ReturnType<typeof row>>;
    total?: number;
    /** Filas de la cola «Atrasadas», en el orden en que las devuelve la API. */
    overdue?: Array<ReturnType<typeof row>>;
    counts?: Partial<Record<string, number>>;
  } = {},
) {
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
    route.fulfill(json({ data: [{ id: 'site-1', name: 'Sede de prueba' }], meta: meta(1, 100) })),
  );
  await page.route(/\/api\/v1\/wfm\/eligible-assignees(\?.*)?$/, (route) =>
    route.fulfill(json(PEOPLE)),
  );
  await page.route(/\/api\/v1\/tasks\/execution-orders(\?.*)?$/, async (route) => {
    const query = new URL(route.request().url()).searchParams;
    state.listQueries.push(query);
    const limit = Number(query.get('limit') ?? '20');
    const overdue = options.overdue ?? [];
    // La bandeja nunca lista anuladas.
    const own = state.annulled
      ? []
      : [{ ...row(ORDER_ID, ORDER_NUMBER, state.status), assignee: assigneeOf(state) }];
    const rows = options.rows ?? own;
    const data = query.get('queue') === 'OVERDUE' ? overdue : rows;
    const total =
      query.get('queue') === 'OVERDUE' ? overdue.length : (options.total ?? data.length);
    const all = options.total ?? rows.length;
    const unassigned = state.assigneeId ? 0 : 1;
    await route.fulfill(
      json({
        data,
        meta: meta(total, limit),
        queueCounts: {
          ALL: all,
          ACTIVE: all,
          TO_SCHEDULE: 0,
          UNASSIGNED: unassigned,
          TODAY: 0,
          MINE: 0,
          OVERDUE: overdue.length,
          ...options.counts,
        },
      }),
    );
  });
  await page.route(/\/api\/v1\/tasks\/execution-orders\/eo-acc(\?.*)?$/, async (route) => {
    state.detailReads += 1;
    await route.fulfill(json(detailOf(state)));
  });
  await page.route(
    /\/api\/v1\/tasks\/execution-orders\/eo-acc\/(assign|block|unblock|unblock-supervised|annul|follow-ups|close)$/,
    async (route) => {
      const request = route.request();
      const command = new URL(request.url()).pathname.split('/').pop() ?? '';
      const body = request.postDataJSON() as {
        assigneeId?: string;
        reasonCode?: string;
        resolutionCode?: string;
        note?: string;
      };
      state.sent.push({
        command,
        ifMatch: request.headers()['if-match'],
        key: request.headers()['idempotency-key'],
        body,
      });
      if (state.commandDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, state.commandDelayMs));
      }
      const failure = state.failures.shift();
      if (failure) {
        if (failure.bumpVersion) state.version += 4;
        await route.fulfill(
          json({ code: failure.code, message: 'Error simulado' }, failure.status),
        );
        return;
      }
      const actor = state.assigneeId === ADA.id ? ADA : BRUNO;
      if (command === 'assign') {
        state.assigneeId = body.assigneeId ?? null;
        // Reasignar una bloqueada la deja bloqueada (C5).
        if (state.status !== 'BLOCKED') state.status = 'ASSIGNED';
      }
      if (command === 'block') {
        state.status = 'BLOCKED';
        state.lastBlock = {
          reasonCode: body.reasonCode ?? null,
          note: body.note ?? null,
          blockedAt: '2027-01-05T14:30:00.000Z',
          blockedBy: actor,
          resolution: null,
        };
      }
      if (command === 'unblock' || command === 'unblock-supervised') {
        state.status = 'IN_PROGRESS';
        if (state.lastBlock) {
          state.lastBlock = {
            ...state.lastBlock,
            resolution: {
              resolutionCode: body.resolutionCode ?? null,
              note: body.note ?? null,
              resolvedAt: '2027-01-05T15:10:00.000Z',
              resolvedBy: command === 'unblock' ? actor : BRUNO,
            },
          };
        }
      }
      if (command === 'annul') {
        state.status = 'CANCELLED';
        state.annulled = true;
      }
      if (command === 'close') state.status = 'COMPLETED';
      if (command === 'follow-ups') {
        state.canReturn = false;
        await route.fulfill(
          json(
            { intentId: 'intent-1', resourceRef: ORDER_ID, status: 'ACCEPTED', version: 1 },
            201,
          ),
        );
        return;
      }
      state.version += 1;
      await route.fulfill(json({ id: ORDER_ID, status: state.status, version: state.version }));
    },
  );
}

const consola = (page: Page) => page.getByRole('dialog', { name: ORDER_NUMBER });
const ANULAR_TITULO = `¿Anular la orden ${ORDER_NUMBER}?`;
const DEVOLVER_TITULO = '¿Devolver la visita a programación?';
const anular = (page: Page) => page.getByRole('alertdialog', { name: ANULAR_TITULO });
const devolver = (page: Page) => page.getByRole('alertdialog', { name: DEVOLVER_TITULO });
const ultimoBloqueo = (page: Page) => consola(page).getByRole('region', { name: 'Último bloqueo' });

async function openAnnul(page: Page) {
  await siguientePaso(page).getByRole('button', { name: 'Más acciones' }).click();
  await page.getByRole('menuitem', { name: 'Anular orden' }).click();
  await expect(anular(page)).toBeVisible();
  return anular(page);
}

async function openFollowUp(page: Page) {
  await siguientePaso(page).getByRole('button', { name: 'Devolver a programación' }).click();
  await expect(devolver(page)).toBeVisible();
  return devolver(page);
}
const dialogo = (page: Page, name: string) => page.getByRole('dialog', { name, exact: true });
const siguientePaso = (page: Page) => consola(page).getByRole('region', { name: 'Siguiente paso' });
const anuncio = (page: Page, text: string) =>
  consola(page).getByRole('status').filter({ hasText: text });

/** El foco queda dentro de la consola y nunca en `body` (CA-6). */
async function expectFocusInsideConsole(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(() => {
        const active = document.activeElement;
        return active !== null && active !== document.body && !!active.closest('[role="dialog"]');
      }),
    )
    .toBe(true);
}

/** Tab hasta que `target` tenga el foco; falla si no se alcanza. */
async function tabTo(page: Page, target: Locator) {
  for (let step = 0; step < 40; step += 1) {
    if (await target.evaluate((element) => element === document.activeElement)) return;
    await page.keyboard.press('Tab');
  }
  await expect(target).toBeFocused();
}

test.describe('Acciones de la orden (HTTP simulado)', () => {
  test('supervisión sin users.read asigna y reasigna solo con teclado: una petición, cabeceras, foco y conteos', async ({
    page,
  }) => {
    const state = apiState({ commandDelayMs: 400 });
    await openApi(page, state);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(CONSOLA);

    const trigger = siguientePaso(page).getByRole('button', { name: 'Asignar responsable' });
    // «Anular orden» va dentro del menú; asignar sigue siendo la principal.
    await expect(siguientePaso(page).getByRole('button')).toHaveText([
      'Asignar responsable',
      'Más acciones',
    ]);
    await trigger.focus();
    await page.keyboard.press('Enter');
    const assign = dialogo(page, 'Asignar responsable');
    await expect(assign).toBeVisible();
    await expect
      .poll(() => assign.evaluate((element) => element.contains(document.activeElement)))
      .toBe(true);

    // Escape cierra y devuelve el foco al disparador.
    await page.keyboard.press('Escape');
    await expect(assign).toHaveCount(0);
    await expect(trigger).toBeFocused();

    await page.keyboard.press('Enter');
    const person = assign.getByRole('combobox', { name: 'Persona' });
    await expect(person).toContainText('Selecciona una persona');
    await tabTo(page, person);
    await page.keyboard.press('Enter');
    await expect(
      page.getByRole('option', { name: 'Ada Ficticia · Técnica de campo' }),
    ).toBeVisible();
    // La lista abre con la primera persona activa.
    await page.keyboard.press('Enter');
    await expect(person).toContainText('Ada Ficticia');
    const confirm = assign.getByRole('button', { name: 'Asignar', exact: true });
    await tabTo(page, confirm);
    const readsBefore = state.listQueries.length;
    await page.keyboard.press('Enter');

    // Enviando: confirmar ocupado, «Cancelar» deshabilitado y el campo fijo.
    await expect(assign.getByRole('button', { name: 'Cancelar' })).toBeDisabled();
    await page.keyboard.press('Enter');

    await expect(assign).toHaveCount(0);
    await expect(anuncio(page, 'Responsable asignado.')).toBeVisible();
    await expectFocusInsideConsole(page);
    expect(state.sent).toHaveLength(1);
    expect(state.sent[0]).toMatchObject({
      command: 'assign',
      ifMatch: '1',
      body: { assigneeType: 'TECHNICIAN', assigneeId: 'person-ada' },
    });
    expect(state.sent[0]?.key).toMatch(/^[0-9a-f-]{36}$/);
    // CA-6: detalle, bandeja y conteos releídos.
    await expect.poll(() => state.listQueries.length).toBeGreaterThan(readsBefore);
    await expect(consola(page).getByText('Ada Ficticia', { exact: true })).toBeVisible();

    // Reasignar: la persona actual no se ofrece y el motivo viaja.
    await siguientePaso(page).getByRole('button', { name: 'Reasignar responsable' }).click();
    const reassign = dialogo(page, 'Reasignar responsable');
    await reassign.getByRole('combobox', { name: 'Persona' }).click();
    await expect(page.getByRole('option', { name: /Bruno Ficticio/ })).toBeVisible();
    await expect(page.getByRole('option', { name: /Ada Ficticia/ })).toHaveCount(0);
    await page.getByRole('option', { name: /Bruno Ficticio/ }).click();
    await reassign.getByRole('textbox', { name: /Motivo \(opcional\)/ }).fill('Cambio de turno');
    await reassign.getByRole('button', { name: 'Reasignar', exact: true }).dblclick();

    await expect(anuncio(page, 'Responsable cambiado.')).toBeVisible();
    await expectFocusInsideConsole(page);
    expect(state.sent).toHaveLength(2);
    expect(state.sent[1]).toMatchObject({
      command: 'assign',
      ifMatch: '2',
      body: { assigneeType: 'TECHNICIAN', assigneeId: 'person-bruno', reason: 'Cambio de turno' },
    });
    expect(state.sent[1]?.key).not.toBe(state.sent[0]?.key);
    // CA-8: una orden viva no ofrece seguimiento ni devolución a programación.
    await expect(page.getByRole('button', { name: /seguimiento|devolver/i })).toHaveCount(0);

    await consola(page)
      .getByRole('button', { name: `Cerrar detalle de ${ORDER_NUMBER}` })
      .click();
    await expect(page.getByRole('button', { name: /^Sin asignar\s*0$/ })).toBeVisible();
    await expect(page.getByRole('row', { name: new RegExp(ORDER_NUMBER) })).toContainText(
      'Bruno Ficticio',
    );
  });

  for (const status of ['CREATED', 'ASSIGNED'] as const) {
    test(`sin wfm.planning.read en ${status} se explica el motivo y no hay botón de asignar`, async ({
      page,
    }) => {
      const state = apiState({
        permissions: SUPERVISION.filter((permission) => permission !== 'wfm.planning.read'),
        status,
        assigneeId: status === 'ASSIGNED' ? 'person-ada' : null,
      });
      await openApi(page, state);
      await page.goto(CONSOLA);

      await expect(siguientePaso(page)).toContainText(
        'Para asignar desde aquí necesitas acceso a la planificación de la agenda. Pídelo a quien administra los accesos.',
      );
      // Queda solo el menú con «Anular orden»; asignar y reasignar no salen.
      await expect(siguientePaso(page).getByRole('button')).toHaveText(['Más acciones']);
    });
  }

  test('quien ejecuta bloquea y desbloquea la misma orden', async ({ page }) => {
    const state = apiState({ permissions: CAMPO, status: 'IN_PROGRESS', assigneeId: 'person-ada' });
    await openApi(page, state);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(CONSOLA);

    await siguientePaso(page).getByRole('button', { name: 'Reportar bloqueo' }).click();
    const block = dialogo(page, 'Reportar bloqueo');
    await expect(block.getByRole('textbox', { name: 'Nota (opcional)' })).toBeVisible();
    await expect(block.getByRole('button', { name: 'Bloquear orden' })).toBeDisabled();
    await chooseSelectOption(page, block, 'Motivo', 'Falta material o equipo');
    const readsBefore = state.listQueries.length;
    await block.getByRole('button', { name: 'Bloquear orden' }).click();

    await expect(anuncio(page, 'Orden bloqueada.')).toBeVisible();
    // CA-6: la bandeja y los conteos se releen.
    await expect.poll(() => state.listQueries.length).toBeGreaterThan(readsBefore);
    await expect(siguientePaso(page)).toContainText('Orden bloqueada');
    await expect(siguientePaso(page)).toContainText(
      'Desbloquéala cuando puedas continuar. Si necesitas ayuda, contacta a supervisión.',
    );
    await expectFocusInsideConsole(page);
    // «Estado no disponible» del aprovisionamiento queda fuera de la spec.
    await expect(consola(page).getByText(/(Bloqueo|Desbloqueo) no disponible/)).toHaveCount(0);

    await siguientePaso(page).getByRole('button', { name: 'Desbloquear orden' }).click();
    const unblock = dialogo(page, 'Desbloquear orden');
    await chooseSelectOption(page, unblock, 'Solución', 'Llegó el material, el equipo o el apoyo');
    await unblock.getByRole('button', { name: 'Desbloquear', exact: true }).click();

    await expect(anuncio(page, 'Orden desbloqueada.')).toBeVisible();
    await expect(
      siguientePaso(page).getByRole('button', { name: 'Reportar bloqueo' }),
    ).toBeVisible();
    await expectFocusInsideConsole(page);
    expect(state.sent.map(({ command, ifMatch, body }) => ({ command, ifMatch, body }))).toEqual([
      { command: 'block', ifMatch: '1', body: { reasonCode: 'MISSING_MATERIAL' } },
      { command: 'unblock', ifMatch: '2', body: { resolutionCode: 'RESOURCE_AVAILABLE' } },
    ]);
    expect(new Set(state.sent.map((entry) => entry.key)).size).toBe(2);
  });

  test('VERSION_CONFLICT conserva lo escrito, relee y permite reintentar; un fallo de red repite la clave', async ({
    page,
  }) => {
    const state = apiState({
      status: 'ASSIGNED',
      assigneeId: 'person-ada',
      failures: [
        { status: 503, code: 'UNAVAILABLE' },
        { status: 409, code: 'VERSION_CONFLICT', bumpVersion: true },
      ],
    });
    await openApi(page, state);
    await page.goto(CONSOLA);

    await siguientePaso(page).getByRole('button', { name: 'Reasignar responsable' }).click();
    const dialog = dialogo(page, 'Reasignar responsable');
    await chooseSelectOption(page, dialog, 'Persona', 'Bruno Ficticio · Coordinador');
    const reason = dialog.getByRole('textbox', { name: /Motivo \(opcional\)/ });
    await reason.fill('Cambio de turno');
    const confirm = dialog.getByRole('button', { name: 'Reasignar', exact: true });

    await confirm.click();
    await expect(dialog.getByRole('alert')).toHaveText(
      'No pudimos guardar el cambio. Lo que escribiste sigue aquí: inténtalo de nuevo.',
    );
    const readsBefore = state.detailReads;
    await confirm.click();
    await expect(dialog.getByRole('alert')).toHaveText(
      'La orden cambió mientras trabajabas. Ya cargamos la versión actual: revisa y vuelve a confirmar.',
    );
    expect(state.detailReads).toBeGreaterThan(readsBefore);
    await expect(reason).toHaveValue('Cambio de turno');
    await expect(dialog.getByRole('combobox', { name: 'Persona' })).toContainText('Bruno Ficticio');
    await expect(dialog).not.toContainText('VERSION_CONFLICT');

    await confirm.click();
    await expect(dialog).toHaveCount(0);
    await expect(anuncio(page, 'Responsable cambiado.')).toBeVisible();
    expect(state.sent.map((entry) => entry.ifMatch)).toEqual(['1', '1', '5']);
    expect(state.sent[1]?.key).toBe(state.sent[0]?.key);
    expect(state.sent[2]?.key).not.toBe(state.sent[1]?.key);
  });

  // Dos secundarias a la vez no las publica la API; se fuerzan para recorrer el menú.
  const withMenu = () =>
    apiState({
      status: 'ASSIGNED',
      assigneeId: 'person-ada',
      actions: ['START', 'REASSIGN', 'BLOCK'],
    });

  test('con dos secundarias, «Más acciones» abre el diálogo con teclado y el foco vuelve a su botón', async ({
    page,
  }) => {
    await openApi(page, withMenu());
    await page.goto(CONSOLA);

    await expect(siguientePaso(page).getByRole('button')).toHaveText([
      'Iniciar ejecución',
      'Más acciones',
    ]);
    const more = siguientePaso(page).getByRole('button', { name: 'Más acciones' });
    await more.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('menuitem')).toHaveText([
      'Reasignar responsable',
      'Reportar bloqueo',
    ]);
    // La primitive abre con Enter sin mover el foco; las flechas entran y recorren el menú.
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('menuitem').first()).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('menuitem').nth(1)).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(dialogo(page, 'Reportar bloqueo')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialogo(page, 'Reportar bloqueo')).toHaveCount(0);
    await expect(more).toBeFocused();
  });

  test('Escape con «Más acciones» abierto cierra solo el menú y el foco vuelve a su botón', async ({
    page,
  }) => {
    await openApi(page, apiState({ status: 'ASSIGNED', assigneeId: 'person-ada' }));
    await page.goto(CONSOLA);

    const more = siguientePaso(page).getByRole('button', { name: 'Más acciones' });
    // Sin entrar al menú (abierto con Enter) y con el foco en un ítem.
    for (const enter of [false, true]) {
      await more.focus();
      await page.keyboard.press('Enter');
      await expect(page.getByRole('menu')).toBeVisible();
      if (enter) {
        await page.keyboard.press('ArrowDown');
        await expect(page.getByRole('menuitem').first()).toBeFocused();
      }
      await page.keyboard.press('Escape');
      await expect(page.getByRole('menu')).toHaveCount(0);
      await expect(consola(page)).toBeVisible();
      await expect(more).toBeFocused();
      await expect(page).toHaveURL(/executionOrderId=/);
    }
    // Sin menú, Escape vuelve a ser de la consola.
    await page.keyboard.press('Escape');
    await expect(consola(page)).toHaveCount(0);
  });

  test('Escape en un diálogo abierto desde el menú cierra solo el diálogo', async ({ page }) => {
    await openApi(page, apiState({ status: 'ASSIGNED', assigneeId: 'person-ada' }));
    await page.goto(CONSOLA);

    const more = siguientePaso(page).getByRole('button', { name: 'Más acciones' });
    await more.focus();
    await page.keyboard.press('Enter');
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('menuitem', { name: 'Anular orden' })).toBeFocused();
    await page.keyboard.press('Enter');
    const dialog = anular(page);
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('textbox', { name: 'Motivo' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(consola(page)).toBeVisible();
    await expect(more).toBeFocused();
  });

  test('Escape en el menú de usuario, fuera de la consola, lo cierra y devuelve el foco', async ({
    page,
  }) => {
    await openApi(page, apiState());
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${BANDEJA}?queue=ALL`);
    await expect(page.getByRole('button', { name: ORDER_NUMBER, exact: true })).toBeVisible();

    const user = page.getByRole('button', { name: 'Menú de usuario' });
    await user.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('menu')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu')).toHaveCount(0);
    await expect(user).toBeFocused();
    await expect(page).toHaveURL(/queue=ALL/);
  });

  test('Escape con la lista de personas abierta cierra solo la lista y conserva lo escrito', async ({
    page,
  }) => {
    await openApi(page, apiState({ status: 'ASSIGNED', assigneeId: 'person-ada' }));
    await page.goto(CONSOLA);

    await siguientePaso(page).getByRole('button', { name: 'Reasignar responsable' }).click();
    const dialog = dialogo(page, 'Reasignar responsable');
    const reason = dialog.getByRole('textbox', { name: /Motivo \(opcional\)/ });
    await reason.fill('Cambio de turno');
    const person = dialog.getByRole('combobox', { name: 'Persona' });
    await expect(person).toContainText('Selecciona una persona');
    await person.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('listbox')).toBeVisible();
    await page.keyboard.press('Escape');

    await expect(page.getByRole('listbox')).toHaveCount(0);
    await expect(dialog).toBeVisible();
    await expect(reason).toHaveValue('Cambio de turno');
    await expect(person).toBeFocused();
  });

  test('una anulada abierta por enlace dice «Anulada», sin cierre ni acciones', async ({
    page,
  }) => {
    const state = apiState({ status: 'CANCELLED', annulled: true, actions: [] });
    await openApi(page, state);
    await page.goto(CONSOLA);

    const summary = consola(page).getByRole('region', { name: 'Resumen de la orden de trabajo' });
    await expect(summary.getByText('Anulada', { exact: true })).toBeVisible();
    await expect(consola(page)).toContainText(
      'Orden anulada porque no debió existir. Solo puedes consultarla.',
    );
    await expect(consola(page).getByText('Cancelada', { exact: true })).toHaveCount(0);
    await expect(siguientePaso(page)).toHaveCount(0);
    await expect(consola(page).getByRole('region', { name: 'Cierre' })).toHaveCount(0);
    await expect(consola(page)).toHaveAccessibleDescription('Instalación');
    await expect(consola(page)).not.toContainText('registra el trabajo realizado');
  });
});

// ─── Entrega B: anular (CA-14) ──────────────────────────────────────────────

const MOTIVO = 'Orden creada por error al agendar';

test.describe('Anular la orden (HTTP simulado)', () => {
  test('supervisión anula desde «Más acciones»: motivo de 10 a 500, una petición y queda Anulada', async ({
    page,
  }) => {
    const state = apiState({ status: 'ASSIGNED', assigneeId: 'person-ada', commandDelayMs: 400 });
    await openApi(page, state);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(CONSOLA);

    // «Anular orden» no es un botón a la vista: solo está dentro del menú.
    await expect(siguientePaso(page).getByRole('button')).toHaveText([
      'Reasignar responsable',
      'Más acciones',
    ]);
    const dialog = await openAnnul(page);
    await expect(dialog).toContainText(
      'Úsalo solo si esta orden no debió existir. No es cancelar la visita: una cancelación cuenta como trabajo que no se hará. No se puede deshacer.',
    );
    await expect(dialog).toContainText(
      'Si la visita sigue abierta, se cancela y su solicitud vuelve a quedar por programar.',
    );
    await expect(dialog).toContainText('El material ya registrado no vuelve solo al inventario.');
    await expect(dialog).toContainText(
      'No escribas nombres, documentos, teléfonos ni direcciones de clientes.',
    );
    const reason = dialog.getByRole('textbox', { name: 'Motivo' });
    await expect(reason).toBeFocused();
    await expect(reason).toHaveAttribute('maxlength', '500');
    const confirm = dialog.getByRole('button', { name: 'Anular orden' });

    // Nueve caracteres útiles no bastan: error en el campo y nada se envía.
    await reason.fill('   123456789   ');
    await confirm.click();
    await expect(dialog).toContainText('Escribe un motivo de 10 a 500 caracteres.');
    await expect(reason).toBeFocused();
    expect(state.sent).toHaveLength(0);

    await reason.fill(`  ${MOTIVO}  `);
    const readsBefore = state.listQueries.length;
    await confirm.dblclick();
    await expect(dialog.getByRole('button', { name: 'Cancelar' })).toBeDisabled();

    await expect(dialog).toHaveCount(0);
    await expect(anuncio(page, 'Orden anulada.')).toBeVisible();
    expect(state.sent).toHaveLength(1);
    expect(state.sent[0]).toMatchObject({ command: 'annul', ifMatch: '1' });
    expect(state.sent[0]?.body).toEqual({ reason: MOTIVO });
    expect(state.sent[0]?.key).toMatch(/^[0-9a-f-]{36}$/);

    const summary = consola(page).getByRole('region', { name: 'Resumen de la orden de trabajo' });
    await expect(summary.getByText('Anulada', { exact: true })).toBeVisible();
    await expect(consola(page)).toContainText(
      'Orden anulada porque no debió existir. Solo puedes consultarla.',
    );
    await expect(siguientePaso(page)).toHaveCount(0);
    await expect(consola(page).getByRole('region', { name: 'Cierre' })).toHaveCount(0);
    await expectFocusInsideConsole(page);
    // La bandeja se relee y la anulada deja de salir.
    await expect.poll(() => state.listQueries.length).toBeGreaterThan(readsBefore);
    await consola(page)
      .getByRole('button', { name: `Cerrar detalle de ${ORDER_NUMBER}` })
      .click();
    await expect(page.getByRole('button', { name: ORDER_NUMBER, exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^Todas\s*0$/ })).toBeVisible();
  });

  test('sin visita vinculada el diálogo no habla de la visita', async ({ page }) => {
    await openApi(page, apiState({ noVisit: true }));
    await page.goto(CONSOLA);

    const dialog = await openAnnul(page);
    await expect(dialog).toContainText('El material ya registrado no vuelve solo al inventario.');
    await expect(dialog).not.toContainText('Si la visita sigue abierta');
  });

  const sinBoton: Array<[string, () => ApiState]> = [
    ['quien ejecuta, Asignada', () => campo('ASSIGNED')()],
    ['quien ejecuta, En progreso', () => campo('IN_PROGRESS')()],
    ['quien ejecuta, Bloqueada', () => campo('BLOCKED')()],
    ['supervisión de otra sede', () => apiState({ status: 'ASSIGNED', actions: [] })],
    [
      'orden cerrada, aunque llegara ANNUL',
      () => apiState({ status: 'COMPLETED_WITH_OBSERVATIONS', actions: ['ANNUL'] }),
    ],
    ['orden anulada', () => apiState({ status: 'CANCELLED', annulled: true })],
  ];
  for (const [name, build] of sinBoton) {
    test(`no ofrece «Anular orden» a ${name}`, async ({ page }) => {
      await openApi(page, build());
      await page.goto(CONSOLA);
      await openConsole(page);

      await expect(consola(page).getByRole('button', { name: 'Anular orden' })).toHaveCount(0);
      await expect(consola(page).getByRole('button', { name: 'Más acciones' })).toHaveCount(0);
    });
  }

  const rechazos = [
    {
      code: 'EXECUTION_ORDER_STATUS_NOT_ALLOWED',
      status: 409,
      text: 'La orden cambió y esta acción ya no está disponible.',
    },
    {
      code: 'TERMINAL_EXECUTION_ORDER',
      status: 409,
      text: 'La orden ya está cerrada y no admite cambios.',
    },
    {
      code: 'FORBIDDEN',
      status: 403,
      text: 'Ya no tienes permiso para hacer este cambio. Pídelo a quien administra los accesos.',
    },
  ];
  for (const { code, status, text } of rechazos) {
    test(`${code}: dice qué pasó, deja solo «Cerrar» y el motivo a la vista`, async ({ page }) => {
      const state = apiState({ status: 'ASSIGNED', failures: [{ status, code }] });
      await openApi(page, state);
      await page.goto(CONSOLA);

      const annul = await openAnnul(page);
      await annul.getByRole('textbox', { name: 'Motivo' }).fill(MOTIVO);
      await annul.getByRole('button', { name: 'Anular orden' }).click();

      // Sin acción posible la confirmación pasa a ser un diálogo con solo «Cerrar».
      const dialog = dialogo(page, ANULAR_TITULO);
      await expect(dialog.getByRole('alert')).toHaveText(text);
      await expect(dialog.getByRole('textbox', { name: 'Motivo' })).toHaveValue(MOTIVO);
      await expect(dialog.getByRole('button', { name: 'Anular orden' })).toHaveCount(0);
      await expect(dialog).not.toContainText(code);
      await dialog.getByRole('button', { name: 'Cerrar', exact: true }).click();
      await expect(dialog).toHaveCount(0);
      await expect(consola(page)).toBeVisible();
      await expectFocusInsideConsole(page);
      expect(state.sent).toHaveLength(1);
    });
  }

  test('con conflicto de versión conserva el motivo y reintenta sobre la versión nueva', async ({
    page,
  }) => {
    const state = apiState({
      status: 'ASSIGNED',
      failures: [{ status: 409, code: 'VERSION_CONFLICT', bumpVersion: true }],
    });
    await openApi(page, state);
    await page.goto(CONSOLA);

    const dialog = await openAnnul(page);
    const reason = dialog.getByRole('textbox', { name: 'Motivo' });
    await reason.fill(MOTIVO);
    await dialog.getByRole('button', { name: 'Anular orden' }).click();
    await expect(dialog).toContainText(
      'La orden cambió mientras trabajabas. Ya cargamos la versión actual: revisa y vuelve a confirmar.',
    );
    await expect(reason).toHaveValue(MOTIVO);
    await expect(dialog).not.toContainText('VERSION_CONFLICT');

    await dialog.getByRole('button', { name: 'Anular orden' }).click();
    await expect(anuncio(page, 'Orden anulada.')).toBeVisible();
    expect(state.sent.map((entry) => entry.ifMatch)).toEqual(['1', '5']);
    expect(state.sent[1]?.key).not.toBe(state.sent[0]?.key);
  });

  test('sin conexión conserva el motivo, lo dice y no envía nada', async ({ page, context }) => {
    const state = apiState({ status: 'ASSIGNED' });
    await openApi(page, state);
    await page.goto(CONSOLA);

    const dialog = await openAnnul(page);
    const reason = dialog.getByRole('textbox', { name: 'Motivo' });
    await reason.fill(MOTIVO);
    await context.setOffline(true);
    await expect(dialog).toContainText('Sin conexión; vuelve a intentar cuando recuperes la red.');
    await dialog.getByRole('button', { name: 'Anular orden' }).click();
    await expect(dialog).toBeVisible();
    await expect(reason).toHaveValue(MOTIVO);
    expect(state.sent).toHaveLength(0);
    await context.setOffline(false);
  });
});

// ─── Entrega B: devolver a programación ─────────────────────────────────────

const cerrada = (partial: Partial<ApiState> = {}) =>
  apiState({
    status: 'COMPLETED_WITH_OBSERVATIONS',
    assigneeId: 'person-ada',
    canReturn: true,
    ...partial,
  });

test.describe('Devolver a programación (HTTP simulado)', () => {
  test('una orden cerrada con la acción devuelve la visita y sigue cerrada', async ({ page }) => {
    const state = cerrada();
    await openApi(page, state);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(CONSOLA);

    await expect(siguientePaso(page).getByRole('button')).toHaveText(['Devolver a programación']);
    const dialog = await openFollowUp(page);
    await expect(dialog).toContainText(
      'La orden sigue cerrada como está. La solicitud de visita vuelve a la lista por reprogramar y, al agendarla, se crea una orden nueva.',
    );
    await dialog.getByRole('button', { name: 'Devolver a programación' }).click();

    await expect(dialog).toHaveCount(0);
    await expect(anuncio(page, 'Visita devuelta a programación.')).toBeVisible();
    expect(state.sent).toHaveLength(1);
    expect(state.sent[0]).toMatchObject({ command: 'follow-ups' });
    expect(state.sent[0]?.ifMatch).toBeUndefined();
    expect(state.sent[0]?.key).toMatch(/^[0-9a-f-]{36}$/);
    expect(state.sent[0]?.body).toEqual({ reasonCode: 'RETURN_TO_SCHEDULING' });
    await expect(
      consola(page).getByRole('button', { name: 'Devolver a programación' }),
    ).toHaveCount(0);
    const summary = consola(page).getByRole('region', { name: 'Resumen de la orden de trabajo' });
    await expect(summary.getByText('Ejecutada con observaciones', { exact: true })).toBeVisible();
    await expectFocusInsideConsole(page);
  });

  test('FOLLOW_UP_NOT_ALLOWED dice que ya no está disponible y deja solo «Cerrar»', async ({
    page,
  }) => {
    const state = cerrada({ failures: [{ status: 409, code: 'FOLLOW_UP_NOT_ALLOWED' }] });
    await openApi(page, state);
    await page.goto(CONSOLA);

    const confirmDialog = await openFollowUp(page);
    const readsBefore = state.detailReads;
    await confirmDialog.getByRole('button', { name: 'Devolver a programación' }).click();

    const dialog = dialogo(page, DEVOLVER_TITULO);
    await expect(dialog.getByRole('alert')).toHaveText(
      'La orden cambió y esta acción ya no está disponible.',
    );
    await expect(dialog).not.toContainText('FOLLOW_UP_NOT_ALLOWED');
    await expect(dialog.getByRole('button', { name: 'Devolver a programación' })).toHaveCount(0);
    expect(state.detailReads).toBeGreaterThan(readsBefore);
    await dialog.getByRole('button', { name: 'Cerrar', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expectFocusInsideConsole(page);
  });

  test('una cerrada sin la acción no ofrece devolverla', async ({ page }) => {
    await openApi(page, cerrada({ canReturn: false }));
    await page.goto(CONSOLA);
    await openConsole(page);

    await expect(consola(page).getByRole('button', { name: /devolver/i })).toHaveCount(0);
    await expect(siguientePaso(page)).toHaveCount(0);
  });
});

// ─── Entrega B: bloquear, desbloquear y último bloqueo (CA-15) ──────────────

const NOTA = 'Portería sin llaves del cuarto de equipos';
const NOTA_SOLUCION = 'Se coordinó un ingreso alterno';

test.describe('Bloqueo y último bloqueo (HTTP simulado)', () => {
  test('«Otro motivo» y «Otra solución» exigen nota, y la consola muestra ambas', async ({
    page,
  }) => {
    const state = apiState({ permissions: CAMPO, status: 'IN_PROGRESS', assigneeId: 'person-ada' });
    await openApi(page, state);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(CONSOLA);
    await openConsole(page);
    await expect(ultimoBloqueo(page)).toHaveCount(0);

    await siguientePaso(page).getByRole('button', { name: 'Reportar bloqueo' }).click();
    const block = dialogo(page, 'Reportar bloqueo');
    await chooseSelectOption(page, block, 'Motivo', 'Otro motivo');
    const confirm = block.getByRole('button', { name: 'Bloquear orden' });
    await expect(confirm).toBeDisabled();
    await block.getByRole('textbox', { name: 'Nota', exact: true }).fill(NOTA);
    await confirm.click();

    await expect(anuncio(page, 'Orden bloqueada.')).toBeVisible();
    await expect(ultimoBloqueo(page).getByRole('definition')).toHaveText([
      'Otro motivo',
      NOTA,
      /2027.*· Ada Ficticia$/,
    ]);

    await siguientePaso(page).getByRole('button', { name: 'Desbloquear orden' }).click();
    const unblock = dialogo(page, 'Desbloquear orden');
    await chooseSelectOption(page, unblock, 'Solución', 'Otra solución');
    const release = unblock.getByRole('button', { name: 'Desbloquear', exact: true });
    await expect(release).toBeDisabled();
    await unblock.getByRole('textbox', { name: 'Nota', exact: true }).fill(NOTA_SOLUCION);
    await release.click();

    await expect(anuncio(page, 'Orden desbloqueada.')).toBeVisible();
    await expect(ultimoBloqueo(page).getByRole('term')).toHaveText([
      'Motivo',
      'Nota',
      'Bloqueada',
      'Solución',
      'Nota de la solución',
      'Desbloqueada',
    ]);
    await expect(ultimoBloqueo(page).getByRole('definition').nth(3)).toHaveText('Otra solución');
    await expect(ultimoBloqueo(page).getByRole('definition').nth(4)).toHaveText(NOTA_SOLUCION);
    expect(state.sent.map(({ command, body }) => ({ command, body }))).toEqual([
      { command: 'block', body: { reasonCode: 'OTHER', note: NOTA } },
      { command: 'unblock', body: { resolutionCode: 'OTHER', note: NOTA_SOLUCION } },
    ]);
  });

  const bloqueada = (partial: Partial<ApiState> = {}) =>
    apiState({
      status: 'BLOCKED',
      assigneeId: 'person-ada',
      lastBlock: {
        reasonCode: 'SITE_ACCESS',
        note: NOTA,
        blockedAt: '2027-01-05T14:30:00.000Z',
        blockedBy: ADA,
        resolution: null,
      },
      ...partial,
    });

  test('supervisión desbloquea con nota obligatoria por su propia ruta', async ({ page }) => {
    const state = bloqueada();
    await openApi(page, state);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(CONSOLA);

    await expect(siguientePaso(page)).toContainText('Coordina el siguiente paso.');
    await expect(siguientePaso(page).getByRole('button')).toHaveText([
      'Desbloquear orden',
      'Reasignar responsable',
      'Más acciones',
    ]);
    await siguientePaso(page).getByRole('button', { name: 'Desbloquear orden' }).click();
    const dialog = dialogo(page, 'Desbloquear orden');
    const confirm = dialog.getByRole('button', { name: 'Desbloquear', exact: true });
    await chooseSelectOption(page, dialog, 'Solución', 'Ya hay acceso al sitio');
    await expect(confirm).toBeDisabled();
    const note = dialog.getByRole('textbox', { name: 'Nota', exact: true });
    await expect(note).toHaveAttribute('required', '');
    await expect(note).toHaveAttribute('maxlength', '500');
    await note.fill(NOTA_SOLUCION);
    await confirm.click();

    await expect(anuncio(page, 'Orden desbloqueada.')).toBeVisible();
    expect(state.sent).toHaveLength(1);
    expect(state.sent[0]).toMatchObject({ command: 'unblock-supervised', ifMatch: '1' });
    expect(state.sent[0]?.body).toEqual({
      resolutionCode: 'ACCESS_RESTORED',
      note: NOTA_SOLUCION,
    });
    await expect(ultimoBloqueo(page)).toContainText(NOTA_SOLUCION);
    await expect(ultimoBloqueo(page).getByRole('definition').last()).toHaveText(
      /· Bruno Ficticio$/,
    );
    await expectFocusInsideConsole(page);
  });

  test('reasignar una Bloqueada exige motivo, avisa y la deja bloqueada', async ({ page }) => {
    const state = bloqueada();
    await openApi(page, state);
    await page.goto(CONSOLA);

    await siguientePaso(page).getByRole('button', { name: 'Reasignar responsable' }).click();
    const dialog = dialogo(page, 'Reasignar responsable');
    await expect(dialog).toContainText('La orden sigue bloqueada hasta que alguien la desbloquee.');
    await chooseSelectOption(page, dialog, 'Persona', 'Bruno Ficticio · Coordinador');
    const confirm = dialog.getByRole('button', { name: 'Reasignar', exact: true });
    await expect(confirm).toBeDisabled();
    await dialog.getByRole('textbox', { name: 'Motivo', exact: true }).fill('Cambio de turno');
    await confirm.click();

    await expect(anuncio(page, 'Responsable cambiado.')).toBeVisible();
    expect(state.sent[0]?.body).toEqual({
      assigneeType: 'TECHNICIAN',
      assigneeId: 'person-bruno',
      reason: 'Cambio de turno',
    });
    await expect(siguientePaso(page)).toContainText('Orden bloqueada');
    await expect(ultimoBloqueo(page)).toContainText(NOTA);
  });

  const registros: Array<{
    name: string;
    state: Partial<ApiState>;
    terms: string[];
    values: Array<string | RegExp>;
  }> = [
    {
      name: 'abierto',
      state: {},
      terms: ['Motivo', 'Nota', 'Bloqueada'],
      values: ['Sin acceso al sitio o al punto de trabajo', NOTA, /· Ada Ficticia$/],
    },
    {
      name: 'resuelto',
      state: {
        status: 'IN_PROGRESS',
        lastBlock: {
          reasonCode: 'MISSING_MATERIAL',
          note: null,
          blockedAt: '2027-01-05T14:30:00.000Z',
          blockedBy: ADA,
          resolution: {
            resolutionCode: 'RESOURCE_AVAILABLE',
            note: null,
            resolvedAt: '2027-01-05T15:10:00.000Z',
            resolvedBy: BRUNO,
          },
        },
      },
      terms: ['Motivo', 'Bloqueada', 'Solución', 'Desbloqueada'],
      values: [
        'Falta material o equipo',
        /· Ada Ficticia$/,
        'Llegó el material, el equipo o el apoyo',
        /· Bruno Ficticio$/,
      ],
    },
    {
      name: 'antiguo, sin código ni persona',
      state: {
        status: 'IN_PROGRESS',
        lastBlock: {
          reasonCode: null,
          note: null,
          blockedAt: '2026-11-05T14:30:00.000Z',
          blockedBy: null,
          resolution: {
            resolutionCode: null,
            note: null,
            resolvedAt: '2026-11-05T15:10:00.000Z',
            resolvedBy: { id: 'person-x' },
          },
        },
      },
      terms: ['Motivo', 'Bloqueada', 'Solución', 'Desbloqueada'],
      values: [
        'Sin motivo registrado',
        /· Sin nombre disponible$/,
        'Sin solución registrada',
        /· Sin nombre disponible$/,
      ],
    },
    {
      name: 'de una orden anulada mientras estaba bloqueada',
      state: { status: 'CANCELLED', annulled: true },
      terms: ['Motivo', 'Nota', 'Bloqueada'],
      values: ['Sin acceso al sitio o al punto de trabajo', NOTA, /· Ada Ficticia$/],
    },
  ];
  for (const record of registros) {
    test(`«Último bloqueo» ${record.name}`, async ({ page }) => {
      await openApi(page, bloqueada(record.state));
      await page.goto(CONSOLA);

      await expect(ultimoBloqueo(page).getByRole('term')).toHaveText(record.terms);
      await expect(ultimoBloqueo(page).getByRole('definition')).toHaveText(record.values);
      await expect(ultimoBloqueo(page)).not.toContainText(/[A-Z]{3,}_[A-Z_]+/);
    });
  }
});

// ─── Entrega B: cola «Atrasadas» (CA-16) ────────────────────────────────────

test.describe('Cola «Atrasadas» (HTTP simulado)', () => {
  // La API ordena (fin de ventana ascendente); el orden no coincide con el de los números.
  const overdue = ['OTE-A-07', 'OTE-A-02', 'OTE-A-05'].map((number, index) =>
    row(`eo-a${index}`, number, 'ASSIGNED'),
  );

  test('el conteo de la píldora es el total de su lista, con `queue=OVERDUE` y el orden de la API', async ({
    page,
  }) => {
    const state = apiState();
    await openApi(page, state, { overdue });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(BANDEJA);

    const pill = page.getByRole('button', { name: /^Atrasadas\s*3$/ });
    await expect(pill).toHaveAttribute('aria-pressed', 'false');
    await pill.click();
    await expect(page).toHaveURL(/queue=OVERDUE/);
    await expect(pill).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => state.listQueries.at(-1)?.get('queue')).toBe('OVERDUE');
    // El total va en el pie (spec 2027-01-01 §11 V1).
    await expect(page.getByText('3 órdenes de trabajo', { exact: true })).toBeVisible();
    const rows = page.getByRole('table').locator('tbody tr');
    await expect(rows).toHaveCount(3);
    for (const [index, item] of overdue.entries()) {
      await expect(rows.nth(index)).toContainText(item.number);
    }
  });

  test('a 1280 las siete píldoras caben en una fila, también con conteos largos', async ({
    page,
  }) => {
    // «Mías» solo la ve quien ejecuta: es el caso de siete.
    await openApi(page, apiState({ permissions: CAMPO }), {
      counts: {
        ALL: 1284,
        ACTIVE: 964,
        OVERDUE: 128,
        TO_SCHEDULE: 112,
        UNASSIGNED: 104,
        TODAY: 108,
        MINE: 101,
      },
    });
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${BANDEJA}?queue=ALL`);

    const pills = page.getByRole('group', { name: 'Colas de trabajo' }).getByRole('button');
    await expect(pills).toHaveCount(7);
    await expect(pills.filter({ hasText: /^Atrasadas128$/ })).toBeVisible();
    const tops = await pills.evaluateAll((items) =>
      items.map((item) => Math.round(item.getBoundingClientRect().top)),
    );
    expect(new Set(tops).size).toBe(1);
    expect(
      await pills.last().evaluate((item) => {
        const row = item.closest('[role="group"]')!.getBoundingClientRect();
        return item.getBoundingClientRect().right <= row.right;
      }),
    ).toBe(true);
  });

  test('sin órdenes atrasadas lo dice y ofrece ver todas', async ({ page }) => {
    await openApi(page, apiState());
    await page.goto(`${BANDEJA}?queue=OVERDUE`);

    await expect(page.getByRole('button', { name: /^Atrasadas\s*0$/ })).toBeVisible();
    await expect(page.getByText('No hay órdenes en esta cola')).toBeVisible();
    await page.getByRole('button', { name: 'Ver todas' }).click();
    await expect(page).toHaveURL(/queue=ALL/);
    await expect(page.getByRole('button', { name: ORDER_NUMBER, exact: true })).toBeVisible();
  });
});

// ─── Bandeja ────────────────────────────────────────────────────────────────

/** §5.2: estado, resultado → la única etiqueta que se pinta. */
const LABELS: Array<[string, string | null, string]> = [
  ['CREATED', null, 'Creada'],
  ['ASSIGNED', null, 'Asignada'],
  ['EN_ROUTE', null, 'En ruta'],
  ['IN_PROGRESS', null, 'En progreso'],
  ['BLOCKED', null, 'Bloqueada'],
  ['COMPLETED', 'EXECUTED', 'Ejecutada'],
  ['COMPLETED_WITH_OBSERVATIONS', 'EXECUTED_WITH_OBSERVATIONS', 'Ejecutada con observaciones'],
  ['COMPLETED_WITH_OBSERVATIONS', 'REQUIRES_FOLLOW_UP', 'Requiere seguimiento'],
  ['NOT_EXECUTED', 'NOT_EXECUTED', 'No ejecutada'],
  ['CANCELLED', 'CANCELLED', 'Cancelada'],
];
const LABEL_ROWS = LABELS.map(([status, result], index) =>
  row(`eo-l${index}`, `OTE-L-${String(index).padStart(2, '0')}`, status, result),
);

async function expectNoClippedText(scope: Locator) {
  const clipped = await scope.evaluate((root) =>
    Array.from(root.querySelectorAll<HTMLElement>('input, [role="combobox"], [role="combobox"] *'))
      .filter((element) => element.getClientRects().length > 0 && element.clientWidth > 1)
      .filter((element) => element.scrollWidth > element.clientWidth + 1)
      .map((element) => element.textContent || element.getAttribute('placeholder')),
  );
  expect(clipped).toEqual([]);
}

test.describe('Bandeja de órdenes (HTTP simulado)', () => {
  for (const [name, width] of [
    ['tabla', 1440],
    ['tarjeta', 375],
  ] as const) {
    test(`cada fila pinta una sola etiqueta en ${name}`, async ({ page }) => {
      await openApi(page, apiState(), { rows: LABEL_ROWS });
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`${BANDEJA}?queue=ALL`);

      const items =
        width >= 768
          ? page.getByRole('table').locator('tbody tr')
          : page.getByRole('list', { name: 'Órdenes de trabajo' }).getByRole('listitem');
      await expect(items).toHaveCount(LABELS.length);
      const everyLabel = LABELS.map(([, , label]) => label);
      for (const [index, [, , label]] of LABELS.entries()) {
        const item = items.nth(index);
        await expect(item.getByText(label, { exact: true })).toHaveCount(1);
        for (const other of everyLabel.filter((entry) => entry !== label)) {
          await expect(item.getByText(other, { exact: true })).toHaveCount(0);
        }
        await expect(item).not.toContainText('Resultado');
      }
    });
  }

  for (const width of [1440, 1280]) {
    test(`«Más filtros» a ${width}: mismos parámetros, chips que se quitan uno a uno y nada cortado`, async ({
      page,
    }) => {
      const state = apiState();
      await openApi(page, state);
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`${BANDEJA}?queue=ALL`);

      await chooseSelectOption(page, page, 'Estado', 'Ejecutada con observaciones');
      await expect(page).toHaveURL(/status=COMPLETED_WITH_OBSERVATIONS/);
      await page.getByRole('combobox', { name: 'Asignado a' }).click();
      await page.getByRole('option', { name: 'Ada Ficticia' }).click();
      await expect(page).toHaveURL(/assigneeId=person-ada/);

      const more = page.getByRole('button', { name: /Más filtros/ });
      await more.focus();
      await page.keyboard.press('Enter');
      const panel = dialogo(page, 'Más filtros');
      await expect(panel).toBeVisible();
      // Resultado y Tipo de trabajo son píldoras (spec §11 V2); la 0 es «Todos».
      await panel.getByRole('radio', { name: 'Requiere seguimiento' }).check();
      await panel
        .getByRole('radiogroup', { name: 'Tipo de trabajo' })
        .getByRole('radio')
        .nth(1)
        .check();
      await chooseSelectOption(page, panel, 'Sede', 'Sede de prueba');
      // `DatePicker`: se elige en el mes que abre el calendario, el actual.
      const today = new Date();
      const year = today.getFullYear();
      const month = String(today.getMonth() + 1).padStart(2, '0');
      const monthName = new Intl.DateTimeFormat('es-CO', { month: 'long' }).format(today);
      for (const [field, day] of [
        ['Desde', 1],
        ['Hasta', 27],
      ] as const) {
        await panel.getByLabel(field).click();
        await page
          .getByRole('button', { name: new RegExp(`, ${day} de ${monthName} de ${year}`) })
          .click();
      }
      await expectNoClippedText(panel);
      await panel.getByRole('button', { name: 'Aplicar' }).click();
      await expect(panel).toHaveCount(0);
      await expect(more).toBeFocused();

      await expect
        .poll(() => Object.fromEntries(state.listQueries.at(-1) ?? []))
        .toMatchObject({
          queue: 'ALL',
          status: 'COMPLETED_WITH_OBSERVATIONS',
          assigneeId: 'person-ada',
          result: 'REQUIRES_FOLLOW_UP',
          organizationSiteId: 'site-1',
          windowFrom: `${year}-${month}-01T05:00:00.000Z`,
        });
      expect(state.listQueries.at(-1)?.get('workType')).toBeTruthy();
      // El fin del día 27 en Bogotá es la madrugada UTC del 28.
      expect(state.listQueries.at(-1)?.get('windowTo')).toMatch(
        new RegExp(`^${year}-${month}-28T04:59:59`),
      );
      // Cuatro del panel: Estado y Asignado a viven en la fila a este ancho.
      await expect(more).toContainText('5');
      await expectNoClippedText(page.getByRole('main'));
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      );

      const chips: Array<[RegExp, string]> = [
        [/Estado: Ejecutada con observaciones/, 'status'],
        [/Resultado: Requiere seguimiento/, 'result'],
        [/Tipo: /, 'workType'],
        [/Asignado a: Ada Ficticia/, 'assigneeId'],
        [/Sede: Sede de prueba/, 'organizationSiteId'],
        [/Ventana desde: /, 'windowFrom'],
      ];
      for (const [chip, param] of chips) {
        await page.getByRole('button', { name: chip }).click();
        await expect(page).not.toHaveURL(new RegExp(`[?&]${param}=`));
      }
      await expect(page).toHaveURL(/windowTo=/);
      await page.getByRole('button', { name: 'Limpiar filtros' }).click();
      await expect(page).not.toHaveURL(/windowTo=/);
      await expect(page).toHaveURL(/queue=ALL/);
      await expect(more).toBeFocused();
    });
  }

  test('«Más filtros» y los chips funcionan solo con teclado, sin perder el foco', async ({
    page,
  }) => {
    await openApi(page, apiState());
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${BANDEJA}?queue=ALL&workType=SUPPORT&organizationSiteId=site-1`);

    const more = page.getByRole('button', { name: /Más filtros/ });
    await more.focus();
    await page.keyboard.press('Enter');
    const panel = dialogo(page, 'Más filtros');
    await expect(panel.locator(':focus')).toHaveCount(1);
    // El grupo de píldoras entra al tabulador por su opción marcada.
    await tabTo(page, panel.getByRole('radio', { name: 'Todos los resultados' }));
    await tabTo(page, panel.getByRole('button', { name: 'Aplicar' }));
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
    await expect(more).toBeFocused();

    await page.getByRole('button', { name: /Tipo: / }).focus();
    await page.keyboard.press('Enter');
    await expect(page).not.toHaveURL(/workType=/);
    await expect(page.locator('body')).not.toBeFocused();
    await page.getByRole('button', { name: /Sede: / }).focus();
    await page.keyboard.press('Enter');
    await expect(page).not.toHaveURL(/organizationSiteId=/);
    await expect(page.locator('body')).not.toBeFocused();
  });

  test('sin users.read el filtro «Asignado a» no anuncia una carga que no ha pedido', async ({
    page,
  }) => {
    await openApi(page, apiState());
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${BANDEJA}?queue=ALL`);

    await expect(page.getByRole('combobox', { name: 'Asignado a' })).toBeVisible();
    await expect(page.getByText('Cargando personas…')).toHaveCount(0, { timeout: 2_000 });
    // La lista se pide al usar el campo.
    await page.getByRole('combobox', { name: 'Asignado a' }).click();
    await expect(page.getByRole('option', { name: 'Ada Ficticia' })).toBeVisible();
  });

  test('el tamaño de página manda desde la URL: 50 se respeta al actualizar y vuelve a 20', async ({
    page,
  }) => {
    const state = apiState();
    await openApi(page, state, { total: 120 });
    await page.goto(`${BANDEJA}?queue=ALL&limit=50`);

    await expect(page.getByRole('button', { name: ORDER_NUMBER, exact: true })).toBeVisible();
    expect(state.listQueries.map((query) => query.get('limit'))).toEqual(
      state.listQueries.map(() => '50'),
    );
    const size = page.getByRole('combobox', { name: 'Filas por página' });
    await expect(size).toContainText('50');

    await size.click();
    await page.getByRole('option', { name: '20', exact: true }).click();
    await expect(page).not.toHaveURL(/limit=/);
    await expect.poll(() => state.listQueries.at(-1)?.get('limit')).toBe('20');

    await size.click();
    await page.getByRole('option', { name: '50', exact: true }).click();
    await expect(page).toHaveURL(/limit=50/);
    await expect.poll(() => state.listQueries.at(-1)?.get('limit')).toBe('50');
    const reads = state.listQueries.length;
    await page.getByRole('button', { name: 'Actualizar' }).click();
    await expect.poll(() => state.listQueries.length).toBeGreaterThan(reads);
    expect(state.listQueries.at(-1)?.get('limit')).toBe('50');
  });

  test('a 375×812 la primera tarjeta se ve completa sin desplazar y no hay desplazamiento lateral', async ({
    page,
  }) => {
    await openApi(page, apiState(), { rows: LABEL_ROWS });
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(BANDEJA);

    const first = page
      .getByRole('list', { name: 'Órdenes de trabajo' })
      .getByRole('listitem')
      .first();
    await expect(first).toBeVisible();
    await expect(page.getByRole('group', { name: 'Colas de trabajo' })).toBeVisible();
    const box = await first.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.y + box!.height).toBeLessThanOrEqual(812);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      375,
    );
  });
});

// ─── Accesibilidad (CA-12) ──────────────────────────────────────────────────

interface Surface {
  name: string;
  state: () => ApiState;
  path: string;
  open: (page: Page) => Promise<Locator>;
}

const openConsole = async (page: Page) => {
  await expect(
    consola(page).getByRole('region', { name: 'Resumen de la orden de trabajo' }),
  ).toBeVisible();
  return consola(page);
};
const openDialog =
  (button: string, title = button) =>
  async (page: Page) => {
    await siguientePaso(page).getByRole('button', { name: button }).click();
    const dialog = dialogo(page, title);
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('combobox')).toBeVisible();
    return dialog;
  };
const cierre = (page: Page) => consola(page).getByRole('region', { name: 'Cierre' });
const cerrarOrden = (page: Page) =>
  cierre(page).getByRole('button', { name: 'Cerrar orden', exact: true });
const confirmacionCierre = (page: Page) =>
  page.getByRole('alertdialog', { name: `¿Cerrar la orden ${ORDER_NUMBER}?` });

async function openCloseConfirm(page: Page) {
  await cierre(page)
    .getByRole('textbox', { name: 'Resumen de cierre' })
    .fill('Trabajo de prueba terminado');
  await cerrarOrden(page).click();
  await expect(confirmacionCierre(page)).toBeVisible();
  return confirmacionCierre(page);
}

const campo = (status: Status) => () =>
  apiState({ permissions: CAMPO, status, assigneeId: 'person-ada' });
const assigned = () => apiState({ status: 'ASSIGNED', assigneeId: 'person-ada' });

const SURFACES: Surface[] = [
  {
    name: 'bandeja',
    state: apiState,
    path: `${BANDEJA}?queue=ALL&status=ASSIGNED`,
    open: async (page) => {
      await expect(page.getByText(ORDER_NUMBER).filter({ visible: true })).toBeVisible();
      // `main`: el menú lateral cerrado vive fuera de pantalla en móvil.
      return page.getByRole('main');
    },
  },
  {
    name: 'panel «Más filtros»',
    state: apiState,
    path: `${BANDEJA}?queue=ALL`,
    open: async (page) => {
      await page.getByRole('button', { name: /Más filtros/ }).click();
      await expect(dialogo(page, 'Más filtros')).toBeVisible();
      return dialogo(page, 'Más filtros');
    },
  },
  { name: 'consola de supervisión', state: assigned, path: CONSOLA, open: openConsole },
  { name: 'consola de campo', state: campo('IN_PROGRESS'), path: CONSOLA, open: openConsole },
  { name: 'consola bloqueada', state: campo('BLOCKED'), path: CONSOLA, open: openConsole },
  {
    name: 'consola anulada',
    state: () => apiState({ status: 'CANCELLED', annulled: true, actions: [] }),
    path: CONSOLA,
    open: openConsole,
  },
  {
    name: 'diálogo asignar',
    state: apiState,
    path: CONSOLA,
    open: openDialog('Asignar responsable'),
  },
  {
    name: 'diálogo reasignar',
    state: assigned,
    path: CONSOLA,
    open: openDialog('Reasignar responsable'),
  },
  {
    name: 'diálogo bloquear',
    state: campo('IN_PROGRESS'),
    path: CONSOLA,
    open: openDialog('Reportar bloqueo'),
  },
  {
    name: 'diálogo desbloquear',
    state: campo('BLOCKED'),
    path: CONSOLA,
    open: openDialog('Desbloquear orden'),
  },
  {
    name: 'diálogo con error de versión',
    state: () =>
      apiState({
        status: 'ASSIGNED',
        assigneeId: 'person-ada',
        failures: [{ status: 409, code: 'VERSION_CONFLICT', bumpVersion: true }],
      }),
    path: CONSOLA,
    open: async (page) => {
      const dialog = await openDialog('Reasignar responsable')(page);
      await chooseSelectOption(page, dialog, 'Persona', 'Bruno Ficticio · Coordinador');
      await dialog.getByRole('button', { name: 'Reasignar', exact: true }).click();
      await expect(dialog.getByRole('alert')).toBeVisible();
      return dialog;
    },
  },
  {
    name: 'diálogo anular',
    state: assigned,
    path: CONSOLA,
    open: openAnnul,
  },
  {
    name: 'diálogo anular rechazado',
    state: () =>
      apiState({
        status: 'ASSIGNED',
        failures: [{ status: 409, code: 'TERMINAL_EXECUTION_ORDER' }],
      }),
    path: CONSOLA,
    open: async (page) => {
      const annul = await openAnnul(page);
      await annul.getByRole('textbox', { name: 'Motivo' }).fill('Orden creada por error');
      await annul.getByRole('button', { name: 'Anular orden' }).click();
      const dialog = dialogo(page, ANULAR_TITULO);
      await expect(dialog.getByRole('alert')).toBeVisible();
      return dialog;
    },
  },
  {
    name: 'diálogo devolver a programación',
    state: () => apiState({ status: 'COMPLETED_WITH_OBSERVATIONS', canReturn: true }),
    path: CONSOLA,
    open: openFollowUp,
  },
  {
    name: 'consola bloqueada de supervisión con último bloqueo',
    state: () =>
      apiState({
        status: 'BLOCKED',
        assigneeId: 'person-ada',
        lastBlock: {
          reasonCode: 'OTHER',
          note: 'Referencia-sin-espacios-'.repeat(8),
          blockedAt: '2027-01-05T14:30:00.000Z',
          blockedBy: ADA,
          resolution: null,
        },
      }),
    path: CONSOLA,
    open: openConsole,
  },
  {
    name: 'diálogo desbloquear de supervisión',
    state: () => apiState({ status: 'BLOCKED', assigneeId: 'person-ada' }),
    path: CONSOLA,
    open: openDialog('Desbloquear orden'),
  },
  {
    name: 'diálogo reasignar bloqueada',
    state: () => apiState({ status: 'BLOCKED', assigneeId: 'person-ada' }),
    path: CONSOLA,
    open: openDialog('Reasignar responsable'),
  },
  {
    name: 'bandeja «Atrasadas» vacía',
    state: apiState,
    path: `${BANDEJA}?queue=OVERDUE`,
    open: async (page) => {
      await expect(page.getByText('No hay órdenes en esta cola')).toBeVisible();
      return page.getByRole('main');
    },
  },
  {
    name: 'confirmación de cierre',
    state: campo('IN_PROGRESS'),
    path: CONSOLA,
    open: openCloseConfirm,
  },
  {
    name: 'menú «Más acciones»',
    state: () =>
      apiState({
        status: 'ASSIGNED',
        assigneeId: 'person-ada',
        actions: ['START', 'REASSIGN', 'BLOCK'],
      }),
    path: CONSOLA,
    open: async (page) => {
      await siguientePaso(page).getByRole('button', { name: 'Más acciones' }).click();
      await expect(page.getByRole('menu')).toBeVisible();
      return page.getByRole('menu');
    },
  },
];

/** Sin animaciones en curso; una cancelada (se rechaza) también terminó. */
const settleAnimations = (page: Page) =>
  page.evaluate(() =>
    Promise.allSettled(document.getAnimations().map((animation) => animation.finished)).then(
      () => undefined,
    ),
  );

for (const theme of ['light', 'dark'] as const) {
  test.describe(`axe · tema ${theme === 'light' ? 'claro' : 'oscuro'}`, () => {
    for (const surface of SURFACES) {
      test(`sin violaciones en ${surface.name}`, async ({ page }) => {
        await openApi(page, surface.state());
        await page.addInitScript((value) => {
          window.localStorage.setItem('iwana-theme', value);
        }, theme);
        await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.goto(surface.path);
        await surface.open(page);
        // Guardarraíl: sin el tema aplicado la auditoría mediría el otro.
        await expect(page.locator('html.dark')).toHaveCount(theme === 'dark' ? 1 : 0);
        await settleAnimations(page);

        const result = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
          .analyze();
        expect(
          result.violations.map((violation) => ({
            id: violation.id,
            nodes: violation.nodes.map((node) => node.target.join(' ')),
          })),
        ).toEqual([]);
      });
    }
  });
}

test.describe('320 px con puntero grueso', () => {
  test.use({ viewport: { width: 320, height: 640 }, hasTouch: true, isMobile: true });

  for (const surface of SURFACES.filter((entry) => entry.name !== 'menú «Más acciones»')) {
    test(`${surface.name}: sin desplazamiento horizontal y controles de 44 px`, async ({
      page,
    }) => {
      await openApi(page, surface.state());
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.goto(surface.path);
      const scope = await surface.open(page);
      await settleAnimations(page);

      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        320,
      );
      const overflow = await scope.evaluate((root) =>
        Array.from(root.querySelectorAll<HTMLElement>('button, input, textarea, [role="combobox"]'))
          .map((element) => ({ element, box: element.getBoundingClientRect() }))
          .filter(({ box }) => box.width > 0 && (box.left < -1 || box.right > 321))
          // Las colas se desplazan en su propia fila (spec §5).
          .filter(({ element }) => !element.closest('[aria-label="Colas de trabajo"]'))
          .map(({ element }) => element.getAttribute('aria-label') ?? element.textContent),
      );
      expect(overflow).toEqual([]);

      const small = await scope.evaluate((root) =>
        Array.from(root.querySelectorAll<HTMLElement>('button, [role="combobox"]'))
          .filter((element) => {
            const box = element.getBoundingClientRect();
            return box.width > 1 && box.height > 1 && (box.height < 44 || box.width < 44);
          })
          .map((element) => {
            const box = element.getBoundingClientRect();
            const name = element.getAttribute('aria-label') ?? element.textContent;
            return `${name} ${Math.round(box.width)}x${Math.round(box.height)}`;
          }),
      );
      expect(small).toEqual([]);
    });
  }
});

// ─── Alineación visual (spec 2027-01-01 §11 y cotas de la spec de densidad) ─

test.describe('Confirmación de cierre (§11 V11, HTTP simulado)', () => {
  test('cancelar devuelve el foco sin enviar y confirmar envía una sola vez', async ({ page }) => {
    const state = apiState({
      permissions: CAMPO,
      status: 'IN_PROGRESS',
      assigneeId: 'person-ada',
      commandDelayMs: 1_500,
    });
    await openApi(page, state);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(CONSOLA);
    await cierre(page)
      .getByRole('textbox', { name: 'Resumen de cierre' })
      .fill('Trabajo de prueba terminado');

    const dialog = confirmacionCierre(page);
    const cancel = dialog.getByRole('button', { name: 'Cancelar' });
    for (const leave of [() => page.keyboard.press('Escape'), () => cancel.click()]) {
      await cerrarOrden(page).focus();
      await page.keyboard.press('Enter');
      await expect(dialog).toBeVisible();
      await expect(dialog.locator(':focus')).toHaveCount(1);
      await leave();
      await expect(dialog).toHaveCount(0);
      await expect(cerrarOrden(page)).toBeFocused();
    }
    expect(state.sent).toEqual([]);

    await cerrarOrden(page).click();
    const confirm = dialog.getByRole('button', { name: 'Cerrar orden', exact: true });
    await confirm.dblclick();
    await expect(confirm).toHaveAttribute('aria-busy', 'true');
    await expect(cancel).toBeDisabled();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeVisible();

    await expect(dialog).toHaveCount(0);
    await expect(cierre(page)).toContainText('La orden está cerrada y solo puede consultarse.');
    await expectFocusInsideConsole(page);
    expect(state.sent.map((sent) => sent.command)).toEqual(['close']);
  });

  test('si el cierre falla, el error queda a la vista con el resumen intacto', async ({ page }) => {
    const state = apiState({
      permissions: CAMPO,
      status: 'IN_PROGRESS',
      assigneeId: 'person-ada',
      failures: [{ status: 503, code: 'SERVICE_UNAVAILABLE' }],
    });
    await openApi(page, state);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(CONSOLA);
    const dialog = await openCloseConfirm(page);
    await dialog.getByRole('button', { name: 'Cerrar orden', exact: true }).click();

    await expect(dialog).toHaveCount(0);
    await expect(cierre(page).getByText('No se pudo cerrar la orden')).toBeInViewport();
    await expect(cierre(page).getByRole('textbox', { name: 'Resumen de cierre' })).toHaveValue(
      'Trabajo de prueba terminado',
    );
    await expect(cerrarOrden(page)).toBeEnabled();
    await expectFocusInsideConsole(page);
  });
});

test('píldoras y calendario de «Más filtros» se operan solo con teclado (§11 V2)', async ({
  page,
}) => {
  await openApi(page, apiState(), { rows: LABEL_ROWS });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${BANDEJA}?queue=ALL`);
  const more = page.getByRole('button', { name: /Más filtros/ });
  await more.focus();
  await page.keyboard.press('Enter');
  const panel = dialogo(page, 'Más filtros');
  await expect(panel).toBeVisible();

  for (const [group, all] of [
    ['Resultado', 'Todos los resultados'],
    ['Tipo de trabajo', 'Todos los tipos'],
  ]) {
    await tabTo(page, panel.getByRole('radio', { name: all }));
    await page.keyboard.press('ArrowRight');
    const chosen = panel.getByRole('radiogroup', { name: group }).getByRole('radio').nth(1);
    await expect(chosen).toBeChecked();
    await expect(chosen).toBeFocused();
  }

  const from = panel.getByLabel('Desde');
  const calendar = page.getByRole('dialog', { name: 'Calendario de desde' });
  await tabTo(page, from);
  await page.keyboard.press('Enter');
  await expect(calendar.locator(':focus')).toHaveCount(1);
  // Escape cierra solo el calendario y el foco vuelve a su campo.
  await page.keyboard.press('Escape');
  await expect(calendar).toHaveCount(0);
  await expect(panel).toBeVisible();
  await expect(from).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(calendar.locator(':focus')).toHaveCount(1);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(calendar).toHaveCount(0);
  await expect(from).toBeFocused();
  await expect(from).toHaveText(/\d{2}\/\d{2}\/\d{4}/);

  await tabTo(page, panel.getByRole('button', { name: 'Aplicar' }));
  await page.keyboard.press('Enter');
  await expect(panel).toHaveCount(0);
  for (const param of ['result', 'workType', 'windowFrom']) {
    await expect(page).toHaveURL(new RegExp(`[?&]${param}=`));
  }
});

/** Nada visible fuera del ancho ni contenedores con desplazamiento lateral (salvo las colas). */
async function expectNoSidewaysOverflow(page: Page, scope: Locator, width: number) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    width,
  );
  const problems = await scope.evaluate((root, limit) => {
    return [root as HTMLElement, ...Array.from(root.querySelectorAll<HTMLElement>('*'))]
      .filter((element) => {
        if (element.closest('[aria-label="Colas de trabajo"]')) return false;
        const box = element.getBoundingClientRect();
        if (box.width <= 1 || box.height <= 1) return false;
        if (element.querySelector('[aria-label="Colas de trabajo"]')) return false;
        const scrolls =
          ['auto', 'scroll'].includes(getComputedStyle(element).overflowX) &&
          element.tagName !== 'INPUT' &&
          element.tagName !== 'TEXTAREA' &&
          element.scrollWidth > element.clientWidth + 1;
        return scrolls || box.right > limit + 1 || box.left < -1;
      })
      .map((element) => `${element.tagName} ${(element.textContent ?? '').slice(0, 60)}`);
  }, width);
  expect(problems).toEqual([]);
}

for (const width of [375, 320]) {
  test(`a ${width} px no hay desborde en bandeja, filtros, consola ni confirmación de cierre`, async ({
    page,
  }) => {
    await openApi(page, campo('IN_PROGRESS')(), { rows: LABEL_ROWS });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width, height: 812 });

    await page.goto(`${BANDEJA}?queue=ALL`);
    await expect(page.getByRole('list', { name: 'Órdenes de trabajo' })).toBeVisible();
    await expectNoSidewaysOverflow(page, page.getByRole('main'), width);

    await page.getByRole('button', { name: /Más filtros/ }).click();
    await expect(dialogo(page, 'Más filtros')).toBeVisible();
    await settleAnimations(page);
    await expectNoSidewaysOverflow(page, dialogo(page, 'Más filtros'), width);

    await page.goto(CONSOLA);
    await openConsole(page);
    await settleAnimations(page);
    await expectNoSidewaysOverflow(page, consola(page), width);

    const dialog = await openCloseConfirm(page);
    await settleAnimations(page);
    await expectNoSidewaysOverflow(page, dialog, width);
  });
}

/** Detalle propio sobre la API simulada; se registra después y tiene prioridad. */
async function overrideDetail(page: Page, detail: Record<string, unknown>) {
  await page.route(/\/api\/v1\/tasks\/execution-orders\/eo-acc(\?.*)?$/, (route) =>
    route.fulfill({ contentType: 'application/json', body: JSON.stringify(detail) }),
  );
}

function detailWith(
  state: ApiState,
  requirements: Array<{ key: string; label: string; kind: string; required: boolean }>,
  satisfied: number,
) {
  return {
    ...detailOf(state),
    template: { id: 'tpl', key: 'INSTALACION', version: 2, label: 'Instalación v2', requirements },
    completion: {
      progress: Math.round((satisfied / requirements.length) * 100),
      completed: satisfied,
      total: requirements.length,
      requirements: requirements.map((requirement, index) => ({
        requirementId: requirement.key,
        label: requirement.label,
        kind: requirement.kind,
        satisfied: index < satisfied,
      })),
    },
  };
}

/** Los cinco de la plantilla de instalación vigente (migración 131). */
const INSTALL_REQUIREMENTS = [
  {
    key: 'installed-equipment',
    label: 'Equipos instalados en el sitio del cliente',
    kind: 'MATERIAL',
    required: true,
    itemCategory: 'CPE',
    finalDisposition: 'INSTALLED_AT_CUSTOMER',
  },
  {
    key: 'service-test',
    label: 'Prueba de servicio en el sitio',
    kind: 'EVIDENCE',
    required: true,
    evidenceType: 'PHOTO',
  },
  {
    key: 'work-photo',
    label: 'Fotos del trabajo realizado',
    kind: 'EVIDENCE',
    required: true,
    evidenceType: 'PHOTO',
  },
  {
    key: 'CUSTOMER_SIGNATURE',
    label: 'Acta de conformidad firmada por el cliente',
    kind: 'EVIDENCE',
    required: true,
    evidenceType: 'SIGNATURE',
  },
  {
    key: 'installation-activity',
    label: 'Registro de la actividad en bitácora',
    kind: 'ACTIVITY',
    required: false,
    activityType: 'INSTALLATION',
  },
];

test('CA-2 y CA-3: a 1440×900 una instalación en progreso mide ≤1300 px y deja a la vista lo que falta', async ({
  page,
}) => {
  // El perfil con el que se fijó la cota: administración (supervisa, no ejecuta).
  const state = apiState({
    permissions: [...SUPERVISION, 'crm.subscribers.read'],
    status: 'IN_PROGRESS',
    assigneeId: 'person-ada',
    actions: ['ANNUL'],
  });
  await openApi(page, state);
  await overrideDetail(page, {
    ...detailWith(state, INSTALL_REQUIREMENTS, 0),
    subscriber: {
      id: 'subscriber-prueba',
      displayName: 'Cliente de prueba',
      serviceAddress: 'Dirección de prueba 1',
      municipality: 'Municipio de prueba',
    },
    sourceTicket: { id: 'ticket-prueba', number: 'TK-2027-000001' },
    visit: { scheduleEventId: `event-${ORDER_ID}` },
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(CONSOLA);
  await openConsole(page);

  await expect(siguientePaso(page).getByRole('button').first()).toBeInViewport({ ratio: 1 });
  await expect(
    requirementLine(consola(page), 'Equipos instalados en el sitio del cliente'),
  ).toBeInViewport({ ratio: 1 });
  await settleAnimations(page);
  const height = await consola(page).evaluate((root) => {
    const body = Array.from(root.querySelectorAll<HTMLElement>('*'))
      .filter((element) => ['auto', 'scroll'].includes(getComputedStyle(element).overflowY))
      .sort((a, b) => b.clientHeight - a.clientHeight)[0];
    return body ? root.getBoundingClientRect().height - body.clientHeight + body.scrollHeight : 0;
  });
  test.info().annotations.push({ type: 'alto-consola-px', description: String(height) });
  console.log(`alto de la consola: ${height} px`);
  expect(height).toBeGreaterThan(0);
  expect(height).toBeLessThanOrEqual(1300);
});

test('a 320 px la barra de cierre dice «1 de 3 obligatorios cumplidos» entera (§11)', async ({
  page,
}) => {
  const state = apiState({ permissions: CAMPO, status: 'IN_PROGRESS', assigneeId: 'person-ada' });
  await openApi(page, state);
  // Mantenimiento: sin aprovisionamiento, que sumaría un cuarto obligatorio.
  await overrideDetail(page, {
    ...detailWith(state, INSTALL_REQUIREMENTS.slice(1, 4), 1),
    workType: 'MAINTENANCE',
  });
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto(CONSOLA);

  const progress = consola(page).getByText('1 de 3 obligatorios cumplidos', { exact: true });
  await expect(progress).toBeInViewport({ ratio: 1 });
  const fit = await progress.evaluate((element) => ({
    cut:
      element.scrollWidth > element.clientWidth + 1 ||
      element.scrollHeight > element.clientHeight + 1,
    right: element.getBoundingClientRect().right,
  }));
  expect(fit.cut).toBe(false);
  const button = await consola(page).getByRole('button', { name: 'Ir al cierre' }).boundingBox();
  expect(button).not.toBeNull();
  expect(button!.x + button!.width).toBeLessThanOrEqual(320);
  expect(fit.right).toBeLessThanOrEqual(button!.x);
});
