/**
 * E2E — tarjetas de cifra de Programación y de la lista de la Agenda (contrato DS §3.33 v2.62).
 * HTTP simulado sobre los mocks de WFM; cada prueba sobrescribe solo lo que afirma. Sin PII.
 */
import { expect, test, type Locator, type Page, type Route } from '@playwright/test';
import {
  buildDateInput,
  buildInitialEvent,
  buildIsoAt,
  buildPendingVisitRequest,
  seedPortalSession,
  setupSchedulingMocks,
  type MockScheduleEvent,
} from './helpers/wfm-scheduling-mocks';
import { chooseSelectOption } from './helpers/select-option';

const DASHBOARD = '/dashboard/scheduling';
const AGENDA_LIST = () => `/dashboard/scheduling/agenda?view=list&fromDate=${buildDateInput(0)}`;

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const SUMMARY = {
  todayCount: 7,
  overdueCount: 3,
  // A propósito distinto de la suma de `upcomingByDay`: no debe verse.
  upcomingCount: 99,
  activeCount: 50,
  enRouteCount: 9,
  atRiskCount: 4,
  todayBreakdown: { notStarted: 4, enRoute: 2, inProgress: 1 },
  overdueBreakdown: { today: 1, previousDays: 2 },
  upcomingByDay: [3, 0, 2, 0, 0, 1, 0].map((count, index) => ({
    date: buildDateInput(index + 1),
    count,
  })),
  pendingInbox: {
    totalOpen: 1234,
    readyToScheduleCount: 1000,
    needsContextCount: 34,
    overdueSlaCount: 0,
    highPriorityOpenCount: 1005,
  },
  alerts: [],
  technicianLoad: [],
};

interface SummaryControl {
  body: unknown;
  fail: boolean;
  calls: number;
}

async function mockSummary(page: Page, body: unknown = SUMMARY): Promise<SummaryControl> {
  const control: SummaryControl = { body, fail: false, calls: 0 };
  await page.route('**/api/v1/wfm/dashboard/summary', async (route) => {
    control.calls += 1;
    if (control.fail) {
      await json(route, { code: 'E2E_DOWN', message: 'Lectura no disponible' }, 500);
      return;
    }
    await json(route, control.body);
  });
  return control;
}

const cardsOf = (page: Page) =>
  page.getByRole('group', { name: 'Indicadores de Programación' }).locator(':scope > *');

async function openAdmin(page: Page, options?: Parameters<typeof setupSchedulingMocks>[2]) {
  await seedPortalSession(page, 'ADMIN', 'admin-001');
  await setupSchedulingMocks(page, 'ADMIN', options);
}

