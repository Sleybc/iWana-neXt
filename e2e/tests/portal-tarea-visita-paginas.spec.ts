/**
 * Tarea y visita como página (ola 5 de adopción de flujos): «Nueva tarea» y «Nueva visita».
 *
 * Lo que Jest no ve: el historial tras guardar, la guardia de salida con «atrás» y enlaces internos, la
 * redirección de los enlaces antiguos `?open=create`, la celda libre de la agenda con sus datos en la URL,
 * el foco de llegada, el alta con aviso y el fallo a medias contra la API simulada, los 390 px con puntero
 * grueso y axe. Criterios: spec 2026-12-13-lenguaje-visual-diferidos-red-tareas §5 (CA-TR-01 a 18).
 * HTTP simulado; datos sintéticos; sin PII.
 *
 * Si `E2E_CAPTURAS_DIR` está definida, además deja capturas de ambas páginas en esa carpeta (revisión visual).
 */
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import type { TaskLinks } from '../../packages/shared/src/contracts/operations/tasks-detail';
import { mockEffectivePermissions } from './helpers/effective-permissions';
import { seedSession, setupMocks } from './helpers/consola-ot-fixtures';
import {
  CRM_EXPEDIENTE_ID,
  CRM_EXPEDIENTE_NAME,
  TECHNICIAN_ID,
  buildInitialEvent,
  seedPortalSession as seedWfmSession,
  setupSchedulingMocks,
} from './helpers/wfm-scheduling-mocks';
import { WFM_ADMIN_PERMISSIONS } from './helpers/effective-permissions';

// ---------------------------------------------------------------------------------------------
// Utilidades comunes
// ---------------------------------------------------------------------------------------------

const CAPTURAS_DIR = process.env['E2E_CAPTURAS_DIR'];
const FORBIDDEN_TEXT = 'No tienes acceso a esta sección';
const TICKET_ID = '3f2b9c1e-5d4a-4b7e-8c6d-1a2b3c4d5e6f';
const FAR_FUTURE_EXPIRY_SECONDS = Math.floor(Date.parse('2030-01-01T00:00:00.000Z') / 1000);
/** Miércoles 16-dic-2026, 10:30 en Bogotá. */
const AGENDA_NOW = '2026-12-16T15:30:00.000Z';
const AGENDA_TODAY = '2026-12-16';

const json = (body: unknown, status = 200) => ({
  status,
  contentType: 'application/json',
  body: JSON.stringify(body),
});

const LIST_META = {
  nextCursor: null,
  total: 1,
  totalIsEstimate: false,
  page: 1,
  limit: 20,
  totalPages: 1,
  hasMore: false,
  mode: 'page',
  capabilities: { randomAccess: true, sortableFields: [] as string[] },
  sort: null,
};

async function capture(page: Page, name: string): Promise<void> {
  if (!CAPTURAS_DIR) return;
  // La barra fija se suelta del borde para que la captura a página completa no tape campos.
  const style = await page.addStyleTag({
    content: '[data-form-action-bar]{position:static !important}',
  });
  // Desde el principio de la página: la cabecera fija no queda a media captura.
  await page.evaluate(() => {
    window.scrollTo(0, 0);
    for (const element of Array.from(document.querySelectorAll<HTMLElement>('*'))) {
      if (element.scrollTop > 0) element.scrollTop = 0;
    }
  });
  await page.screenshot({ path: path.join(CAPTURAS_DIR, `${name}.png`), fullPage: true });
  await style.evaluate((node) => node.remove());
}

/** Cambia el tema y espera a que terminen las transiciones: ni axe ni la captura miden a medio camino. */
async function setTheme(page: Page, theme: 'light' | 'dark'): Promise<void> {
  await page.emulateMedia({ colorScheme: theme });
  await page.evaluate(
    (dark) => document.documentElement.classList.toggle('dark', dark),
    theme === 'dark',
  );
  await page.evaluate(async () => {
    const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    await frame();
    await frame();
    // Las animaciones infinitas (cargas, parpadeos) nunca terminan: se ignoran.
    const finite = document
      .getAnimations()
      .filter((animation) => animation.effect?.getComputedTiming().endTime !== Infinity);
    await Promise.all(finite.map((animation) => animation.finished.catch(() => undefined)));
    await frame();
  });
}

const leaveDialog = (page: Page) => page.getByRole('alertdialog', { name: '¿Salir sin guardar?' });
const unsavedStatus = (page: Page) =>
  page.getByRole('status').filter({ hasText: 'Cambios sin guardar' });

/** Elementos con un nombre visible que el sistema no debe mostrar nunca (CA-TR-10). */
const FORBIDDEN_WORDS =
  /Titulo|ejecucion|Fecha objetivo|Referencia del destinatario|\bNOC\b|ticket/iu;

async function axeViolations(page: Page) {
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  return result.violations;
}

// ---------------------------------------------------------------------------------------------
// «Nueva tarea»: mocks de la bandeja y del alta
// ---------------------------------------------------------------------------------------------

const TASK_USER_ID = 'user-tech-uuid-consola-ola1';
const TASKS_ADMIN_PERMISSIONS = [
  'operations.tasks.read',
  'operations.tasks.create',
  'operations.tasks.manage',
  'operations.tasks.assign',
  'settings.read',
];

interface TaskMocks {
  created: Record<string, unknown>[];
  visitRequests: Record<string, unknown>[];
  /** Cuántas respuestas de la solicitud de visita fallan antes de aceptarla. */
  failVisitRequests: number;
}

function taskRecord(body: Record<string, unknown>) {
  return {
    id: 'aaaaaaaa-0000-4000-8000-000000000001',
    taskNumber: 'TSK-PAG-001',
    status: 'OPEN',
    scheduledRequired: false,
    createdAt: '2026-12-16T10:00:00.000Z',
    ...body,
    responsibleLabel: 'Ana Responsable',
  };
}

