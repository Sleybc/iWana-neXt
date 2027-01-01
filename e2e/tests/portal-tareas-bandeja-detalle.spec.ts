/**
 * Bandeja y detalle de tareas del portal: criterios CA-1 a CA-11 de la spec
 * `2027-01-01-mod11-bandeja-tareas-ux` §9 (paso 1).
 * HTTP simulado; datos ficticios; sin PII.
 */
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page, type Route } from '@playwright/test';
import { mockCompanyZone } from './helpers/company-time';
import { mockEffectivePermissions } from './helpers/effective-permissions';
import { seedPortalSession } from './helpers/portal-session';

const uid = (n: number) => `aaaaaaaa-0000-4000-8000-${String(n).padStart(12, '0')}`;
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

function task(n: number, patch: Record<string, unknown> = {}) {
  return {
    id: uid(100 + n),
    taskNumber: `TSK-EJEMPLO-${String(n).padStart(4, '0')}`,
    type: 'FIELD_VISIT',
    status: 'OPEN',
    priority: 'NORMAL',
    title: `Revisar caja ${n}`,
    description: null,
    ticketId: null as string | null,
    responsibleType: 'USER',
    responsibleRefId: uid(9),
    responsibleLabel: 'Técnico de ejemplo A',
    recipientType: 'SUBSCRIBER',
    recipientRefId: uid(8),
    recipientLabel: 'Cliente de ejemplo 1',
    executionMode: 'FIELD_SERVICE',
    scheduledRequired: false,
    dueAt: new Date(Date.now() + 60 * 86_400_000).toISOString(),
    createdAt: '2026-12-28T14:00:00.000Z',
    ...patch,
  };
}

interface Options {
  rows?: ReturnType<typeof task>[];
  permissions?: readonly string[];
  openWork?: boolean;
}

async function open(page: Page, path: string, options: Options = {}) {
  const rows = options.rows ?? Array.from({ length: 20 }, (_, index) => task(index + 1));
  const unexpected: string[] = [];
  const listSearches: string[] = [];
  await seedPortalSession(page, { token: TOKEN, tenantSlug: 'tenant-test' });
  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace(/^.*\/api\/v1/u, '');
    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

    if (path === '/auth/me') {
      return json({ data: { sub: ME, role: 'ADMIN', type: 'tenant', tenantId: uid(2) } });
    }
    if (path === '/tasks') {
      listSearches.push(url.search);
      const limit = Number(url.searchParams.get('limit') ?? 20);
      const data = rows.filter((row) =>
        (['status', 'type', 'responsibleRefId', 'ticketId'] as const).every(
          (key) => !url.searchParams.get(key) || row[key] === url.searchParams.get(key),
        ),
      );
      const meta = {
        total: data.length,
        page: 1,
        limit,
        totalPages: Math.max(1, Math.ceil(data.length / limit)),
        hasMore: data.length > limit,
        mode: 'page',
        capabilities: { randomAccess: true, sortableFields: [] },
        sort: null,
        nextCursor: null,
        totalIsEstimate: false,
      };
      return json({ data: data.slice(0, limit), total: data.length, page: 1, limit, meta });
    }
    if (path === '/tasks/execution-orders') {
      const data = options.openWork
        ? [{ id: uid(800), number: 'OTE-EJEMPLO-0007', status: 'IN_PROGRESS', schedule: null }]
        : [];
      return json({ data, meta: { total: data.length } });
    }
    if (/^\/tasks\/[^/]+\/(timeline|assignment-history)$/u.test(path)) return json([]);
    const one = /^\/tasks\/([^/]+)$/u.exec(path);
    if (one) return json(rows.find((row) => row.id === one[1]) ?? {});
    if (path === '/wfm/visit-requests') {
      if (request.method() === 'POST') return json({ id: uid(700), status: 'PENDING' }, 201);
      const items = options.openWork
        ? [{ id: uid(700), status: 'PENDING', createdAt: '2026-12-30T14:00:00.000Z' }]
        : [];
      return json({ items });
    }
    if (path === '/users/search') return json({ data: [], total: 0 });
    if (path === `/assurance/tickets/${CASE_ID}`) {
      return json({ id: CASE_ID, ticketNumber: 'TCK-EJEMPLO-0003' });
    }
    if (request.method() !== 'GET' || /^\/(tasks|wfm|assurance|crm)\//u.test(path)) {
      // El resumen de agenda lo pide el marco del portal, no la bandeja.
      if (path !== '/wfm/dashboard/summary') unexpected.push(`${request.method()} ${path}`);
    }
    return json({ data: [] });
  });
  await mockEffectivePermissions(page, {
    userId: ME,
    role: 'ADMIN',
    effectivePermissions: options.permissions ?? ADMIN,
  });
  await mockCompanyZone(page);
  await page.goto(path);
  return { unexpected, listSearches };
}