test.describe('Programación · las cuatro tarjetas (v2.62)', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  test('cifras, líneas, repartos y enlaces en orden, con separador de miles', async ({ page }) => {
    await openAdmin(page);
    await mockSummary(page);
    await page.goto(DASHBOARD);

    const cards = cardsOf(page);
    await expect(cards).toHaveCount(4);
    const [inbox, today, overdue, upcoming] = [0, 1, 2, 3].map((index) => cards.nth(index));

    await expect(inbox!).toContainText('Por agendar');
    await expect(inbox!).toContainText('1.234');
    await expect(inbox!).toContainText('1.005 de alta prioridad');
    await expect(inbox!.getByRole('img')).toHaveAccessibleName(
      'Solicitudes por estado: Lista para agendar 1.000, Falta contexto 34, Pendiente 200',
    );
    await expect(inbox!).toHaveAttribute(
      'href',
      '/dashboard/scheduling/pending-visits?status=OPEN',
    );
    await expect(inbox!).toHaveAccessibleName(/^Ver solicitudes por agendar .*1\.234/);

    await expect(today!).toContainText('Para hoy');
    await expect(today!.getByText('7', { exact: true })).toBeVisible();
    await expect(today!).toContainText('2 en ruta');
    await expect(today!).not.toContainText('9 en ruta');
    await expect(today!.getByRole('img')).toHaveAccessibleName(
      'Para hoy por avance: Por iniciar 4, En ruta 2, En progreso 1',
    );
    await expect(today!).toHaveAttribute(
      'href',
      `/dashboard/scheduling/agenda?view=list&fromDate=${buildDateInput(0)}`,
    );

    await expect(overdue!).toContainText('Atrasadas');
    await expect(overdue!.getByText('3', { exact: true })).toBeVisible();
    await expect(overdue!).toContainText('2 de días anteriores');
    await expect(overdue!.getByRole('img')).toHaveAccessibleName(
      'Atrasadas por antigüedad: De hoy 1, De días anteriores 2',
    );
    await expect(overdue!).toHaveAttribute(
      'href',
      '/dashboard/scheduling/agenda?view=list&overdue=true',
    );
    await expect(overdue!).toHaveAccessibleName(/^Ver las visitas atrasadas/);

    await expect(upcoming!).toContainText('Próximos 7 días');
    await expect(upcoming!.getByText('6', { exact: true })).toBeVisible();
    await expect(upcoming!).not.toContainText('99');
    await expect(upcoming!).toContainText('3 mañana');
    await expect(upcoming!.getByRole('img')).toHaveAccessibleName(
      /^Visitas de los próximos 7 días: mañana 3, [^,]+ 0, [^,]+ 2, [^,]+ 0, [^,]+ 0, [^,]+ 1, [^,]+ 0$/,
    );
    await expect(upcoming!.locator('[data-day]')).toHaveCount(7);
    await expect(upcoming!).not.toHaveAttribute('href', /./);

    const group = page.getByRole('group', { name: 'Indicadores de Programación' });
    await expect(group).not.toContainText('Activas hoy');
    await expect(group).not.toContainText('En riesgo');
    for (const card of [inbox!, today!, overdue!, upcoming!]) {
      expect(Math.round((await card.boundingBox())!.height)).toBe(122);
    }
  });

  test('sin los repartos del servidor no inventa cifras ni franjas', async ({ page }) => {
    await openAdmin(page);
    const {
      todayBreakdown: _today,
      overdueBreakdown: _overdue,
      upcomingByDay: _days,
      ...legacy
    } = SUMMARY;
    await mockSummary(page, legacy);
    await page.goto(DASHBOARD);

    const cards = cardsOf(page);
    await expect(cards.nth(1)).toContainText('Abiertas de hoy');
    await expect(cards.nth(1).getByRole('img')).toHaveCount(0);
    await expect(cards.nth(2)).toContainText('Fuera de su franja');
    await expect(cards.nth(2).getByRole('img')).toHaveCount(0);
    await expect(cards.nth(3)).toContainText('Sin dato');
    await expect(cards.nth(3)).not.toContainText(/99|\b0\b/);
  });

  test('con `pendingInbox: null` la tarjeta dice «Sin dato», sin enlace, y reintenta', async ({
    page,
  }) => {
    await openAdmin(page);
    const summary = await mockSummary(page, { ...SUMMARY, pendingInbox: null });
    await page.goto(DASHBOARD);

    const card = cardsOf(page).nth(0);
    await expect(card).toContainText('Sin dato');
    await expect(card).not.toContainText(/\d/);
    await expect(card).not.toHaveAttribute('href', /./);
    await expect(cardsOf(page).nth(1)).toContainText('7');
    expect(Math.round((await card.boundingBox())!.height)).toBe(122);

    summary.body = SUMMARY;
    await card.getByRole('button', { name: 'Volver a cargar Por agendar' }).press('Enter');
    await expect(card).toContainText('1.234');
    await expect(card).toBeFocused();
  });

  test('sin ningún resumen leído: cuatro «Sin dato» con reintento, sin ceros', async ({ page }) => {
    await openAdmin(page);
    const summary = await mockSummary(page);
    summary.fail = true;
    await page.goto(DASHBOARD);

    const cards = cardsOf(page);
    for (let index = 0; index < 4; index += 1) {
      await expect(cards.nth(index)).toContainText('Sin dato');
      await expect(
        cards.nth(index).getByRole('button', { name: /^Volver a cargar/ }),
      ).toBeVisible();
      await expect(cards.nth(index)).not.toContainText(/\b0\b/);
      expect(Math.round((await cards.nth(index).boundingBox())!.height)).toBe(122);
    }

    summary.fail = false;
    await cards.nth(2).getByRole('button', { name: 'Volver a cargar Atrasadas' }).press('Enter');
    await expect(cards.nth(2)).toContainText('2 de días anteriores');
    await expect(cards.nth(2)).toBeFocused();
    await expect(cards.nth(0)).toContainText('1.234');
  });

  /** Relectura del tablero desde la propia pantalla: cancelar la visita de la jornada. */
  async function failReread(page: Page) {
    await openAdmin(page, {
      initialEventWindow: { startAt: buildIsoAt(0, 10), endAt: buildIsoAt(0, 11) },
    });
    const summary = await mockSummary(page);
    await page.route(
      (url) => /\/api\/v1\/wfm\/events\/[^/]+$/.test(url.pathname),
      async (route) => {
        if (route.request().method() !== 'DELETE') {
          await route.fallback();
          return;
        }
        await json(route, {});
      },
    );
    await page.goto(DASHBOARD);
    await expect(cardsOf(page).nth(0)).toContainText('1.234');
    const header = page.getByText(/Última lectura a las/).first();
    const readAt = await header.innerText();

    // La hora de lectura tiene precisión de minuto: se avanza el reloj para que un cambio se vea.
    await page.clock.setFixedTime(new Date(Date.now() + 5 * 60_000));
    summary.fail = true;
    await page
      .getByRole('button', { name: /Instalacion inicial de fibra/ })
      .first()
      .click();
    await page.getByRole('button', { name: 'Cancelar visita' }).click();
    await page
      .getByRole('dialog')
      .last()
      .getByRole('button', { name: /^Cancelar visita$|^Sí, cancelar/ })
      .click();
    return { summary, header, readAt };
  }

  test('una relectura fallida conserva las cifras, avisa «Cobertura parcial» y no adelanta la hora', async ({
    page,
  }) => {
    const { summary, header, readAt } = await failReread(page);

    await expect(page.getByText('Cobertura parcial')).toBeVisible();
    await expect(cardsOf(page).nth(0)).toContainText('1.234');
    await expect(cardsOf(page).nth(0)).not.toContainText('Sin dato');
    await expect(header).toHaveText(readAt);

    summary.fail = false;
    await page.getByRole('button', { name: 'Volver a cargar', exact: true }).click();
    await expect(page.getByText('Cobertura parcial')).toHaveCount(0);
    await expect(header).not.toHaveText(readAt);
  });

  test('el aviso de la relectura fallida permanece mientras las cifras sigan viejas', async ({
    page,
  }) => {
    const { summary } = await failReread(page);
    const notice = page.getByText(/No fue posible actualizar el resumen/);
    const retry = page.getByRole('button', { name: 'Volver a cargar', exact: true });
    await expect(notice).toBeVisible();
    await page.waitForTimeout(9_000);
    await expect(notice).toBeVisible({ timeout: 1_000 });
    await expect(retry).toBeVisible({ timeout: 1_000 });

    summary.fail = false;
    await retry.click();
    await expect(page.getByText('Cobertura parcial')).toHaveCount(0);
  });

  test('«Por agendar» abre la bandeja con el mismo total, `scope=open` y un chip que se quita', async ({
    page,
  }) => {
    // Sin sobrescribir nada: el resumen y el listado simulados comparten el predicado de la API.
    const base = buildPendingVisitRequest();
    await openAdmin(page, {
      extraVisitRequests: (['PENDING', 'NEEDS_CONTEXT', 'SCHEDULED', 'CANCELLED'] as const).map(
        (status, index) => ({
          ...base,
          id: `vr-kpi-${index}`,
          title: `Solicitud ${index}`,
          status,
        }),
      ),
    });
    const queries: URLSearchParams[] = [];
    page.on('request', (request) => {
      const url = new URL(request.url());
      if (request.method() === 'GET' && url.pathname.endsWith('/wfm/visit-requests')) {
        queries.push(url.searchParams);
      }
    });
    await page.goto(DASHBOARD);
    const card = cardsOf(page).nth(0);
    await expect(card.locator('.text-kpi')).toHaveText('3');
    queries.length = 0;
    await card.click();

    await expect(page).toHaveURL(/\/pending-visits\?status=OPEN$/);
    await expect(page.getByText('3 solicitudes').first()).toBeVisible();
    expect(queries.at(-1)!.get('scope')).toBe('open');
    expect(queries.at(-1)!.get('status')).toBeNull();
    const statusFilter = page.locator('#pending-visits-status-filter');
    await expect(statusFilter).toContainText('Por agendar');
    const chip = page.getByRole('button', { name: /Solo solicitudes por agendar/ });
    await expect(chip).toBeVisible();

    await chip.press('Enter');
    await expect(statusFilter).toBeFocused();
    await expect(page).not.toHaveURL(/status=/);
    await expect(page.getByText('5 solicitudes').first()).toBeVisible();
    await expect(chip).toHaveCount(0);
    expect(queries.at(-1)!.get('scope')).toBeNull();
    expect(queries.at(-1)!.get('status')).toBeNull();
  });
});