async function installTaskMocks(
  page: Page,
  permissions: readonly string[] = TASKS_ADMIN_PERMISSIONS,
): Promise<TaskMocks> {
  const state: TaskMocks = { created: [], visitRequests: [], failVisitRequests: 0 };
  await seedSession(page);
  await setupMocks(page);
  await mockEffectivePermissions(page, {
    userId: TASK_USER_ID,
    role: 'ADMIN',
    effectivePermissions: permissions,
  });
  await page.route('**/api/v1/users/search**', (route) =>
    route.fulfill(
      json({
        data: [{ id: 'user-persona-a', label: 'Ana Responsable', sublabel: 'Operaciones' }],
        total: 1,
      }),
    ),
  );
  await page.route(/\/api\/v1\/tasks\/[^/]+\/(timeline|assignment-history)$/, (route) =>
    route.fulfill(json([])),
  );
  await page.route(/\/api\/v1\/tasks\/[^/]+\/links$/, (route) =>
    route.fulfill(
      json({
        visit: { state: 'NONE' },
        executionOrder: { state: 'NONE' },
        supportTicket: { state: 'NONE' },
      } satisfies TaskLinks),
    ),
  );
  await page.route(/\/api\/v1\/tasks\/aaaaaaaa-0000-4000-8000-000000000001(\?.*)?$/, (route) =>
    route.request().method() === 'GET'
      ? route.fulfill(json(taskRecord(state.created.at(-1) ?? {})))
      : route.fallback(),
  );
  await page.route(/\/api\/v1\/tasks(\?.*)?$/, async (route) => {
    const request = route.request();
    if (request.method() === 'POST') {
      state.created.push(request.postDataJSON() as Record<string, unknown>);
      return route.fulfill(json(taskRecord(state.created.at(-1)!), 201));
    }
    if (request.method() === 'GET') {
      const rows = state.created.map(taskRecord);
      return route.fulfill(
        json({
          data: rows,
          total: rows.length,
          page: 1,
          limit: 20,
          meta: { ...LIST_META, total: rows.length },
        }),
      );
    }
    return route.fallback();
  });
  await page.route('**/api/v1/wfm/visit-requests', async (route) => {
    const request = route.request();
    if (request.method() !== 'POST') return route.fallback();
    if (state.failVisitRequests > 0) {
      state.failVisitRequests -= 1;
      return route.fulfill(
        json({ code: 'E2E_VISIT_REQUEST', message: 'No se pudo registrar la solicitud.' }, 500),
      );
    }
    state.visitRequests.push(request.postDataJSON() as Record<string, unknown>);
    return route.fulfill(json({ id: 'visit-request-pagina-001', status: 'PENDING' }, 201));
  });
  return state;
}

async function fillTask(page: Page, title = 'Revisar nodo de pruebas'): Promise<void> {
  await page.getByLabel('Título').fill(title);
  await page.getByRole('combobox', { name: 'Responsable' }).fill('Ana');
  await page.getByRole('option', { name: /Ana Responsable/u }).click();
  await page.getByRole('combobox', { name: 'Destinatario', exact: true }).click();
  await page.getByRole('option').first().click();
}

const NEW_TASK_URL = '/dashboard/operations/tasks/new';

/** Llega al formulario con una entrada previa en el historial (necesaria para «atrás»). */
async function enterNewTask(page: Page): Promise<void> {
  await page.goto('/dashboard/operations/tasks');
  await page.getByRole('link', { name: 'Nueva tarea' }).first().click();
  await expect(page).toHaveURL(/\/dashboard\/operations\/tasks\/new/u);
  await expect(page.getByRole('heading', { level: 1, name: 'Nueva tarea' })).toBeFocused();
}

