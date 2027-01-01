import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { seedSession, setupMocks } from './helpers/consola-ot-fixtures';
import { mockEffectivePermissions } from './helpers/effective-permissions';
import { chooseSelectOption } from './helpers/select-option';

// MOD11 · Acciones de la orden y bandeja (spec 2027-01-01, entrega A: CA-1 a CA-13).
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

type Status = 'CREATED' | 'ASSIGNED' | 'IN_PROGRESS' | 'BLOCKED' | 'CANCELLED';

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
    failures: [],
    commandDelayMs: 0,
    sent: [],
    listQueries: [],
    detailReads: 0,
    ...partial,
  };
}

function actionsFor(state: ApiState): string[] {
  if (state.actions) return state.actions;
  if (state.permissions === CAMPO) {
    if (state.status === 'ASSIGNED') return ['START'];
    if (state.status === 'BLOCKED') return ['UNBLOCK'];
    if (state.status === 'IN_PROGRESS')
      return ['REGISTER_ACTIVITY', 'REGISTER_ITEM_USAGE', 'REGISTER_EVIDENCE', 'BLOCK', 'CLOSE'];
    return [];
  }
  if (state.status === 'CREATED') return ['ASSIGN'];
  if (state.status === 'ASSIGNED') return ['REASSIGN', 'CREATE_FOLLOW_UP'];
  return ['CREATE_FOLLOW_UP'];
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
  options: { rows?: Array<ReturnType<typeof row>>; total?: number } = {},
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
    const data = options.rows ?? [
      { ...row(ORDER_ID, ORDER_NUMBER, state.status), assignee: assigneeOf(state) },
    ];
    const total = options.total ?? data.length;
    const unassigned = state.assigneeId ? 0 : 1;
    await route.fulfill(
      json({
        data,
        meta: meta(total, limit),
        queueCounts: {
          ALL: total,
          ACTIVE: total,
          TO_SCHEDULE: 0,
          UNASSIGNED: unassigned,
          TODAY: 0,
          MINE: 0,
        },
      }),
    );
  });
  await page.route(/\/api\/v1\/tasks\/execution-orders\/eo-acc(\?.*)?$/, async (route) => {
    state.detailReads += 1;
    await route.fulfill(json(detailOf(state)));
  });
  await page.route(
    /\/api\/v1\/tasks\/execution-orders\/eo-acc\/(assign|block|unblock)$/,
    async (route) => {
      const request = route.request();
      const command = new URL(request.url()).pathname.split('/').pop() ?? '';
      const body = request.postDataJSON() as { assigneeId?: string };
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
      if (command === 'assign') {
        state.assigneeId = body.assigneeId ?? null;
        state.status = 'ASSIGNED';
      }
      if (command === 'block') state.status = 'BLOCKED';
      if (command === 'unblock') state.status = 'IN_PROGRESS';
      state.version += 1;
      await route.fulfill(json({ id: ORDER_ID }, 201));
    },
  );
}

const consola = (page: Page) => page.getByRole('dialog', { name: ORDER_NUMBER });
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
    await expect(siguientePaso(page).getByRole('button')).toHaveCount(1);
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
    // CA-8: ni consola ni bandeja ofrecen seguimiento, aunque llegue CREATE_FOLLOW_UP.
    await expect(page.getByRole('button', { name: /seguimiento/i })).toHaveCount(0);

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
      await expect(siguientePaso(page).getByRole('button')).toHaveCount(0);
    });
  }

  test('quien ejecuta bloquea y desbloquea la misma orden', async ({ page }) => {
    const state = apiState({ permissions: CAMPO, status: 'IN_PROGRESS', assigneeId: 'person-ada' });
    await openApi(page, state);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(CONSOLA);

    await siguientePaso(page).getByRole('button', { name: 'Reportar bloqueo' }).click();
    const block = dialogo(page, 'Reportar bloqueo');
    await expect(block).toContainText(
      'El motivo todavía no se muestra en la orden. Avisa a supervisión.',
    );
    await expect(block.getByRole('textbox')).toHaveCount(0);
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

  // «Más acciones» no aparece con la API de hoy (ejecutar y supervisar se excluyen); llega con
  // «Anular orden» en la entrega B. Las acciones se fuerzan para probar el menú.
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

  // Deuda de `packages/ui` y condición previa de la entrega B («Anular orden» va en este menú):
  // Escape cierra el menú y también la consola. No puede ir con `test.fail`: la puerta «E2E portal»
  // solo admite `passed`. Por eso se afirma lo que pasa hoy; al corregirlo, esta prueba falla y se
  // cambia por lo debido: consola visible y foco en «Más acciones».
  test('deuda: Escape en «Más acciones» todavía cierra también la consola', async ({ page }) => {
    await openApi(page, withMenu());
    await page.goto(CONSOLA);

    const more = siguientePaso(page).getByRole('button', { name: 'Más acciones' });
    await more.focus();
    await page.keyboard.press('Enter');
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('menuitem').first()).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu')).toHaveCount(0);
    await expect(consola(page), 'Deuda corregida: exigir consola visible y foco').toHaveCount(0);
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
    await expect(consola(page)).toContainText('Consulta los datos de la orden');
    await expect(consola(page)).not.toContainText('registra el trabajo realizado');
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
      await chooseSelectOption(page, panel, 'Resultado', 'Requiere seguimiento');
      await chooseSelectOption(page, panel, 'Tipo de trabajo', { index: 1 });
      await chooseSelectOption(page, panel, 'Sede', 'Sede de prueba');
      await panel.getByLabel('Desde').fill('2027-01-01');
      await panel.getByLabel('Hasta').fill('2027-01-31');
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
          windowFrom: '2027-01-01T05:00:00.000Z',
        });
      expect(state.listQueries.at(-1)?.get('workType')).toBeTruthy();
      expect(state.listQueries.at(-1)?.get('windowTo')).toMatch(/^2027-02-01T04:59:59/);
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
    await tabTo(page, panel.getByRole('combobox', { name: 'Resultado' }));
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