// --- Agenda, lista -----------------------------------------------------------------------------

type EventStatus = MockScheduleEvent['status'];

const STATUS_PLAN: ReadonlyArray<readonly [EventStatus, number]> = [
  ['DRAFT', 1],
  ['SCHEDULED', 2],
  ['RESCHEDULED', 1],
  ['EN_ROUTE', 1],
  ['IN_PROGRESS', 2],
  ['COMPLETED', 3],
  ['CANCELLED', 1],
  ['NO_SHOW', 2],
  ['EXPIRED', 1],
];

function agendaEvents(plan = STATUS_PLAN, dayOffset = 0): MockScheduleEvent[] {
  let index = 0;
  return plan.flatMap(([status, count]) =>
    Array.from({ length: count }, (_, copy) => {
      index += 1;
      const hour = 6 + (index % 12);
      return {
        ...buildInitialEvent(),
        id: `evt-kpi-${dayOffset}-${status}-${copy}`,
        workOrderId: null,
        status,
        title: `Visita ${status} ${copy + 1}`,
        scheduledStartAt: buildIsoAt(dayOffset, hour),
        scheduledEndAt: buildIsoAt(dayOffset, hour + 1),
      };
    }),
  );
}

interface EventsControl {
  data: MockScheduleEvent[];
  /** Total que dice el servidor; sin él, el de las filas entregadas. */
  total: number | null;
  fail: boolean;
  queries: URLSearchParams[];
}

async function mockEvents(page: Page, data = agendaEvents()): Promise<EventsControl> {
  const control: EventsControl = { data, total: null, fail: false, queries: [] };
  await page.route(
    (url) => url.pathname.endsWith('/wfm/events'),
    async (route) => {
      if (route.request().method() !== 'GET') {
        await route.fallback();
        return;
      }
      const query = new URL(route.request().url()).searchParams;
      control.queries.push(query);
      if (control.fail) {
        await json(route, { code: 'E2E_DOWN', message: 'Lectura no disponible' }, 500);
        return;
      }
      const from = Date.parse(query.get('from') ?? '');
      const to = Date.parse(query.get('to') ?? '');
      const status = query.get('status');
      const rows = control.data.filter(
        (event) =>
          (!status || event.status === status) &&
          (Number.isNaN(from) || Date.parse(event.scheduledStartAt) >= from) &&
          (Number.isNaN(to) || Date.parse(event.scheduledStartAt) <= to),
      );
      await json(route, {
        data: rows,
        meta: {
          total: control.total ?? rows.length,
          page: 1,
          limit: 100,
          totalPages: 1,
          hasMore: false,
          nextCursor: null,
        },
      });
    },
  );
  return control;
}

const agendaCards = (page: Page) =>
  page.getByRole('group', { name: 'Cifras de las visitas del rango' });
const agendaCard = (page: Page, group: 'pending' | 'done' | 'missed' | 'total') =>
  agendaCards(page).locator(`[data-group="${group}"]`);
const chips = (page: Page, card: string) =>
  page.getByRole('group', { name: `Reparto de ${card}` }).getByRole('button');
const table = (page: Page) => page.getByRole('table');
const bodyRows = (page: Page) => table(page).locator('tbody tr');
const liveOf = (page: Page) =>
  agendaCards(page).locator('xpath=ancestor::div[2]').locator('[aria-live="polite"]').last();

async function expectList(page: Page, name: RegExp, rows: number) {
  await expect(table(page)).toHaveAccessibleName(name);
  await expect(page.getByRole('region', { name })).toBeVisible();
  await expect(bodyRows(page)).toHaveCount(rows);
}

async function figure(card: Locator, value: string) {
  await expect(card.locator('.text-kpi')).toHaveText(value);
}

async function openList(page: Page, data?: MockScheduleEvent[]) {
  await openAdmin(page);
  const events = await mockEvents(page, data);
  await page.goto(AGENDA_LIST());
  await expect(agendaCards(page)).toBeVisible();
  return events;
}

const pickStatus = (page: Page, label: string) => chooseSelectOption(page, page, 'Estado', label);