test.describe('Nueva tarea', () => {
  test('CA-TR-01/07/10: crea, llega a la bandeja con el detalle abierto y el Toast, y «atrás» no reabre el formulario', async ({
    page,
  }) => {
    const state = await installTaskMocks(page);
    await enterNewTask(page);

    // CA-TR-01: tres secciones por `h2` y la barra «Cancelar» / «Crear tarea»; no hay «Visita» sin visita.
    await expect(page.getByRole('heading', { level: 2, name: 'Datos de la tarea' })).toBeVisible();
    await expect(
      page.getByRole('heading', { level: 2, name: 'Responsable y destinatario' }),
    ).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: 'Visita' })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Crear tarea' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Cancelar' })).toBeVisible();
    // CA-TR-10: ningún texto de la página usa el vocabulario retirado.
    expect(await page.locator('main#main').innerText()).not.toMatch(FORBIDDEN_WORDS);

    await fillTask(page);
    await page.getByRole('button', { name: 'Crear tarea' }).click();

    await expect(page).toHaveURL(
      /\/dashboard\/operations\/tasks\?.*taskId=aaaaaaaa-0000-4000-8000-000000000001/u,
    );
    await expect(page.getByText('Tarea creada.')).toBeVisible();
    await expect(page.getByRole('dialog').getByText('Revisar nodo de pruebas')).toBeVisible();
    // El payload a la API es el de hoy (CA-TR-07).
    expect(state.created).toHaveLength(1);
    expect(state.created[0]).toMatchObject({
      type: 'INTERNAL_OPERATION',
      priority: 'NORMAL',
      title: 'Revisar nodo de pruebas',
      originContext: 'MANUAL',
      ticketId: null,
      responsibleType: 'USER',
      responsibleRefId: 'user-persona-a',
      recipientType: 'INTERNAL_AREA',
      executionMode: 'IMMEDIATE',
      dueAt: null,
      scheduledRequired: false,
    });

    // El formulario se reemplazó en el historial: «atrás» no lo reabre ni pregunta.
    await page.goBack();
    await expect(page).not.toHaveURL(/\/tasks\/new/u);
    await expect(leaveDialog(page)).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Crear tarea' })).toHaveCount(0);
  });

  test('CA-TR-03/04: «Vence» y la sección «Visita» aparecen solo con su modo', async ({ page }) => {
    await installTaskMocks(page);
    await page.goto(NEW_TASK_URL);
    const mode = page.getByRole('combobox', { name: 'Modo de ejecución' });
    await expect(page.getByLabel('Vence')).toHaveCount(0);

    await mode.click();
    await page.getByRole('option', { name: 'Con fecha límite', exact: true }).click();
    await expect(page.getByLabel('Vence')).toBeVisible();
    // Sin valor, crear marca «Vence» y la ayuda de «Visita» sigue oculta.
    await page.getByRole('button', { name: 'Crear tarea' }).click();
    await expect(page.getByText('Elige cuándo vence la tarea.').first()).toBeVisible();

    await mode.click();
    await page.getByRole('option', { name: 'Trabajo de campo', exact: true }).click();
    await expect(page.getByLabel('Vence')).toHaveCount(0);
    await expect(page.getByText('Elige cuándo vence la tarea.')).toHaveCount(0);
    await expect(page.getByRole('heading', { level: 2, name: 'Visita' })).toBeVisible();
    await expect(
      page.getByText('Si no eliges, la tarea se crea sin solicitud de visita.'),
    ).toBeVisible();
  });

  test('CA-TR-05: con dos o más errores el foco va al resumen', async ({ page }) => {
    await installTaskMocks(page);
    await page.goto(NEW_TASK_URL);
    await page.getByRole('button', { name: 'Crear tarea' }).click();
    const summary = page.getByRole('group', { name: /campos por corregir/u });
    await expect(summary).toBeVisible();
    await capture(page, 'tarea-errores-1440');
    await expect(summary).toBeFocused();
  });

  test('CA-TR-05: con un solo error el foco va a ese campo', async ({ page }) => {
    await installTaskMocks(page);
    await page.goto(NEW_TASK_URL);
    await page.getByLabel('Título').fill('Una tarea');
    await page.getByRole('combobox', { name: 'Responsable' }).fill('Ana');
    await page.getByRole('option', { name: /Ana Responsable/u }).click();
    await page.getByRole('combobox', { name: 'Destinatario', exact: true }).click();
    await page.getByRole('option').first().click();
    // Quita el título: queda un solo error y el foco va al campo.
    await page.getByLabel('Título').fill('');
    await page.getByRole('button', { name: 'Crear tarea' }).click();
    await expect(page.getByLabel('Título')).toBeFocused();
  });

  test('CA-TR-10: una tarea guardada con «noc-area» y la etiqueta «NOC» se ve como «Monitoreo operativo» en la tabla y en el detalle', async ({
    page,
  }) => {
    await installTaskMocks(page);
    const saved = {
      id: 'aaaaaaaa-0000-4000-8000-000000000002',
      taskNumber: 'TSK-NOC-001',
      title: 'Revisar enlace troncal',
      status: 'OPEN',
      scheduledRequired: false,
      createdAt: '2026-12-16T10:00:00.000Z',
      recipientType: 'INTERNAL_AREA',
      recipientRefId: 'noc-area',
      recipientLabel: 'NOC',
      responsibleLabel: 'Ana Responsable',
    };
    await page.route(/\/api\/v1\/tasks\/aaaaaaaa-0000-4000-8000-000000000002(\?.*)?$/, (route) =>
      route.request().method() === 'GET' ? route.fulfill(json(saved)) : route.fallback(),
    );
    await page.route(/\/api\/v1\/tasks(\?.*)?$/, (route) =>
      route.request().method() === 'GET'
        ? route.fulfill(
            json({
              data: [saved],
              total: 1,
              page: 1,
              limit: 20,
              meta: { ...LIST_META, total: 1 },
            }),
          )
        : route.fallback(),
    );

    await page.goto('/dashboard/operations/tasks');
    const row = page.getByRole('row').filter({ hasText: 'Revisar enlace troncal' });
    await expect(row).toBeVisible();
    // Con la tabla angosta el destinatario pasa bajo el título (spec 2027-01-01 §4): se ve una vez.
    await expect(row.getByText(/Monitoreo operativo/u).filter({ visible: true })).toHaveCount(1);
    await expect(row.getByText('NOC', { exact: true })).toHaveCount(0);

    await page.goto('/dashboard/operations/tasks?taskId=aaaaaaaa-0000-4000-8000-000000000002');
    const detail = page.getByRole('dialog');
    await expect(detail.getByText('Revisar enlace troncal').first()).toBeVisible();
    await expect(detail.getByText('Monitoreo operativo')).toBeVisible();
    await expect(detail.getByText('NOC', { exact: true })).toHaveCount(0);
  });

  test('D5-3: desde un caso de Mesa de ayuda, «Cancelar» vuelve al caso y el éxito abre la tarea en la bandeja', async ({
    page,
  }) => {
    const state = await installTaskMocks(page);
    const casePath = `/dashboard/assurance/tickets/${TICKET_ID}`;
    const url = `${NEW_TASK_URL}?ticketId=${TICKET_ID}&fromAssurance=1&returnTo=${encodeURIComponent(casePath)}`;

    await page.goto(url);
    await expect(page.getByText('Tarea vinculada a un caso')).toBeVisible();
    await page.getByRole('button', { name: 'Cancelar' }).click();
    await expect(page).toHaveURL(new RegExp(`${casePath}$`, 'u'));

    // Desde el mismo origen, crear abre la tarea en la bandeja (el caso no puede mostrarla abierta).
    await page.goto(url);
    await fillTask(page, 'Seguimiento del caso');
    await page.getByRole('button', { name: 'Crear tarea' }).click();
    await expect(page).toHaveURL(
      /\/dashboard\/operations\/tasks\?.*taskId=aaaaaaaa-0000-4000-8000-000000000001/u,
    );
    expect(state.created[0]).toMatchObject({ ticketId: TICKET_ID, originContext: 'ASSURANCE' });
  });

  test('CA-TR-08: un returnTo fuera de la lista blanca no se sigue', async ({ page }) => {
    await installTaskMocks(page);
    for (const hostile of [
      'https://example.com/captura',
      '//example.com/captura',
      '/dashboard/assurance/tickets/no-es-un-uuid',
      '/dashboard/billing',
    ]) {
      await page.goto(`${NEW_TASK_URL}?returnTo=${encodeURIComponent(hostile)}`);
      await page.getByRole('button', { name: 'Cancelar' }).click();
      await expect(page, `returnTo ${hostile}`).toHaveURL(
        /\/dashboard\/operations\/tasks(\?.*)?$/u,
      );
    }
  });

  test.describe('guardia de salida (R7)', () => {
    for (const kind of ['cancelar', 'enlace', 'atras'] as const) {
      test(`con cambios, «${kind}» pregunta; «Seguir editando» conserva lo escrito y «Salir sin guardar» sale`, async ({
        page,
      }) => {
        const state = await installTaskMocks(page);
        await enterNewTask(page);
        const formUrl = page.url();
        await page.getByLabel('Título').fill('Texto sin guardar');
        await expect(unsavedStatus(page)).toBeVisible();

        const leave = async () => {
          if (kind === 'cancelar') {
            await page.getByRole('button', { name: 'Cancelar' }).click();
          } else if (kind === 'enlace') {
            await page
              .locator('aside#sidebar')
              .locator('a[href^="/dashboard/operations"]')
              .first()
              .click();
          } else {
            await page.goBack();
          }
        };

        await leave();
        const dialog = leaveDialog(page);
        await expect(dialog).toBeVisible();
        await dialog.getByRole('button', { name: 'Seguir editando' }).click();
        await expect(dialog).toHaveCount(0);
        await expect(page).toHaveURL(formUrl);
        await expect(page.getByLabel('Título')).toHaveValue('Texto sin guardar');

        // La guardia sigue armada.
        await leave();
        await expect(dialog).toBeVisible();
        await dialog.getByRole('button', { name: 'Salir sin guardar' }).click();
        await expect(page).not.toHaveURL(/\/tasks\/new/u);
        expect(state.created).toEqual([]);
      });
    }

    test('sin cambios nadie pregunta', async ({ page }) => {
      await installTaskMocks(page);
      await enterNewTask(page);
      await page.getByRole('button', { name: 'Cancelar' }).click();
      await expect(page).toHaveURL(/\/dashboard\/operations\/tasks(\?.*)?$/u);
      await expect(leaveDialog(page)).toHaveCount(0);

      await enterNewTask(page);
      await page.goBack();
      await expect(leaveDialog(page)).toHaveCount(0);
      await expect(page).not.toHaveURL(/\/tasks\/new/u);
    });
  });

  test('fallo a medias: con la visita sin registrar, la tarea existe, sus campos se bloquean y «Continuar» no la duplica', async ({
    page,
  }) => {
    const state = await installTaskMocks(page);
    state.failVisitRequests = 1;
    await page.goto(NEW_TASK_URL);
    await fillTask(page, 'Visita a medias');
    await page.getByRole('combobox', { name: 'Modo de ejecución' }).click();
    await page.getByRole('option', { name: 'Programada', exact: true }).click();
    await page.getByRole('radio', { name: 'Enviar a pendientes' }).click();
    await page.getByRole('button', { name: 'Crear tarea' }).click();

    await expect(
      page.getByText('La tarea se creó, pero no se pudo seguir con la visita'),
    ).toBeVisible();
    expect(state.created).toHaveLength(1);
    await expect(page.getByLabel('Título')).toBeDisabled();
    await expect(page).toHaveURL(/\/tasks\/new/u);
    await capture(page, 'tarea-fallo-a-medias-1440');

    // Salir pide confirmación aunque no haya cambios nuevos: la tarea ya existe.
    await page.getByRole('button', { name: 'Cancelar' }).click();
    await expect(leaveDialog(page)).toBeVisible();
    await leaveDialog(page).getByRole('button', { name: 'Seguir editando' }).click();

    await page.getByRole('button', { name: 'Continuar' }).click();
    await expect(page).toHaveURL(
      /\/dashboard\/scheduling\/pending-visits|\/dashboard\/operations\/tasks/u,
    );
    expect(state.created).toHaveLength(1);
    expect(state.visitRequests).toHaveLength(1);
  });

  test('CA-TR-02: sin permiso de crear, el aviso de acceso restringido y ni formulario ni botón en la bandeja', async ({
    page,
  }) => {
    await installTaskMocks(page, ['operations.tasks.read', 'settings.read']);
    await page.goto('/dashboard/operations/tasks');
    await expect(page.getByRole('heading', { level: 1, name: 'Operaciones' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Nueva tarea' })).toHaveCount(0);

    await page.goto(NEW_TASK_URL);
    await expect(page.getByText(FORBIDDEN_TEXT)).toBeVisible();
    await expect(page.getByRole('heading', { level: 1, name: 'Nueva tarea' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Crear tarea' })).toHaveCount(0);
  });
});

// ---------------------------------------------------------------------------------------------
// «Nueva visita»
// ---------------------------------------------------------------------------------------------

type SchedulingOptions = NonNullable<Parameters<typeof setupSchedulingMocks>[2]>;

interface VisitCalls {
  tasks: Record<string, unknown>[];
  events: Record<string, unknown>[];
  findOrCreate: number;
}

/** Sesión + reloj fijo + mocks de Programación; devuelve lo que la página envía a la API. */
async function openAgenda(
  page: Page,
  options: SchedulingOptions = {},
  path = '/dashboard/scheduling/agenda',
  viewport: { width: number; height: number } | null = { width: 1440, height: 900 },
): Promise<VisitCalls> {
  const calls: VisitCalls = { tasks: [], events: [], findOrCreate: 0 };
  if (viewport) await page.setViewportSize(viewport);
  await page.clock.setFixedTime(new Date(AGENDA_NOW));
  await seedWfmSession(page, 'ADMIN', 'admin-001', FAR_FUTURE_EXPIRY_SECONDS);
  await setupSchedulingMocks(page, 'ADMIN', {
    initialEventWindow: {
      startAt: `${AGENDA_TODAY}T14:00:00.000Z`,
      endAt: `${AGENDA_TODAY}T16:00:00.000Z`,
    },
    ...options,
  });
  // Observa sin interceptar: las respuestas siguen siendo las de `setupSchedulingMocks`.
  page.on('request', (request) => {
    const { pathname } = new URL(request.url());
    if (request.method() !== 'POST') return;
    if (pathname.endsWith('/api/v1/tasks')) calls.tasks.push(request.postDataJSON());
    if (pathname.endsWith('/wfm/events')) calls.events.push(request.postDataJSON());
    if (pathname.endsWith('/find-or-create-installation')) calls.findOrCreate += 1;
  });
  await page.goto(path);
  return calls;
}

const agendaHeading = (page: Page) =>
  page.getByRole('heading', { level: 1, name: 'Agenda', exact: true });
const visitHeading = (page: Page) => page.getByRole('heading', { level: 1, name: 'Nueva visita' });

async function fillVisitTask(page: Page, title: string, withResponsible = true): Promise<void> {
  await page.getByLabel('Título').fill(title);
  if (withResponsible) {
    await page.locator('#task-responsible').fill('Luisa');
    await page.getByRole('option', { name: /Luisa Campos/u }).click();
  }
  await page.getByRole('combobox', { name: 'Destinatario', exact: true }).click();
  await page.getByRole('option').first().click();
}

test.describe('Nueva visita', () => {
  test('CA-TR-11: el botón «Nueva visita» abre la página con el retorno a la agenda, y «Cancelar» vuelve con el foco en su h1', async ({
    page,
  }) => {
    await openAgenda(page);
    await expect(page.getByRole('grid')).toBeVisible();
    const link = page.getByRole('link', { name: 'Nueva visita' });
    await expect(link).toHaveAttribute(
      'href',
      /\/dashboard\/scheduling\/agenda\/new\?.*returnTo=/u,
    );
    await link.click();

    await expect(page).toHaveURL(/\/dashboard\/scheduling\/agenda\/new\?.*returnTo=/u);
    await expect(visitHeading(page)).toBeFocused();
    // CA-TR-15: «Tarea» y «Visita» sin «Paso n de 3»; la orden solo con «Trabajo de campo».
    await expect(page.getByRole('heading', { level: 2, name: 'Tarea' })).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: 'Visita' })).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: /^Orden de trabajo/u })).toHaveCount(
      0,
    );
    await expect(page.getByText(/Paso \d de \d/u)).toHaveCount(0);
    expect(await page.locator('main#main').innerText()).not.toMatch(FORBIDDEN_WORDS);

    await page.getByRole('button', { name: 'Cancelar' }).click();
    await expect(page).toHaveURL(/\/dashboard\/scheduling\/agenda(\?.*)?$/u);
    await expect(page).not.toHaveURL(/\/agenda\/new/u);
    await expect(agendaHeading(page)).toBeFocused();
  });

  test('CA-TR-12: la franja libre de Día abre la página con fecha, hora, duración y técnico prellenados, y la URL lleva solo ids', async ({
    page,
  }) => {
    await openAgenda(page);
    await expect(page.getByRole('grid')).toBeVisible();
    await page
      .getByRole('gridcell', { name: /Luisa Campos, 14:00/u })
      .first()
      .click();

    await expect(page).toHaveURL(/\/dashboard\/scheduling\/agenda\/new\?/u);
    const params = new URL(page.url()).searchParams;
    expect(params.get('date')).toBe(AGENDA_TODAY);
    expect(params.get('start')).toBe('14:00');
    expect(params.get('technicianId')).toBe(TECHNICIAN_ID);
    expect(params.get('duration')).toMatch(/^\d+$/u);
    expect(page.url()).not.toContain('Luisa');
    await expect(visitHeading(page)).toBeVisible();

    await expect(page.getByRole('button', { name: /Fecha de visita/u })).toContainText(
      '16/12/2026',
    );
    await expect(page.getByRole('combobox', { name: 'Hora de llegada' })).toContainText('14:00');
    await expect(page.getByRole('combobox', { name: 'Responsable de agenda' })).toContainText(
      'Luisa Campos',
    );
    const duration = Number(params.get('duration'));
    const quick = page.getByRole('radiogroup', { name: 'Duración rápida' });
    if (duration === 60) {
      await expect(quick.getByRole('radio', { name: '1 h', exact: true })).toBeChecked();
    }
  });

  test('CA-TR-12/16: la franja libre de Semana crea tarea y visita, vuelve a la agenda con el evento abierto, el Toast y el foco', async ({
    page,
  }) => {
    const calls = await openAgenda(page);
    await page.getByRole('radio', { name: 'Semana', exact: true }).click();
    await page.getByRole('gridcell', { name: /^jueves 17 de diciembre, 12:00/u }).click();

    await expect(page).toHaveURL(/\/agenda\/new\?.*date=2026-12-17.*start=12%3A00|start=12:00/u);
    await expect(page.getByRole('button', { name: /Fecha de visita/u })).toContainText(
      '17/12/2026',
    );
    await expect(page.getByRole('combobox', { name: 'Hora de llegada' })).toContainText('12:00');
    // En Semana la celda no trae técnico: se elige en el formulario.
    await fillVisitTask(page, 'Visita de revisión');
    await page.getByRole('button', { name: 'Crear tarea y visita' }).click();

    await expect(page).toHaveURL(/\/dashboard\/scheduling\/agenda\?.*eventId=a0000000-/u);
    await expect(page).not.toHaveURL(/\/agenda\/new/u);
    await expect(page.getByText('Visita creada.')).toBeVisible();
    await expect(page.getByRole('dialog').getByText('Visita de revisión').first()).toBeVisible();
    expect(calls.tasks).toHaveLength(1);
    expect(calls.events).toHaveLength(1);
    expect(calls.events[0]).toMatchObject({
      title: 'Visita de revisión',
      scheduledStartAt: '2026-12-17T17:00:00.000Z',
    });

    // El formulario se reemplazó en el historial: «atrás» no lo reabre.
    await page.goBack();
    await expect(page).not.toHaveURL(/\/agenda\/new/u);
    await expect(leaveDialog(page)).toHaveCount(0);
  });

  test('CA-TR-16/§5.5: al crear, el evento abierto toma el foco de su panel (el h1 de la agenda lo recibe solo al volver sin evento)', async ({
    page,
  }) => {
    await openAgenda(page);
    await expect(page.getByRole('grid')).toBeVisible();
    await page
      .getByRole('gridcell', { name: /Luisa Campos, 14:00/u })
      .first()
      .click();
    await fillVisitTask(page, 'Foco de llegada', false);
    await page.getByRole('button', { name: 'Crear tarea y visita' }).click();
    await expect(page).toHaveURL(/\/dashboard\/scheduling\/agenda\?.*eventId=a0000000-/u);
    const peek = page.getByRole('dialog');
    await expect(peek.getByText('Foco de llegada').first()).toBeVisible();
    await expect.poll(() => peek.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  });

  test('CA-TR-13: el enlace antiguo ?open=create redirige a la página conservando type y expedienteId, en agenda y en scheduling', async ({
    page,
  }) => {
    await openAgenda(page, { enableCrmInstallationFlow: true }, '/dashboard/scheduling');
    for (const base of ['/dashboard/scheduling/agenda', '/dashboard/scheduling']) {
      await page.goto(`${base}?open=create&type=INSTALLATION&expedienteId=${CRM_EXPEDIENTE_ID}`);
      await expect(page, base).toHaveURL(/\/dashboard\/scheduling\/agenda\/new\?/u);
      const params = new URL(page.url()).searchParams;
      expect(params.get('type')).toBe('INSTALLATION');
      expect(params.get('expedienteId')).toBe(CRM_EXPEDIENTE_ID);
      expect(params.has('open')).toBe(false);
      await expect(visitHeading(page)).toBeVisible();
    }
    // Sin parámetros de CRM también redirige, y sin `open=create` no.
    await page.goto('/dashboard/scheduling/agenda?open=create');
    await expect(page).toHaveURL(/\/dashboard\/scheduling\/agenda\/new$/u);
  });

  test('CA-TR-14: con expedienteId verifica CRM una vez; un bloqueo muestra la alerta sin formulario, dice qué falta y ofrece «Volver a la agenda»', async ({
    page,
  }) => {
    await openAgenda(page, { enableCrmInstallationFlow: true });
    // La oportunidad aún no está lista y le faltan datos: la verificación bloquea y los nombra.
    const readiness = {
      canTransition: false,
      blockingRequirements: [
        {
          sectionKey: 'address',
          sectionLabel: 'Dirección',
          fieldKey: 'address',
          fieldLabel: 'Dirección principal',
        },
        {
          sectionKey: 'address',
          sectionLabel: 'Dirección',
          fieldKey: 'stratum',
          fieldLabel: 'Estrato',
        },
      ],
    };
    await page.route(`**/api/v1/crm/expedientes/${CRM_EXPEDIENTE_ID}`, (route) =>
      route.request().method() === 'GET'
        ? route.fulfill(
            json({
              data: {
                id: CRM_EXPEDIENTE_ID,
                status: 'EN_COTIZACION',
                fullName: CRM_EXPEDIENTE_NAME,
                pipelineProgress: 10,
                completenessOverall: 10,
              },
              completeness: { overall: 10, installationReadiness: readiness },
              installationReadiness: readiness,
            }),
          )
        : route.fallback(),
    );

    await page.goto(
      `/dashboard/scheduling/agenda/new?type=INSTALLATION&expedienteId=${CRM_EXPEDIENTE_ID}`,
    );
    const alert = page.getByRole('status').filter({ hasText: 'No se puede agendar esta visita' });
    await expect(alert).toBeVisible();
    await expect(alert).toContainText(
      'Para coordinar la visita, la oportunidad debe pasar a Listo para instalación. Falta: dirección principal y estrato.',
    );
    // CA-8 (spec MOD05 2026-12-29): ningún porcentaje en el aviso.
    await expect(alert).not.toContainText('%');
    expect(await axeViolations(page), 'axe').toEqual([]);
    await capture(page, 'd-aviso-programacion');
    await expect(page.getByRole('button', { name: /Crear tarea/u })).toHaveCount(0);
    await expect(page.getByLabel('Título')).toHaveCount(0);
    // El foco va al bloque de la alerta (§5.5).
    await expect(page.locator('div[tabindex="-1"]').filter({ has: alert })).toBeFocused();

    await page.getByRole('link', { name: 'Volver a la agenda' }).click();
    await expect(page).toHaveURL(/\/dashboard\/scheduling\/agenda(\?.*)?$/u);
    await expect(page).not.toHaveURL(/\/agenda\/new/u);
  });

  test('CA-TR-14: un expediente con evento activo ofrece «Ver evento»; un identificador inválido se avisa sin llamar a CRM', async ({
    page,
  }) => {
    const activeEvent = {
      ...buildInitialEvent(),
      id: 'evt-crm-activo',
      expedienteId: CRM_EXPEDIENTE_ID,
      title: 'Instalación ya agendada',
    };
    const calls = await openAgenda(page, {
      enableCrmInstallationFlow: true,
      extraEvents: [activeEvent],
    });
    await page.goto(
      `/dashboard/scheduling/agenda/new?type=INSTALLATION&expedienteId=${CRM_EXPEDIENTE_ID}`,
    );
    await expect(
      page.getByText('Esta oportunidad ya tiene una visita activa en Programación'),
    ).toBeVisible();
    await expect(page.getByRole('link', { name: 'Ver visita' })).toHaveAttribute(
      'href',
      /eventId=evt-crm-activo/u,
    );
    expect(calls.findOrCreate).toBe(0);

    await page.goto(
      '/dashboard/scheduling/agenda/new?type=INSTALLATION&expedienteId=no-es-un-uuid',
    );
    await expect(
      page.getByText('El identificador de la oportunidad no es válido para abrir el agendamiento.'),
    ).toBeVisible();
    await expect(page.getByLabel('Título')).toHaveCount(0);
  });

  // CA-8 (spec MOD05 2026-12-29): el simulado va con 55 % de avance, así que no hay mínimo.
  test('CA-TR-14: la verificación de CRM corre una sola vez por carga y el formulario llega prellenado', async ({
    page,
  }) => {
    const calls = await openAgenda(page, { enableCrmInstallationFlow: true });
    await page.goto(
      `/dashboard/scheduling/agenda/new?type=INSTALLATION&expedienteId=${CRM_EXPEDIENTE_ID}`,
    );
    await expect(
      page.getByText(`Agendando instalación para ${CRM_EXPEDIENTE_NAME}.`),
    ).toBeVisible();
    await expect(page.getByLabel('Título')).toHaveValue(`Instalación - ${CRM_EXPEDIENTE_NAME}`);
    // Con instalación, el modo es «Trabajo de campo» y la orden de trabajo se ofrece prendida.
    await expect(
      page.getByRole('heading', { level: 2, name: 'Orden de trabajo (opcional)' }),
    ).toBeVisible();
    expect(calls.findOrCreate).toBe(1);
    await capture(page, 'visita-instalacion-crm-1440');
  });

  const CRM_FORM_URL =
    `/dashboard/scheduling/agenda/new?type=INSTALLATION&expedienteId=${CRM_EXPEDIENTE_ID}` +
    `&date=2026-12-17&start=09:00&duration=120&technicianId=${TECHNICIAN_ID}`;

  test('CA-TR-16: con avisos la página se queda, no permite reenviar y el foco va al aviso', async ({
    page,
  }) => {
    const calls = await openAgenda(page, { enableCrmInstallationFlow: true });
    // El expediente no acepta pasar a «instalación agendada»: la tarea y la visita ya existen.
    await page.route(`**/api/v1/crm/expedientes/${CRM_EXPEDIENTE_ID}/status`, (route) =>
      route.fulfill(
        json({ code: 'E2E_CRM_STATUS', message: 'El expediente no pudo cambiar de estado.' }, 409),
      ),
    );
    await page.goto(CRM_FORM_URL);
    await expect(page.getByLabel('Título')).toHaveValue(`Instalación - ${CRM_EXPEDIENTE_NAME}`);
    await page.getByRole('combobox', { name: 'Destinatario', exact: true }).click();
    await page.getByRole('option').first().click();
    await page.getByRole('button', { name: 'Crear tarea y visita' }).click();

    const warning = page.getByRole('status').filter({ hasText: 'La visita se creó con un aviso' });
    await expect(warning).toBeVisible();
    await expect(warning).toContainText(
      'La tarea se creó, pero no fue posible actualizar la oportunidad automáticamente.',
    );
    await expect(page).toHaveURL(/\/agenda\/new/u);
    await expect(page.locator('div[tabindex="-1"]').filter({ has: warning })).toBeFocused();
    // No permite reenviar: ni botón de envío ni segunda llamada a la API.
    await expect(page.getByRole('button', { name: /Crear tarea|Completar visita/u })).toHaveCount(
      0,
    );
    await expect(page.getByRole('link', { name: 'Ir a la agenda' })).toHaveAttribute(
      'href',
      /eventId=a0000000-/u,
    );
    await expect(page.getByRole('link', { name: 'Ver tarea' })).toHaveAttribute(
      'href',
      /\/dashboard\/operations\/tasks\?taskId=/u,
    );
    expect(calls.tasks).toHaveLength(1);
    expect(calls.events).toHaveLength(1);
    await capture(page, 'visita-alta-con-aviso-1440');
    await page.setViewportSize({ width: 390, height: 844 });
    await capture(page, 'visita-alta-con-aviso-390');

    // Salir ya no pide confirmación: no hay nada por guardar.
    await page.getByRole('link', { name: 'Ir a la agenda' }).click();
    await expect(page).toHaveURL(/\/dashboard\/scheduling\/agenda\?.*eventId=a0000000-/u);
    await expect(leaveDialog(page)).toHaveCount(0);
    expect(calls.events).toHaveLength(1);
  });

  test('fallo a medias: la tarea existe, sus campos se bloquean y «Completar visita» reintenta sin crear otra tarea', async ({
    page,
  }) => {
    const calls = await openAgenda(page);
    await page.goto(
      `/dashboard/scheduling/agenda/new?date=2026-12-17&start=12:00&duration=60&technicianId=${TECHNICIAN_ID}`,
    );
    let failEvent = true;
    await page.route('**/api/v1/wfm/events', async (route) => {
      if (route.request().method() === 'POST' && failEvent) {
        failEvent = false;
        return route.fulfill(
          json({ code: 'E2E_EVENT', message: 'No se pudo guardar la visita en la agenda.' }, 500),
        );
      }
      return route.fallback();
    });
    await fillVisitTask(page, 'Visita a medias', false);
    await page.getByRole('button', { name: 'Crear tarea y visita' }).click();

    await expect(page.getByText('La tarea se creó, pero falta completar la visita')).toBeVisible();
    await expect(page.getByLabel('Título')).toBeDisabled();
    expect(calls.tasks).toHaveLength(1);
    await capture(page, 'visita-fallo-a-medias-1440');

    // Salir pide confirmación aunque no haya cambios nuevos: la tarea ya existe.
    await page.getByRole('button', { name: 'Cancelar' }).click();
    await expect(leaveDialog(page)).toBeVisible();
    await leaveDialog(page).getByRole('button', { name: 'Seguir editando' }).click();

    await page.getByRole('button', { name: 'Completar visita' }).click();
    await expect(page).toHaveURL(/\/dashboard\/scheduling\/agenda\?.*eventId=a0000000-/u);
    await expect(page.getByText('Visita creada.')).toBeVisible();
    expect(calls.tasks.length, 'el reintento no crea otra tarea').toBe(1);
  });

  test('CA-TR-05: con dos o más errores el foco va al resumen y se captura el estado de error', async ({
    page,
  }) => {
    await openAgenda(page, {}, '/dashboard/scheduling/agenda/new', {
      width: 1440,
      height: 900,
    });
    await expect(page.getByRole('heading', { level: 1, name: 'Nueva visita' })).toBeFocused();
    await page.getByRole('button', { name: 'Crear tarea y visita' }).click();
    const summary = page.getByRole('group', { name: /campos por corregir/u });
    await expect(summary).toBeVisible();
    await capture(page, 'visita-errores-1440');
    await expect(summary).toBeFocused();
  });

  test('CA-TR-02/11: sin las tres claves, acceso restringido y ni botón ni formulario', async ({
    page,
  }) => {
    const withoutManage = WFM_ADMIN_PERMISSIONS.filter((key) => key !== 'operations.tasks.manage');
    await openAgenda(page, { effectivePermissions: withoutManage });
    await expect(page.getByRole('grid')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Nueva visita' })).toHaveCount(0);

    await page.goto('/dashboard/scheduling/agenda/new');
    await expect(page.getByText(FORBIDDEN_TEXT)).toBeVisible();
    await expect(visitHeading(page)).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Crear tarea/u })).toHaveCount(0);
  });
});