const BASE = '/dashboard/operations/tasks';
const dialog = (page: Page) => page.getByRole('dialog').first();
const rowTitle = (page: Page, n: number) =>
  page.getByRole('table').getByRole('button', { name: `Revisar caja ${n}`, exact: true });

const overflow = (page: Page) =>
  page.evaluate(() => {
    const table = document.querySelector('table');
    const box = table?.getClientRects().length ? table.parentElement : null;
    return {
      page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      table: box ? box.scrollWidth - box.clientWidth : 0,
    };
  });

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
  });

  test('CA-2: a 1440×900 se ven al menos 7 filas con título de una línea', async ({ page }) => {
    await open(page, BASE);
    await expect(rowTitle(page, 20)).toBeAttached();

    const visible = await page
      .locator('tbody tr')
      .evaluateAll(
        (rows) =>
          rows.filter((row) => row.getBoundingClientRect().bottom <= window.innerHeight).length,
      );
    expect(visible).toBeGreaterThanOrEqual(7);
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

  test('CA-5: cola, caso y detalle quedan en la URL y sobreviven a recargar', async ({ page }) => {
    const rows = [task(1, { status: 'BLOCKED', ticketId: CASE_ID }), task(2)];
    const { listSearches } = await open(page, `${BASE}?ticketId=${CASE_ID}`, { rows });
    await expect(page.getByText('Caso TCK-EJEMPLO-0003')).toBeVisible();

    await page.getByRole('button', { name: 'Bloqueadas', exact: true }).click();
    await expect(page).toHaveURL(/status=BLOCKED/u);
    await rowTitle(page, 1).click();
    await expect(page).toHaveURL(new RegExp(`taskId=${uid(101)}`, 'u'));
    await page.reload();

    await expect(dialog(page).getByRole('heading', { name: 'Revisar caja 1' })).toBeVisible();
    expect(listSearches.at(-1)).toContain(`ticketId=${CASE_ID}`);
    expect(listSearches.at(-1)).toContain('status=BLOCKED');
  });

  test('CA-5: el tamaño de página de la URL sobrevive a recargar', async ({ page }) => {
    const { listSearches } = await open(page, `${BASE}?limit=50`);
    await expect(rowTitle(page, 1)).toBeVisible();

    expect(listSearches.at(-1)).toContain('limit=50');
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

  test('CA-9: resolver y cancelar con visita y orden abiertas avisan antes', async ({ page }) => {
    await open(page, `${BASE}?taskId=${uid(101)}`, {
      rows: [task(1, { status: 'IN_PROGRESS' })],
      openWork: true,
    });

    for (const [action, keep, verb] of [
      ['Resolver', 'Cancelar', 'Resolver'],
      ['Cancelar tarea', 'Mantener la tarea', 'Cancelar'],
    ] as const) {
      await page.getByRole('button', { name: 'Más acciones' }).click();
      await page.getByRole('menuitem', { name: action }).click();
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
      const violations = async (state: string) => {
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
      };
      const found = await violations('bandeja');

      await page.getByRole('button', { name: /Más filtros/u }).click();
      found.push(...(await violations('filtros')));

      // Contrato DS §3.41.1, CA 14 y 17: en un cajón, la trampa de Tab no saca el foco de «Reintentar».
      const failSearch = (route: Route) => route.fulfill({ status: 500, json: {} });
      await page.route(/\/api\/v1\/users\/search/u, failSearch);
      const filters = page.getByRole('dialog', { name: 'Más filtros' });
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

      const choose = async (item: string) => {
        await page.getByRole('button', { name: 'Más acciones' }).click();
        await page.getByRole('menuitem', { name: item }).click();
      };
      await choose('Resolver');
      await expect(page.getByRole('alertdialog')).toBeVisible();
      found.push(...(await violations('confirmación')));
      await page.getByRole('alertdialog').getByRole('button', { name: 'Cancelar' }).click();
      await choose('Editar');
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

      await choose('Reasignar');
      const reassign = page.getByRole('dialog', { name: 'Reasignar tarea' });
      await expect(reassign).toBeVisible();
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
  }
});