test.describe('Agenda · lista con cuatro tarjetas que filtran (v2.62)', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  test('cada tarjeta y cada estado filtran con su total y se quitan', async ({ page }) => {
    await openList(page);

    await expect(agendaCards(page).getByRole('button')).toHaveCount(4);
    await expect(agendaCard(page, 'total')).toHaveAttribute('aria-pressed', 'true');
    await figure(agendaCard(page, 'pending'), '7');
    await figure(agendaCard(page, 'done'), '3');
    await figure(agendaCard(page, 'missed'), '4');
    await figure(agendaCard(page, 'total'), '14');
    await expect(agendaCard(page, 'pending')).toContainText('Siguen abiertas');
    await expect(agendaCard(page, 'done')).toContainText('Visitas terminadas');
    await expect(agendaCard(page, 'missed')).toContainText('No se hicieron');
    await expect(agendaCard(page, 'total')).toContainText('Todo el rango');
    await expect(agendaCard(page, 'pending').getByRole('img')).toHaveAccessibleName(
      'Por atender por estado: Borrador 1, Programada 3, En ruta 1, En progreso 2',
    );
    await expect(agendaCard(page, 'done').getByRole('img')).toHaveAccessibleName(
      'Completadas: Completada 3',
    );
    await expect(agendaCard(page, 'missed').getByRole('img')).toHaveAccessibleName(
      'No realizadas por estado: Cancelada 1, No asistió 2, Vencida 1',
    );
    await expect(agendaCard(page, 'total').getByRole('img')).toHaveAccessibleName(
      'Total por grupo: Por atender 7, Completadas 3, No realizadas 4',
    );
    await expectList(page, /^Visitas de .+: Total$/, 14);

    const groups = [
      [
        'pending',
        'Por atender',
        7,
        [
          ['Borrador', 1],
          ['Programada', 3],
          ['En ruta', 1],
          ['En progreso', 2],
        ],
      ],
      ['done', 'Completadas', 3, [['Completada', 3]]],
      [
        'missed',
        'No realizadas',
        4,
        [
          ['Cancelada', 1],
          ['No asistió', 2],
          ['Vencida', 1],
        ],
      ],
    ] as const;
    for (const [group, label, total, parts] of groups) {
      await agendaCard(page, group).click();
      await expect(agendaCard(page, group)).toHaveAttribute('aria-pressed', 'true');
      await expect(agendaCards(page).locator('[aria-pressed="true"]')).toHaveCount(1);
      await expectList(page, new RegExp(`^Visitas de .+: ${label}$`), total);
      await expect(chips(page, label)).toHaveCount(parts.length);
      for (const [part, count] of parts) {
        const chip = chips(page, label).filter({ hasText: part });
        await expect(chip).toHaveAccessibleName(
          `${part}, ${count === 1 ? '1 visita' : `${count} visitas`}`,
        );
        await chip.click();
        await expect(chip).toHaveAttribute('aria-pressed', 'true');
        await expectList(page, new RegExp(`^Visitas de .+: ${label}, ${part}$`), count);
        await expect(liveOf(page)).toHaveText(
          `${count === 1 ? '1 visita' : `${count} visitas`} en ${label}, ${part}`,
        );
        await chip.click();
        await expect(chip).toHaveAttribute('aria-pressed', 'false');
        await expectList(page, new RegExp(`^Visitas de .+: ${label}$`), total);
      }
    }
    // «Reagendado» cuenta como programada.
    await agendaCard(page, 'pending').click();
    await chips(page, 'Por atender').filter({ hasText: 'Programada' }).click();
    await expect(table(page)).toContainText('Visita RESCHEDULED 1');

    await expect(page.getByText('Todo el rango, sin recortes')).toHaveCount(0);
  });

  test('en «Total», cada tramo elige su tarjeta y le pasa el foco; teclado y anuncio', async ({
    page,
  }) => {
    await openList(page);
    const targets = [
      ['Por atender', 'pending', 7],
      ['Completadas', 'done', 3],
      ['No realizadas', 'missed', 4],
    ] as const;
    for (const [label, group, count] of targets) {
      await agendaCard(page, 'total').press('Enter');
      await chips(page, 'Total').filter({ hasText: label }).press('Enter');
      await expect(agendaCard(page, group)).toBeFocused();
      await expect(agendaCard(page, group)).toHaveAttribute('aria-pressed', 'true');
      await expect(liveOf(page)).toHaveText(`${count} visitas en ${label}`);
    }

    await agendaCard(page, 'pending').focus();
    await page.keyboard.press('Space');
    await expect(agendaCard(page, 'pending')).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Tab');
    await expect(agendaCard(page, 'done')).toBeFocused();
    const outline = await agendaCard(page, 'done').evaluate((node) => {
      const style = getComputedStyle(node);
      return `${style.outlineStyle} ${style.outlineWidth} ${style.boxShadow}`;
    });
    expect(outline).not.toBe('none 0px none');
    await page.keyboard.press('Enter');
    await expectList(page, /^Visitas de .+: Completadas$/, 3);
    await expect(agendaCard(page, 'done')).toBeFocused();
  });

  test('con filtro de estado: entra en su grupo, «Sin dato» y «Fuera del filtro», chips sin conteo', async ({
    page,
  }) => {
    const events = await openList(page);
    await pickStatus(page, 'Completada');

    await expect(agendaCard(page, 'done')).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => events.queries.at(-1)?.get('status')).toBe('COMPLETED');
    await figure(agendaCard(page, 'done'), '3');
    await figure(agendaCard(page, 'total'), '3');
    await expect(agendaCard(page, 'done')).toContainText('Filtro: Completada');
    await expect(agendaCard(page, 'total')).toContainText('Filtro: Completada');
    for (const group of ['pending', 'missed'] as const) {
      await expect(agendaCard(page, group)).toContainText('Sin dato');
      await expect(agendaCard(page, group)).toContainText('Fuera del filtro');
      await expect(agendaCard(page, group)).not.toContainText(/\d/);
      await expect(agendaCard(page, group).getByRole('img')).toHaveCount(0);
      expect(Math.round((await agendaCard(page, group).boundingBox())!.height)).toBe(122);
    }
    await expectList(page, /^Visitas de .+: Completadas$/, 3);

    await agendaCard(page, 'pending').click();
    await expect(agendaCard(page, 'pending')).toHaveAttribute('aria-pressed', 'true');
    await expect(table(page).getByText('Fuera del filtro')).toBeVisible();
    await expect(table(page)).toContainText('El filtro de estado deja solo «Completada».');
    await expect(liveOf(page)).toHaveText('El filtro de estado deja solo «Completada».');
    for (const chip of await chips(page, 'Por atender').all()) {
      await expect(chip).not.toContainText(/\d/);
      await expect(chip).not.toHaveAttribute('aria-label', /./);
    }

    await agendaCard(page, 'total').click();
    await expect(chips(page, 'Total').filter({ hasText: 'Completadas' })).toContainText('3');
    for (const outside of ['Por atender', 'No realizadas']) {
      await expect(chips(page, 'Total').filter({ hasText: outside })).not.toContainText(/\d/);
    }
    await expect(agendaCard(page, 'total').getByRole('img')).toHaveAccessibleName(
      'Total por grupo: Completadas 3',
    );
    await chips(page, 'Total').filter({ hasText: 'No realizadas' }).click();
    await expect(agendaCard(page, 'missed')).toBeFocused();
    await expect(table(page).getByText('Fuera del filtro')).toBeVisible();
  });

  test('carga recortada: aviso, «Solo las cargadas» en las cuatro tarjetas y el grupo sigue elegido', async ({
    page,
  }) => {
    await openAdmin(page);
    const events = await mockEvents(page);
    events.total = 5000;
    await page.goto(AGENDA_LIST());

    await expect(page.getByText('Cobertura parcial')).toBeVisible();
    await expect(page.getByText(/Las cifras cuentan solo las cargadas/)).toBeVisible();
    await expect(agendaCard(page, 'total')).toContainText('Solo las cargadas');
    await figure(agendaCard(page, 'total'), '14');

    await pickStatus(page, 'Cancelada');
    // Contrato §3.33 (2026-12-25): con la carga recortada, «Solo las cargadas» gana a «Filtro: …»
    // también en el grupo que contiene el estado; el grupo entra elegido por el filtro.
    await expect(agendaCard(page, 'missed')).toContainText('Solo las cargadas');
    await expect(agendaCard(page, 'missed')).toHaveAttribute('aria-pressed', 'true');
    await expect(agendaCard(page, 'total')).toContainText('Solo las cargadas');

    await page.waitForTimeout(9_000);
    await expect(page.getByText(/Las cifras cuentan solo las cargadas/)).toBeVisible({
      timeout: 1_000,
    });

    events.total = null;
    await page.getByRole('button', { name: 'Actualizar' }).click();
    await expect(page.getByText('Cobertura parcial')).toHaveCount(0);
    await expect(agendaCard(page, 'total')).toContainText('Filtro: Cancelada');
  });

  test('vacíos: grupo sin visitas y rango vacío, con las cuatro tarjetas en 0', async ({
    page,
  }) => {
    const events = await openList(page, agendaEvents([['COMPLETED', 2]]));
    await agendaCard(page, 'pending').click();
    await expect(table(page).getByText('No hay visitas en este grupo')).toBeVisible();

    events.data = [];
    await page.getByRole('button', { name: 'Actualizar' }).click();
    await expect(table(page).getByText('No hay visitas en el rango')).toBeVisible();
    for (const group of ['pending', 'done', 'missed', 'total'] as const) {
      await figure(agendaCard(page, group), '0');
      expect(Math.round((await agendaCard(page, group).boundingBox())!.height)).toBe(122);
    }
  });

  test('conserva la selección al recargar y la reinicia al cambiar rango o filtro', async ({
    page,
  }) => {
    const events = await openList(page, [...agendaEvents(), ...agendaEvents(STATUS_PLAN, 1)]);
    await agendaCard(page, 'missed').click();
    await chips(page, 'No realizadas').filter({ hasText: 'No asistió' }).click();
    const before = events.queries.length;
    await page.getByRole('button', { name: 'Actualizar' }).click();
    await expect.poll(() => events.queries.length).toBeGreaterThan(before);
    await expectList(page, /^Visitas de .+: No realizadas, No asistió$/, 2);
    await expect(agendaCard(page, 'missed')).toHaveAttribute('aria-pressed', 'true');

    await page.getByRole('button', { name: 'Ir al rango siguiente' }).click();
    await expect(agendaCard(page, 'total')).toHaveAttribute('aria-pressed', 'true');
    await expectList(page, /^Visitas de .+: Total$/, 14);

    await agendaCard(page, 'done').click();
    await pickStatus(page, 'Cancelada');
    await expect(agendaCard(page, 'missed')).toHaveAttribute('aria-pressed', 'true');
    await expectList(page, /^Visitas de .+: No realizadas$/, 1);
  });

  test('volver a un filtro o a un rango anterior no revive la selección', async ({ page }) => {
    await openList(page);
    await agendaCard(page, 'done').click();
    await pickStatus(page, 'Cancelada');
    await expectList(page, /^Visitas de .+: No realizadas$/, 1);
    await pickStatus(page, 'Todos');
    await expectList(page, /^Visitas de .+: Total$/, 14);
    await expect(agendaCard(page, 'total')).toHaveAttribute('aria-pressed', 'true');

    await agendaCard(page, 'missed').click();
    await page.getByRole('button', { name: 'Ir al rango siguiente' }).click();
    await figure(agendaCard(page, 'total'), '0');
    await page.getByRole('button', { name: 'Ir al rango anterior' }).click();
    await expectList(page, /^Visitas de .+: Total$/, 14);
    await expect(agendaCard(page, 'total')).toHaveAttribute('aria-pressed', 'true');
  });

  // Relectura fallida: con otro rango o filtro, error con reintento; con los mismos, aviso.
  const staleNotice = (page: Page) => page.getByText(/No fue posible actualizar las visitas/);
  const loadRetry = (page: Page) =>
    page.getByRole('button', { name: 'Reintentar carga', exact: true });

  test('relectura fallida de «Completada» a «Cancelada»: error en vez de la lista y se repara', async ({
    page,
  }) => {
    const events = await openList(page);
    await pickStatus(page, 'Completada');
    await figure(agendaCard(page, 'total'), '3');

    events.fail = true;
    await pickStatus(page, 'Cancelada');
    await expect(loadRetry(page)).toBeVisible();
    await expect(table(page)).toHaveCount(0);
    await expect(staleNotice(page)).toHaveCount(0);

    events.fail = false;
    await loadRetry(page).click();
    await expect(agendaCard(page, 'total')).toContainText('Filtro: Cancelada');
    await figure(agendaCard(page, 'total'), '1');
    await expect(agendaCard(page, 'missed')).toHaveAttribute('aria-pressed', 'true');
  });

  test('relectura fallida con los mismos filtros: conserva cifras con aviso y se repara', async ({
    page,
  }) => {
    const events = await openList(page);
    events.fail = true;
    await page.getByRole('button', { name: 'Actualizar', exact: true }).click();
    await expect(staleNotice(page)).toBeVisible();
    await figure(agendaCard(page, 'total'), '14');
    await expectList(page, /^Visitas de .+: Total$/, 14);

    events.fail = false;
    await page.getByRole('button', { name: 'Volver a cargar', exact: true }).click();
    await expect(staleNotice(page)).toHaveCount(0);
  });
});