// ---------------------------------------------------------------------------------------------
// 390 px con puntero grueso (CA-TR-18) y axe (claro y oscuro)
// ---------------------------------------------------------------------------------------------

const PAGES = [
  {
    key: 'tarea',
    heading: 'Nueva tarea',
    url: NEW_TASK_URL,
    install: async (page: Page) => {
      await installTaskMocks(page);
    },
  },
  {
    key: 'visita',
    heading: 'Nueva visita',
    url: `/dashboard/scheduling/agenda/new?date=2026-12-17&start=12:00&duration=60&technicianId=${TECHNICIAN_ID}`,
    install: async (page: Page) => {
      // Sin fijar el viewport: lo decide la prueba (1440 px o 390 px con puntero grueso).
      await openAgenda(page, {}, '/dashboard/scheduling/agenda/new', null);
    },
  },
] as const;

for (const target of PAGES) {
  test.describe(`${target.heading} · a11y y capturas`, () => {
    for (const theme of ['light', 'dark'] as const) {
      test(`axe sin violaciones en ${theme === 'light' ? 'claro' : 'oscuro'} a 1440 px, con la sección de visita abierta`, async ({
        page,
      }) => {
        await target.install(page);
        await page.setViewportSize({ width: 1440, height: 900 });
        if (target.key === 'tarea') {
          await page.goto(target.url);
          await page.getByRole('combobox', { name: 'Modo de ejecución' }).click();
          await page.getByRole('option', { name: 'Trabajo de campo', exact: true }).click();
        } else {
          await page.goto(target.url);
          await page.getByRole('combobox', { name: 'Modo de ejecución' }).click();
          await page.getByRole('option', { name: 'Trabajo de campo', exact: true }).click();
        }
        await expect(page.getByRole('heading', { level: 1, name: target.heading })).toBeVisible();
        await expect(page.getByRole('heading', { level: 2, name: 'Visita' })).toBeVisible();
        await setTheme(page, theme);
        // La captura va antes: si axe falla, queda la evidencia de lo que se midió.
        await capture(page, `${target.key}-1440-${theme === 'light' ? 'claro' : 'oscuro'}`);
        expect(await axeViolations(page), 'axe').toEqual([]);
      });
    }
  });
}