// --- Avisos de lecturas secundarias ------------------------------------------------------------

const SECONDARY_READS = [
  {
    path: '/wfm/eligible-assignees',
    notice: 'No fue posible actualizar el directorio de responsables.',
  },
  {
    path: '/wfm/work-orders',
    notice: 'No fue posible actualizar la lista de órdenes de trabajo.',
  },
  {
    path: '/wfm/visit-requests',
    notice: 'No fue posible actualizar las decisiones pendientes.',
  },
] as const;

test.describe('Programación y Agenda · avisos de lecturas secundarias', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  async function breakReads(page: Page) {
    const failing = new Set<string>(SECONDARY_READS.map((read) => read.path));
    for (const { path } of SECONDARY_READS) {
      await page.route(
        (url) => url.pathname === `/api/v1${path}`,
        async (route) => {
          if (route.request().method() === 'GET' && failing.has(path)) {
            await json(route, { code: 'E2E_DOWN', message: 'Lectura no disponible' }, 500);
            return;
          }
          await route.fallback();
        },
      );
    }
    return failing;
  }

  /** Cada aviso fallido sale una sola vez; los demás, ninguna. */
  async function expectNotices(page: Page, failing: ReadonlySet<string>) {
    for (const { path, notice } of SECONDARY_READS) {
      await expect
        .poll(async () => (await page.locator('main').innerText()).split(notice).length - 1)
        .toBe(failing.has(path) ? 1 : 0);
    }
  }

  for (const [surface, url] of [
    ['el tablero', DASHBOARD],
    ['la Agenda en Día', '/dashboard/scheduling/agenda'],
  ] as const) {
    test(`en ${surface} persisten, no se acumulan y «Volver a cargar» los quita`, async ({
      page,
    }) => {
      await openAdmin(page);
      const failing = await breakReads(page);
      await page.goto(url);
      const retry = page.getByRole('button', { name: 'Volver a cargar', exact: true });
      await expectNotices(page, failing);

      await page.waitForTimeout(9_000);
      await expectNotices(page, failing);

      for (let attempt = 0; attempt < 3; attempt += 1) {
        const reread = page.waitForResponse((response) =>
          response.url().includes('/wfm/eligible-assignees'),
        );
        await retry.click();
        await reread;
        await expectNotices(page, failing);
      }

      failing.delete('/wfm/eligible-assignees');
      await retry.click();
      await expectNotices(page, failing);

      failing.clear();
      await retry.click();
      await expect(page.getByText('Cobertura parcial')).toHaveCount(0);
      await expect(retry).toHaveCount(0);
    });
  }

  test('en una carga normal no aparece ningún aviso', async ({ page }) => {
    await openAdmin(page);
    for (const url of [DASHBOARD, AGENDA_LIST(), '/dashboard/scheduling/agenda']) {
      const events = page.waitForResponse((response) => response.url().includes('/wfm/events'));
      await page.goto(url);
      await events;
      await expect(page.locator('main [aria-busy="true"]')).toHaveCount(0);
      await expect(page.getByText('Cobertura parcial')).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Volver a cargar', exact: true })).toHaveCount(
        0,
      );
    }
  });
});

test('a 375 px «Para hoy» abre el día, sin las tarjetas de la lista y sin desborde', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await openAdmin(page);
  await mockEvents(page, agendaEvents([['SCHEDULED', 2]]));
  await mockSummary(page);
  await page.goto(DASHBOARD);
  await cardsOf(page).nth(1).click();

  await expect(page).toHaveURL(new RegExp(`view=list&fromDate=${buildDateInput(0)}`));
  await expect(page.getByText('Visita SCHEDULED 1').first()).toBeVisible();
  await expect(agendaCards(page)).toHaveCount(0);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});

test('«Para hoy» lleva a la lista de hoy y «Por atender» muestra el mismo número', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openAdmin(page);
  const events = await mockEvents(page, [
    ...agendaEvents([
      ['SCHEDULED', 4],
      ['EN_ROUTE', 2],
      ['IN_PROGRESS', 1],
      ['COMPLETED', 2],
    ]),
    // De mañana: no entra en «hoy».
    ...agendaEvents([['SCHEDULED', 3]], 1),
  ]);
  await mockSummary(page);
  await page.goto(DASHBOARD);
  await cardsOf(page).nth(1).click();

  await expect(page).toHaveURL(new RegExp(`view=list&fromDate=${buildDateInput(0)}`));
  await figure(agendaCard(page, 'pending'), '7');
  await figure(agendaCard(page, 'total'), '9');
  const query = events.queries.at(-1)!;
  expect(Date.parse(query.get('to')!) - Date.parse(query.get('from')!)).toBeLessThanOrEqual(
    24 * 60 * 60 * 1000,
  );
});

// --- Lectura fallida al cambiar de fecha o responsable, y cruce de medianoche -------------------

test.describe('Agenda · reintento tras cambiar de fecha o responsable', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  const retry = (page: Page) => page.getByRole('button', { name: 'Reintentar carga', exact: true });

  for (const [change, apply] of [
    [
      'de fecha',
      (page: Page) => page.getByRole('button', { name: 'Ir al rango siguiente' }).click(),
    ],
    [
      'de responsable',
      (page: Page) => chooseSelectOption(page, page, 'Responsable', 'Luisa Campos'),
    ],
  ] as const) {
    test(`al cambiar ${change} con la lectura caída: error sin cifra, y el reintento deja el foco en el título y lo anuncia`, async ({
      page,
    }) => {
      const events = await openList(page);
      const heading = page.getByRole('heading', { level: 1 });
      // Con lectura buena el subtítulo afirma la cifra.
      await expect(heading.locator('xpath=..')).toContainText('14 visitas');

      events.fail = true;
      await apply(page);
      await expect(retry(page)).toBeVisible();
      // Nada de la lectura anterior se presenta como del rango o filtro nuevo.
      await expect(table(page)).toHaveCount(0);
      await expect(heading.locator('xpath=..')).not.toContainText(/\d+ visitas?\b/);

      events.fail = false;
      await retry(page).click();
      // El botón desaparece al cargar: el foco no puede quedar en `body`.
      await expect(retry(page)).toHaveCount(0);
      await expect(heading).toBeFocused();
      await expect(
        page.locator('[aria-live="polite"]').filter({ hasText: /^Agenda cargada\./ }),
      ).toHaveCount(1);
    });
  }
});