test.describe('Nueva visita · orden de trabajo activada', () => {
  test('axe sin violaciones en oscuro a 1440 px con la orden de trabajo activada', async ({
    page,
  }) => {
    await openAgenda(page, {}, '/dashboard/scheduling/agenda/new');
    await page.goto(
      `/dashboard/scheduling/agenda/new?date=2026-12-17&start=12:00&duration=60&technicianId=${TECHNICIAN_ID}`,
    );
    await expect(page.getByRole('heading', { level: 1, name: 'Nueva visita' })).toBeVisible();
    await page.getByRole('combobox', { name: 'Modo de ejecución' }).click();
    await page.getByRole('option', { name: 'Trabajo de campo', exact: true }).click();
    await page.getByRole('switch', { name: 'Crear orden de trabajo' }).click();
    await expect(page.getByLabel('Resumen de la orden')).toBeVisible();
    await setTheme(page, 'dark');
    await capture(page, 'visita-orden-1440-oscuro');
    expect(await axeViolations(page), 'axe').toEqual([]);
  });
});

test.describe('390 px con puntero grueso (CA-TR-18)', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  // Los segmentos de `SegmentedControl` miden 40 px dentro de un grupo de 44: se mide el grupo.
  const smallControls = (scope: Locator) =>
    scope.evaluate((root) => {
      const selector =
        'button, a[href], input:not([type="checkbox"]):not([type="hidden"]), select, textarea, [role="combobox"], [role="radiogroup"]';
      return Array.from(root.querySelectorAll<HTMLElement>(selector))
        .filter((element) => {
          const rect = element.getBoundingClientRect();
          const style = getComputedStyle(element);
          return (
            element.getAttribute('role') !== 'radio' &&
            rect.width > 1 &&
            rect.height > 1 &&
            style.visibility !== 'hidden' &&
            !element.closest('[aria-hidden="true"]') &&
            !element.classList.contains('sr-only')
          );
        })
        .map((element) => ({
          name:
            element.getAttribute('aria-label') ??
            element.textContent?.trim().slice(0, 40) ??
            element.tagName,
          height: Math.round(element.getBoundingClientRect().height * 10) / 10,
        }))
        .filter((control) => control.height < 43.5);
    });

  /** Una columna: todos los campos comparten el borde izquierdo. */
  const fieldLefts = (scope: Locator) =>
    scope.evaluate((root) => {
      const selector =
        'input:not([type="checkbox"]):not([type="hidden"]):not([type="radio"]), select, textarea, [role="combobox"]';
      const lefts = Array.from(root.querySelectorAll<HTMLElement>(selector))
        .filter((element) => {
          const rect = element.getBoundingClientRect();
          return rect.width > 1 && rect.height > 1 && !element.closest('[aria-hidden="true"]');
        })
        .map((element) => Math.round(element.getBoundingClientRect().left));
      return [...new Set(lefts)];
    });

  /**
   * Cada control visible queda dentro de los bordes de su card y los desplazamientos internos (el
   * grupo de duraciones) quedan contenidos: `scrollWidth` del documento no ve lo que un contenedor
   * recorta. Devuelve lo que se sale, con cuánto.
   */
  const outsideCard = (scope: Locator) =>
    scope.evaluate((root) => {
      const TOLERANCE = 1;
      const controls =
        'button, a[href], input:not([type="hidden"]), select, textarea, [role="combobox"], [role="radiogroup"]';
      const scrolls = (element: HTMLElement) => {
        const { overflowX } = getComputedStyle(element);
        return overflowX !== 'visible' && element.scrollWidth > element.clientWidth + TOLERANCE;
      };
      const visible = (element: HTMLElement) => {
        const rect = element.getBoundingClientRect();
        return (
          rect.width > 1 &&
          rect.height > 1 &&
          getComputedStyle(element).visibility !== 'hidden' &&
          !element.closest('[aria-hidden="true"]') &&
          !element.classList.contains('sr-only')
        );
      };
      const label = (element: HTMLElement) =>
        element.getAttribute('aria-label') ??
        element.textContent?.trim().slice(0, 40) ??
        element.tagName;
      const found: { name: string; excess: number }[] = [];
      const cards = Array.from(root.querySelectorAll<HTMLElement>('[class*="group/card"]'));
      for (const card of cards) {
        const box = card.getBoundingClientRect();
        const excessOf = (element: HTMLElement) => {
          const rect = element.getBoundingClientRect();
          return Math.max(box.left - rect.left, rect.right - box.right);
        };
        // Desplazamientos internos: el contenedor entero cabe en la card.
        for (const element of Array.from(card.querySelectorAll<HTMLElement>('*'))) {
          if (!visible(element) || !scrolls(element)) continue;
          const excess = excessOf(element);
          if (excess > TOLERANCE) found.push({ name: `desplazamiento: ${label(element)}`, excess });
        }
        for (const element of Array.from(card.querySelectorAll<HTMLElement>(controls))) {
          if (!visible(element)) continue;
          // Dentro de un desplazamiento interno, lo que queda fuera de vista es el scroll, no el borde.
          let inner = false;
          for (let up = element.parentElement; up && up !== card; up = up.parentElement) {
            if (scrolls(up)) inner = true;
          }
          if (inner) continue;
          const excess = excessOf(element);
          if (excess > TOLERANCE) found.push({ name: label(element), excess });
        }
      }
      return found.map((item) => ({ ...item, excess: Math.round(item.excess) }));
    });

  const noOverflow = (page: Page) =>
    page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

  const actionBarPinned = async (page: Page) => {
    const bar = page.locator('[data-form-action-bar]');
    await expect(bar).toHaveAttribute('data-stuck', 'true');
    const box = await bar.boundingBox();
    expect(box?.width).toBe(390);
    expect((box?.y ?? 0) + (box?.height ?? 0)).toBeGreaterThanOrEqual(843);
    expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(844.5);
  };

  for (const target of PAGES) {
    for (const theme of ['light', 'dark'] as const) {
      test(`${target.heading} (${theme === 'light' ? 'claro' : 'oscuro'}): una columna, sin desborde, barra fija y controles de 44 px o más`, async ({
        page,
      }) => {
        await target.install(page);
        await page.goto(target.url);
        await page.getByRole('combobox', { name: 'Modo de ejecución' }).click();
        await page.getByRole('option', { name: 'Trabajo de campo', exact: true }).click();
        const heading = page.getByRole('heading', { level: 1, name: target.heading });
        await expect(heading).toBeVisible();
        await setTheme(page, theme);
        await actionBarPinned(page);
        const main = page.locator('main#main');
        expect(await smallControls(main)).toEqual([]);
        expect(await fieldLefts(main)).toHaveLength(1);
        expect(await outsideCard(main)).toEqual([]);
        expect(await noOverflow(page)).toBe(true);
        // La barra: «Crear…» y «Cancelar» ocupan el ancho.
        const save = await page.getByRole('button', { name: /^Crear tarea/u }).boundingBox();
        expect(save?.width).toBeGreaterThan(120);
        await capture(page, `${target.key}-390-${theme === 'light' ? 'claro' : 'oscuro'}`);
      });
    }
  }
});

test.describe('«Nueva visita» no conserva la visita anterior', () => {
  test('otra franja libre abre el formulario con su hora, no con la de la franja anterior', async ({
    page,
  }) => {
    await openAgenda(page);
    const slot = (time: string) =>
      page.getByRole('gridcell', { name: new RegExp(`Luisa Campos, ${time}`, 'u') }).first();
    const arrival = page.getByRole('combobox', { name: 'Hora de llegada' });
    await slot('14:00').click();
    await expect(arrival).toContainText('14:00');
    await page.getByRole('button', { name: 'Cancelar' }).click();
    await expect(agendaHeading(page)).toBeVisible();

    await slot('16:00').click();
    await expect(page).toHaveURL(/start=16%3A00/u);
    await expect(arrival).toContainText('16:00');
  });
});