test.describe('Agenda · una visita de 23:00 a 01:00', () => {
  // «Hoy» es el miércoles 2026-12-16 de la empresa: ayer y hoy caen en la misma semana.
  const TODAY = '2026-12-16';
  const YESTERDAY = '2026-12-15';
  const TITLE = 'Visita que cruza la medianoche';

  async function openAgenda(page: Page, query: string) {
    await page.clock.setFixedTime(new Date(`${TODAY}T15:00:00.000Z`));
    await openAdmin(page);
    const visit: MockScheduleEvent = {
      ...buildInitialEvent(),
      id: 'evt-medianoche',
      type: 'MAINTENANCE',
      workOrderId: null,
      title: TITLE,
      scheduledStartAt: `${YESTERDAY}T23:00:00-05:00`,
      scheduledEndAt: `${TODAY}T01:00:00-05:00`,
    };
    // Como la API (y no como el mock base): entra lo que se solapa con el rango, no lo contenido.
    await page.route(
      (url) => url.pathname.endsWith('/wfm/events'),
      async (route) => {
        const params = new URL(route.request().url()).searchParams;
        const from = Date.parse(params.get('from') ?? '');
        const to = Date.parse(params.get('to') ?? '');
        const inRange =
          (Number.isNaN(to) || Date.parse(visit.scheduledStartAt) < to) &&
          (Number.isNaN(from) || Date.parse(visit.scheduledEndAt) > from);
        const data = inRange ? [visit] : [];
        await json(route, {
          data,
          meta: {
            total: data.length,
            page: 1,
            limit: 100,
            totalPages: 1,
            hasMore: false,
            nextCursor: null,
          },
        });
      },
    );
    await page.goto(`/dashboard/scheduling/agenda?${query}`);
  }

  const subtitle = (page: Page) => page.getByRole('heading', { level: 1 }).locator('xpath=..');
  const blocks = (page: Page) => page.getByRole('button', { name: new RegExp(TITLE) });

  for (const [label, query, painted] of [
    ['Día de ayer', `view=day&fromDate=${YESTERDAY}`, 1],
    ['Día de hoy', `view=day&fromDate=${TODAY}`, 1],
    // Semana pinta un tramo en cada día que toca, pero la cuenta es una.
    ['Semana', 'view=week&fromDate=2026-12-14', 2],
  ] as const) {
    test(`${label}: se pinta y se cuenta una sola vez`, async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await openAgenda(page, query);
      await expect(subtitle(page)).toContainText('1 visita ·');
      await expect(blocks(page)).toHaveCount(painted);
    });
  }

  test('Mes: cuenta una sola vez', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openAgenda(page, `view=month&fromDate=${TODAY}`);
    await expect(subtitle(page)).toContainText('1 visita ·');
  });

  test('Lista de hoy: la visita que empezó ayer aparece, una vez', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openAgenda(page, `view=list&fromDate=${TODAY}&toDate=${TODAY}`);
    await expect(subtitle(page)).toContainText('1 visita ·');
    await expect(bodyRows(page)).toHaveCount(1);
    await expect(bodyRows(page)).toContainText(TITLE);
    await figure(agendaCard(page, 'total'), '1');
  });

  test('celular: la visita de ayer aparece en el día de hoy, una vez', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    await openAgenda(page, `view=day&fromDate=${TODAY}&toDate=${TODAY}`);
    await expect(subtitle(page)).toContainText('1 visita ·');
    await expect(page.getByRole('list', { name: 'Agenda por día' }).first()).toContainText(TITLE);
  });
});

test.describe('Agenda · solo visitas atrasadas', () => {
  const OVERDUE_LIST = '/dashboard/scheduling/agenda?view=list&overdue=true';
  const visit = (id: string, title: string, dayOffset: number): MockScheduleEvent => ({
    ...buildInitialEvent(),
    id,
    title,
    workOrderId: null,
    scheduledStartAt: buildIsoAt(dayOffset, 8),
    scheduledEndAt: buildIsoAt(dayOffset, 10),
  });
  // La visita inicial del mock es de mañana: no está atrasada.
  const extraEvents = [
    visit('evt-ayer', 'Visita de ayer', -1),
    visit('evt-antigua', 'Visita de hace meses', -120),
  ];

  test('desde el tablero: solo las atrasadas, de la más antigua a la más reciente, y el chip se quita', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openAdmin(page, { extraEvents });
    await mockSummary(page);
    await page.goto(DASHBOARD);
    await cardsOf(page).nth(2).click();
    await expect(page).toHaveURL(new RegExp('view=list&overdue=true$'));

    const table = page.getByRole('table', { name: 'Visitas atrasadas' });
    const rows = table.locator('tbody tr');
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0)).toContainText('Visita de hace meses');
    await expect(rows.nth(1)).toContainText('Visita de ayer');
    const heading = page.getByRole('heading', { level: 1 });
    await expect(heading.locator('xpath=..')).toContainText('2 visitas atrasadas');
    await expect(page.getByText('Por atender', { exact: true })).toHaveCount(0);

    await page.reload();
    await expect(rows).toHaveCount(2);

    await page.getByRole('button', { name: /Solo visitas atrasadas/ }).click();
    await expect(table).toHaveCount(0);
    await expect(page).not.toHaveURL(/overdue/);
    await expect(heading).toBeFocused();
  });

  test('celular: se ve la lista con la fecha de cada visita', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    await openAdmin(page, { extraEvents });
    await page.goto(OVERDUE_LIST);

    const list = page.getByRole('list', { name: 'Visitas atrasadas' });
    await expect(list.getByRole('listitem')).toHaveCount(2);
    await expect(list.getByRole('listitem').first()).toContainText(/\d{1,2}\/\d{2}\/\d{4}/);
    await expect(page.getByRole('list', { name: 'Agenda por día' })).toHaveCount(0);
  });

  test('sin atrasadas lo dice', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openAdmin(page);
    await page.goto(OVERDUE_LIST);

    await expect(page.getByText('No hay visitas atrasadas.')).toBeVisible();
  });
});

// Con `cacheComponents` la pantalla visitada sigue montada: la dirección manda al volver con clics.
test.describe('La dirección manda al volver a una pantalla', () => {
  const overdueVisit: MockScheduleEvent = {
    ...buildInitialEvent(),
    id: 'evt-atrasada',
    title: 'Visita de ayer',
    workOrderId: null,
    scheduledStartAt: buildIsoAt(-1, 8),
    scheduledEndAt: buildIsoAt(-1, 10),
  };
  const todayVisit: MockScheduleEvent = {
    ...buildInitialEvent(),
    id: 'evt-hoy',
    title: 'Visita de hoy',
    workOrderId: null,
    scheduledStartAt: buildIsoAt(0, 8),
    scheduledEndAt: buildIsoAt(0, 10),
  };
  const menuScheduling = (page: Page) =>
    page.locator('#sidebar').getByRole('link', { name: /^Programación/ });
  const overdueChip = (page: Page) => page.getByRole('button', { name: /Solo visitas atrasadas/ });

  async function openBoard(page: Page): Promise<URLSearchParams[]> {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openAdmin(page, { extraEvents: [overdueVisit, todayVisit] });
    await mockSummary(page);
    const reads: URLSearchParams[] = [];
    page.on('request', (request) => {
      const url = new URL(request.url());
      // `limit=1` son los conteos de pendientes, no la lista. El tablero también lee visitas y, con la
      // CPU lenta, después de pintar las cifras: aquí solo cuentan las lecturas de la agenda.
      if (
        new URL(page.url()).pathname !== DASHBOARD &&
        request.method() === 'GET' &&
        url.pathname.endsWith('/wfm/events') &&
        url.searchParams.get('limit') !== '1'
      ) {
        reads.push(url.searchParams);
      }
    });
    await page.goto(DASHBOARD);
    return reads;
  }

  async function backToBoard(page: Page) {
    await menuScheduling(page).click();
    await expect(page).toHaveURL(/\/dashboard\/scheduling$/);
    await expect(cardsOf(page).nth(2)).toBeVisible();
  }

  test('«Atrasadas» y después «Para hoy»: la lista es la de hoy, sin leer la anterior', async ({
    page,
  }) => {
    const reads = await openBoard(page);
    await cardsOf(page).nth(2).click();
    await expect(overdueChip(page)).toBeVisible();
    await backToBoard(page);

    reads.length = 0;
    await cardsOf(page).nth(1).click();
    await expect(page).toHaveURL(/view=list&fromDate=/);
    const table = page.getByRole('table');
    await expect(table).toContainText('Visita de hoy');
    await expect(table).not.toContainText('Visita de ayer');
    await expect(overdueChip(page)).toHaveCount(0);
    // Ninguna lectura con los filtros de la visita anterior.
    expect(new Set(reads.map((query) => query.get('overdue')))).toEqual(new Set([null]));
  });

  test('quitar el chip y volver a entrar por «Atrasadas» las muestra otra vez', async ({
    page,
  }) => {
    const reads = await openBoard(page);
    await cardsOf(page).nth(2).click();
    await overdueChip(page).click();
    await expect(page).not.toHaveURL(/overdue/);
    await backToBoard(page);

    reads.length = 0;
    await cardsOf(page).nth(2).click();
    await expect(overdueChip(page)).toBeVisible();
    await expect(page.getByRole('table', { name: 'Visitas atrasadas' })).toContainText(
      'Visita de ayer',
    );
    // Ninguna lectura con los filtros de la visita anterior.
    expect(new Set(reads.map((query) => query.get('overdue')))).toEqual(new Set(['true']));
  });

  test('«Por agendar» vuelve a filtrar la bandeja después de quitar su chip', async ({ page }) => {
    await openBoard(page);
    const chip = page.getByRole('button', { name: /Solo solicitudes por agendar/ });
    await cardsOf(page).nth(0).click();
    await chip.click();
    await expect(page).not.toHaveURL(/status=/);
    await backToBoard(page);

    await cardsOf(page).nth(0).click();
    await expect(page).toHaveURL(/status=OPEN/);
    await expect(chip).toBeVisible();
    await expect(page.locator('#pending-visits-status-filter')).toContainText('Por agendar');
  });
});

test.describe('Agenda · la lista cabe', () => {
  const longVisit: MockScheduleEvent = {
    ...buildInitialEvent(),
    id: 'evt-larga',
    title: 'Visita de ayer',
    workOrderId: null,
    type: 'TECHNICAL_VISIT',
    status: 'RESCHEDULED',
    address: 'Transversal 45 # 120 - 85 Interior 3',
    scheduledStartAt: buildIsoAt(-1, 8),
    scheduledEndAt: buildIsoAt(-1, 10),
  };
  const open = async (page: Page, width: number) => {
    await page.setViewportSize({ width, height: 800 });
    await openAdmin(page, { extraEvents: [longVisit] });
    await page.goto('/dashboard/scheduling/agenda?view=list&overdue=true');
  };
  const menu = (page: Page) => page.getByRole('button', { name: 'Más acciones de Visita de ayer' });

  test('a 1024 px la columna «Acción» se ve sin desplazar la tabla', async ({ page }) => {
    await open(page, 1024);
    await expect(menu(page)).toBeVisible();
    const overflow = await page
      .getByRole('table')
      .evaluate((table) => table.parentElement!.scrollWidth - table.parentElement!.clientWidth);
    expect(overflow).toBe(0);
  });

  test('a 1440 px «Seleccionar fecha» va en una línea y entera', async ({ page }) => {
    await open(page, 1440);
    const text = page.getByRole('button', { name: 'Fecha base' }).getByText('Seleccionar fecha');
    const size = await text.evaluate((el) => ({
      height: el.getBoundingClientRect().height,
      cut: el.scrollWidth - el.clientWidth,
    }));
    expect(size.height).toBeLessThan(24);
    expect(size.cut).toBeLessThanOrEqual(0);
  });

  test('a 320 px el «⋯» de la tarjeta va al lado del título', async ({ page }) => {
    await open(page, 320);
    const list = page.getByRole('list', { name: 'Visitas atrasadas' });
    const title = await list
      .getByRole('button', { name: 'Visita de ayer', exact: true })
      .boundingBox();
    const actions = await menu(page).boundingBox();
    expect(Math.abs(actions!.y - title!.y)).toBeLessThan(16);
  });
});
