/**
 * Empresas (`/tenants`): tarjetas que filtran el directorio
 * (contrato DS 2026-12-08, «Consola de plataforma», v2.63). API simulada, sin PII.
 */
import { expect, test, type Page } from '@playwright/test';
import {
  loginAsPlatformAdmin,
  loginToDashboard,
  setupWebApiMocks,
  type WebTenantMock,
} from './helpers/web-api-mocks';

const FIGURES = 'Cifras de empresas';

function tenant(index: number, status: string, name = `Empresa ${index}`): WebTenantMock {
  const createdAt = new Date(Date.UTC(2026, 0, 1) + index * 60_000).toISOString();
  return {
    id: `tenant-${String(index).padStart(4, '0')}`,
    name,
    slug: `empresa-${index}`,
    schemaName: `tenant_empresa_${index}`,
    status,
    contactEmail: `hash:contact-${index}`,
    maxSubscribers: 100,
    settings: {},
    createdAt,
    updatedAt: createdAt,
  };
}

const series = (count: number, status: string, from: number) =>
  Array.from({ length: count }, (_, index) => tenant(from + index, status));

const park = (): WebTenantMock[] => [
  ...series(3, 'ACTIVE', 100),
  ...series(2, 'PROVISIONING', 200),
  tenant(300, 'PROVISIONING_FAILED', 'Andina Fallida'),
  ...series(2, 'SUSPENDED', 400),
  tenant(500, 'MARKED_FOR_DELETION'),
  tenant(600, 'INACTIVE', 'Andina Inactiva'),
];

const figures = (page: Page) => page.getByRole('group', { name: FIGURES });
const card = (page: Page, label: string) =>
  figures(page).getByRole('button', { name: new RegExp(`^${label}`) });
const figure = (page: Page, label: string) => card(page, label).locator('.text-kpi');
const parts = (page: Page, label: string) =>
  page.getByRole('group', { name: `Reparto de ${label}` });
const chip = (page: Page, group: string, part: string) =>
  parts(page, group).getByRole('button', { name: new RegExp(`^${part}, `) });
/** Apunta cada vez que un aviso `role="alert"` de la página aparece o cambia de texto. */
async function watchAlerts(page: Page) {
  await page.addInitScript(() => {
    const log: string[] = [];
    const seen = new WeakMap<Element, string>();
    (window as unknown as { __alerts: string[] }).__alerts = log;
    new MutationObserver(() => {
      for (const node of document.querySelectorAll('[role="alert"]')) {
        const text = node.textContent?.trim() ?? '';
        if (text && seen.get(node) !== text) {
          seen.set(node, text);
          log.push(text);
        }
      }
    }).observe(document, { childList: true, subtree: true, characterData: true });
  });
}
const figureAlerts = async (page: Page) =>
  (await page.evaluate(() => (window as unknown as { __alerts: string[] }).__alerts)).filter(
    (text) => text.includes('las cifras'),
  );
const focusedText = (page: Page) => page.evaluate(() => document.activeElement?.textContent ?? '');
const rows = (page: Page, name: string) => page.getByRole('table', { name }).locator('tbody tr');
const announcement = (page: Page) =>
  page.getByRole('status').filter({ hasText: / en |Actualizando/ });
const companies = (count: number) => `${count} empresa${count === 1 ? '' : 's'}`;

async function open(page: Page, query = '') {
  await loginAsPlatformAdmin(page);
  await page.goto(`/tenants${query}`);
  await expect(page.getByRole('heading', { name: 'Empresas', exact: true })).toBeVisible();
}

function trackLists(page: Page) {
  const log: URL[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    // El Inicio pide las 5 últimas aparte.
    if (url.pathname.endsWith('/api/v1/tenants') && url.searchParams.get('limit') === '100') {
      log.push(url);
    }
  });
  return log;
}

test.describe('Empresas: tarjetas y directorio', () => {
  test.beforeEach(setupWebApiMocks({ tenants: park(), onUnhandledApiRoute: '404' }));

  const CARDS = [
    ['Activas', 3, 'ACTIVE', [['Activas', 3, 'ACTIVE']]],
    ['En configuración', 2, 'PROVISIONING', [['En configuración', 2, 'PROVISIONING']]],
    [
      'Requieren atención',
      4,
      'PROVISIONING_FAILED,SUSPENDED,MARKED_FOR_DELETION',
      [
        ['Con error', 1, 'PROVISIONING_FAILED'],
        ['Suspendidas', 2, 'SUSPENDED'],
        ['En eliminación', 1, 'MARKED_FOR_DELETION'],
      ],
    ],
    ['Total', 10, null, [['Inactivas', 1, 'INACTIVE']]],
  ] as const;

  test('cada tarjeta y chip abre una lista con su mismo total', async ({ page }) => {
    const lists = trackLists(page);
    await open(page);
    await expect(card(page, 'Total')).toHaveAttribute('aria-pressed', 'true');
    await expect(card(page, 'Requieren atención')).toContainText('2 suspendidas');

    for (const [label, total, statuses, chips] of [...CARDS].reverse()) {
      await card(page, label).click();
      await expect(card(page, label)).toHaveAttribute('aria-pressed', 'true');
      await expect(figure(page, label)).toHaveText(String(total));
      await expect(rows(page, `Empresas: ${label}`)).toHaveCount(total);
      expect(lists.at(-1)!.searchParams.get('status')).toBe(statuses);

      for (const [part, count, status] of chips) {
        const button = chip(page, label, part);
        await expect(button).toHaveAccessibleName(`${part}, ${companies(count)}`);
        await button.click();
        await expect(button).toHaveAttribute('aria-pressed', 'true');
        await expect(card(page, label)).toHaveAttribute('aria-pressed', 'true');
        await expect(rows(page, `Empresas: ${label}, ${part}`)).toHaveCount(count);
        await expect(announcement(page)).toHaveText(`${companies(count)} en ${label}, ${part}`);
        expect(lists.at(-1)!.searchParams.get('status')).toBe(status);
        await button.click();
        await expect(button).toHaveAttribute('aria-pressed', 'false');
        await expect(card(page, label)).toHaveAttribute('aria-pressed', 'true');
        await expect(rows(page, `Empresas: ${label}`)).toHaveCount(total);
      }
      // Pulsar la tarjeta elegida no la quita.
      await card(page, label).click();
      await expect(card(page, label)).toHaveAttribute('aria-pressed', 'true');
    }
  });

  test('en «Total», los chips que equivalen a una tarjeta la eligen y le pasan el foco', async ({
    page,
  }) => {
    await open(page);
    for (const [label, total] of [
      ['Activas', 3],
      ['En configuración', 2],
      ['Requieren atención', 4],
    ] as const) {
      await card(page, 'Total').click();
      await chip(page, 'Total', label).press('Enter');
      await expect(card(page, label)).toHaveAttribute('aria-pressed', 'true');
      await expect(card(page, label)).toBeFocused();
      await expect(rows(page, `Empresas: ${label}`)).toHaveCount(total);
    }
  });

  for (const [query, label, part, total] of [
    ['?status=ACTIVE', 'Activas', null, 3],
    ['?status=PROVISIONING', 'En configuración', null, 2],
    ['?status=PROVISIONING_FAILED', 'Requieren atención', 'Con error', 1],
    ['?status=SUSPENDED', 'Requieren atención', 'Suspendidas', 2],
    ['?status=MARKED_FOR_DELETION', 'Requieren atención', 'En eliminación', 1],
    ['?status=INACTIVE', 'Total', 'Inactivas', 1],
    ['?status=NO_EXISTE', 'Total', null, 10],
  ] as const) {
    test(`dirección antigua ${query}`, async ({ page }) => {
      await open(page, query);
      await expect(card(page, label)).toHaveAttribute('aria-pressed', 'true');
      if (part) {
        await expect(chip(page, label, part)).toHaveAttribute('aria-pressed', 'true');
      } else {
        await expect(parts(page, label).getByRole('button', { pressed: true })).toHaveCount(0);
      }
      await expect(rows(page, `Empresas: ${label}${part ? `, ${part}` : ''}`)).toHaveCount(total);
    });
  }

  test('los enlaces del Inicio abren su tarjeta o su tramo', async ({ page }) => {
    await loginToDashboard(page);
    await page
      .getByRole('region', { name: 'Pulso de plataforma' })
      .getByRole('link', { name: /^Empresas activas/ })
      .click();
    await expect(card(page, 'Activas')).toHaveAttribute('aria-pressed', 'true');
    await expect(rows(page, 'Empresas: Activas')).toHaveCount(3);

    await page.getByRole('link', { name: 'Centro de control', exact: true }).click();
    await page.locator('main a[href="/tenants?status=SUSPENDED"]').click();
    await expect(chip(page, 'Requieren atención', 'Suspendidas')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(rows(page, 'Empresas: Requieren atención, Suspendidas')).toHaveCount(2);

    // Segundo enlace hacia la pantalla ya visitada: manda la dirección, no el estado anterior.
    await page.getByRole('link', { name: 'Centro de control', exact: true }).click();
    await page.locator('main a[href="/tenants?status=INACTIVE"]').click();
    await expect(chip(page, 'Total', 'Inactivas')).toHaveAttribute('aria-pressed', 'true');
    await expect(rows(page, 'Empresas: Total, Inactivas')).toHaveCount(1);
  });

  test('la búsqueda mueve cifras y lista a la vez y conserva la tarjeta', async ({ page }) => {
    await open(page, '?group=attention');
    await expect(rows(page, 'Empresas: Requieren atención')).toHaveCount(4);
    await page.getByRole('searchbox', { name: 'Buscar empresa' }).fill('Andina');

    await expect(figure(page, 'Total')).toHaveText('2');
    await expect(figure(page, 'Requieren atención')).toHaveText('1');
    await expect(figure(page, 'Activas')).toHaveText('0');
    await expect(card(page, 'Requieren atención')).toHaveAttribute('aria-pressed', 'true');
    await expect(card(page, 'Total')).toContainText('Con esta búsqueda');
    await expect(rows(page, 'Empresas: Requieren atención')).toHaveCount(1);
    await expect(announcement(page)).toHaveText('1 empresa en Requieren atención');

    await card(page, 'Activas').click();
    await expect(page.getByText('Sin empresas con estos filtros')).toBeVisible();
    await expect(page.getByText('Ajusta la búsqueda o elige «Total».')).toBeVisible();
    await expect(page.getByRole('searchbox', { name: 'Buscar empresa' })).toHaveValue('Andina');

    await page.getByRole('searchbox', { name: 'Buscar empresa' }).fill('');
    await expect(figure(page, 'Total')).toHaveText('10');
    await expect(rows(page, 'Empresas: Activas')).toHaveCount(3);
    await expect(card(page, 'Activas')).toHaveAttribute('aria-pressed', 'true');
  });

  test('un grupo sin empresas dice que el grupo está vacío', async ({ page }) => {
    await page.route('**/api/v1/tenants?**', async (route) => {
      if (!new URL(route.request().url()).searchParams.get('status')) return route.fallback();
      await route.fulfill({ json: { data: [] } });
    });
    await open(page);
    await card(page, 'Activas').click();
    await expect(page.getByText('No hay empresas en este grupo')).toBeVisible();
    await expect(page.getByText('Elige «Total» para ver todo el directorio.')).toBeVisible();
  });
});

test.describe('Empresas: acciones, páginas y parque vacío', () => {
  const tenants = park();
  const big = [...series(120, 'ACTIVE', 1000), ...series(3, 'SUSPENDED', 2000)];

  test.describe('suspender y reactivar', () => {
    test.beforeEach(setupWebApiMocks({ tenants, onUnhandledApiRoute: '404' }));

    const ACTIONS = [
      ['ACTIVE', 'Suspender', 'Suspender empresa', 'Sí, suspender'],
      ['SUSPENDED', 'Reactivar', 'Reactivar empresa', 'Sí, reactivar'],
      ['INACTIVE', 'Reactivar', 'Reactivar empresa', 'Sí, reactivar'],
      ['MARKED_FOR_DELETION', 'Restaurar', 'Reactivar empresa', 'Sí, reactivar'],
    ] as const;

    const openItem = async (page: Page, how: 'ratón' | 'teclado', name: string) => {
      const menu = page.getByRole('button', { name: 'Abrir menú de acciones' }).first();
      const item = page.getByRole('menuitem', { name });
      if (how === 'ratón') {
        await menu.click();
        await item.click();
      } else {
        await menu.press('Enter');
        await item.press('Enter');
      }
    };
    /** Da tiempo a una navegación indebida antes de comprobar que no la hubo. */
    const expectStillOnList = async (page: Page) => {
      await page.waitForTimeout(600);
      await expect(page).toHaveURL(/\/tenants\?status=/);
    };

    for (const how of ['ratón', 'teclado'] as const) {
      for (const [status, item, title, confirm] of ACTIONS) {
        test(`«${item}» (${status}) abre su confirmación sin salir del directorio (${how})`, async ({
          page,
        }) => {
          await open(page, `?status=${status}`);
          await openItem(page, how, item);
          const dialog = page
            .getByRole('alertdialog', { name: title })
            .or(page.getByRole('dialog', { name: title }));
          await expect(dialog).toBeVisible();
          await expectStillOnList(page);
          await expect(dialog.getByRole('button', { name: confirm })).toBeVisible();
          // Cancelar tampoco abre la ficha.
          await dialog.getByRole('button', { name: 'Cancelar' }).click();
          await expect(dialog).toHaveCount(0);
          await expectStillOnList(page);
        });
      }

      test(`«Reintentar configuración» actúa sin salir del directorio (${how})`, async ({
        page,
      }) => {
        let retried = 0;
        await page.route('**/api/v1/tenants/*/retry-provisioning', async (route) => {
          retried += 1;
          await route.fulfill({ status: 409, json: {} });
        });
        await open(page, '?status=PROVISIONING_FAILED');
        await openItem(page, how, 'Reintentar configuración');
        await expect.poll(() => retried).toBe(1);
        await expectStillOnList(page);
      });

      test(`«Ver configuración» sí abre la ficha (${how})`, async ({ page }) => {
        await open(page, '?status=ACTIVE');
        await openItem(page, how, 'Ver configuración');
        await expect(page).toHaveURL(/\/tenants\/tenant-\d+\/settings$/);
      });
    }

    test('el clic en la fila sigue abriendo la ficha', async ({ page }) => {
      await open(page, '?status=ACTIVE');
      const row = rows(page, 'Empresas: Activas').first();
      await row.getByText('Activa', { exact: true }).click();
      await expect(page).toHaveURL(/\/tenants\/tenant-\d+\/settings$/);
    });

    test('refrescan las cifras y la lista', async ({ page }) => {
      await page.route('**/api/v1/tenants/*/*', async (route) => {
        const match = /tenants\/([^/]+)\/(suspend|activate)$/.exec(route.request().url());
        if (!match || route.request().method() !== 'PATCH') return route.fallback();
        const row = tenants.find((item) => item.id === match[1])!;
        row.status = match[2] === 'suspend' ? 'SUSPENDED' : 'ACTIVE';
        await route.fulfill({ json: { data: row } });
      });
      await open(page, '?status=ACTIVE&group=active');
      await expect(rows(page, 'Empresas: Activas, Activas')).toHaveCount(3);

      const act = async (item: string, confirm: string) => {
        await page.getByRole('button', { name: 'Abrir menú de acciones' }).first().click();
        await page.getByRole('menuitem', { name: item }).click();
        await page.getByRole('button', { name: confirm }).click();
      };

      await act('Suspender', 'Sí, suspender');
      await expect(page.getByText('Empresa suspendida.')).toBeVisible();
      await expect(figure(page, 'Activas')).toHaveText('2');
      await expect(figure(page, 'Requieren atención')).toHaveText('5');
      await expect(rows(page, 'Empresas: Activas, Activas')).toHaveCount(2);

      await card(page, 'Requieren atención').click();
      await chip(page, 'Requieren atención', 'Suspendidas').click();
      await expect(rows(page, 'Empresas: Requieren atención, Suspendidas')).toHaveCount(3);
      await act('Reactivar', 'Sí, reactivar');
      await expect(page.getByText('Empresa reactivada.')).toBeVisible();
      await expect(figure(page, 'Activas')).toHaveText('3');
      await expect(figure(page, 'Requieren atención')).toHaveText('4');
      await expect(rows(page, 'Empresas: Requieren atención, Suspendidas')).toHaveCount(2);
    });
  });

  test.describe('cargar más', () => {
    test.beforeEach(setupWebApiMocks({ tenants: big, onUnhandledApiRoute: '404' }));

    test('no duplica filas aunque entre una empresa nueva entre páginas', async ({ page }) => {
      const lists = trackLists(page);
      await open(page);
      await expect(figure(page, 'Total')).toHaveText('123');
      await expect(rows(page, 'Empresas: Total')).toHaveCount(100);
      await expect(page.getByText('100 empresas cargadas')).toBeVisible();

      // Una alta entre la primera y la segunda página desplaza el corte una fila.
      big.push(tenant(3000, 'ACTIVE', 'Recién llegada'));
      await page.getByRole('button', { name: 'Cargar más' }).click();
      await expect(page.getByRole('button', { name: 'Cargar más' })).toHaveCount(0);
      expect(lists.at(-1)!.searchParams.get('offset')).toBe('100');

      const slugs = await rows(page, 'Empresas: Total').locator('span.font-mono').allInnerTexts();
      expect(new Set(slugs).size).toBe(slugs.length);
      expect(slugs.length).toBe(123);
      await expect(page.getByText('123 empresas', { exact: true })).toBeVisible();
      big.pop();
    });

    test('cambiar de tarjeta con una página pendiente no mezcla filas', async ({ page }) => {
      let release = () => {};
      await page.route('**/api/v1/tenants?**', async (route) => {
        if (new URL(route.request().url()).searchParams.get('offset') !== '100') {
          return route.fallback();
        }
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        await route.fallback();
      });
      await open(page);
      await page.getByRole('button', { name: 'Cargar más' }).click();
      await card(page, 'Requieren atención').click();
      await expect(rows(page, 'Empresas: Requieren atención')).toHaveCount(3);
      release();
      await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 300)));
      await expect(rows(page, 'Empresas: Requieren atención')).toHaveCount(3);
    });
  });

  test.describe('parque vacío', () => {
    test.beforeEach(setupWebApiMocks({ tenants: [], onUnhandledApiRoute: '404' }));

    test('cuatro tarjetas en cero y el vacío con su llamada', async ({ page }) => {
      await open(page);
      for (const label of ['Activas', 'En configuración', 'Requieren atención', 'Total']) {
        await expect(figure(page, label)).toHaveText('0');
        expect((await card(page, label).boundingBox())!.height).toBe(122);
      }
      await expect(page.getByText('Aún no hay empresas registradas')).toBeVisible();
      await expect(page.getByRole('link', { name: 'Registrar primera empresa' })).toBeVisible();
    });
  });
});

test.describe('Empresas: fallos y respuestas desordenadas', () => {
  const tenants = park();
  test.beforeEach(setupWebApiMocks({ tenants, onUnhandledApiRoute: '404' }));

  const COUNTS = /\/api\/v1\/tenants\/status-counts/;
  const LIST = /\/api\/v1\/tenants\?/;
  const fail = { status: 503, json: {} };
  const LABELS = ['Activas', 'En configuración', 'Requieren atención', 'Total'];

  test('fallan las cifras: sin ningún 0, los chips siguen y la lista también', async ({ page }) => {
    let down = true;
    await page.route(COUNTS, (route) => (down ? route.fulfill(fail) : route.fallback()));
    await open(page);
    await expect(page.getByText('No se pudieron cargar las cifras')).toBeVisible();
    for (const label of LABELS) {
      await expect(card(page, label)).toContainText('Sin dato');
      await expect(card(page, label)).not.toContainText(/\d/);
      expect((await card(page, label).boundingBox())!.height).toBe(122);
    }
    await expect(parts(page, 'Total').getByRole('button')).toHaveCount(4);
    await expect(parts(page, 'Total')).not.toContainText(/\d/);
    await expect(rows(page, 'Empresas: Total')).toHaveCount(10);
    await card(page, 'Activas').click();
    await expect(rows(page, 'Empresas: Activas')).toHaveCount(3);
    // El fallo lo dice la alerta; el anuncio solo nombra el grupo, para no repetirlo.
    await expect(announcement(page)).toHaveText('Empresas en Activas');

    down = false;
    await page.getByRole('button', { name: 'Volver a cargar' }).press('Enter');
    await expect(figure(page, 'Activas')).toHaveText('3');
    await expect(card(page, 'Activas')).toBeFocused();
  });

  test('cifras no cargadas: una sola alerta y el foco queda en el aviso si el reintento falla', async ({
    page,
  }) => {
    await watchAlerts(page);
    let down = true;
    await page.route(COUNTS, (route) => (down ? route.fulfill(fail) : route.fallback()));
    await open(page);
    const alert = page.getByRole('alert').filter({ hasText: 'No se pudieron cargar las cifras' });
    await expect(alert).toHaveCount(1);
    await expect(rows(page, 'Empresas: Total')).toHaveCount(10);
    await card(page, 'Activas').click();
    await expect(rows(page, 'Empresas: Activas')).toHaveCount(3);
    await expect(alert).toHaveCount(1);
    expect(await figureAlerts(page)).toHaveLength(1);

    await page.getByRole('button', { name: 'Volver a cargar' }).press('Enter');
    await expect.poll(async () => (await figureAlerts(page)).length).toBe(2);
    await expect(alert).toHaveCount(1);
    await expect.poll(() => focusedText(page)).toContain('No se pudieron cargar las cifras');

    down = false;
    await page.getByRole('button', { name: 'Volver a cargar' }).press('Enter');
    await expect(figure(page, 'Activas')).toHaveText('3');
    await expect(card(page, 'Activas')).toBeFocused();
  });

  test('falla el listado: las cifras siguen y su reintento relee las dos', async ({ page }) => {
    let down = true;
    await page.route(LIST, (route) => (down ? route.fulfill(fail) : route.fallback()));
    await open(page);
    await expect(page.getByRole('button', { name: 'Reintentar' })).toBeVisible();
    await expect(figure(page, 'Total')).toHaveText('10');
    await expect(page.getByRole('button', { name: 'Volver a cargar' })).toHaveCount(0);
    await expect(page.getByText('Aún no hay empresas registradas')).toHaveCount(0);
    await expect(page.getByText(/^0 empresas/)).toHaveCount(0);
    down = false;
    await page.getByRole('button', { name: 'Reintentar' }).press('Enter');
    await expect(rows(page, 'Empresas: Total')).toHaveCount(10);
    await expect(page.getByRole('heading', { name: 'Directorio' })).toBeFocused();
  });

  test('fallan los dos: un solo «Reintentar» que recupera ambos', async ({ page }) => {
    let down = true;
    await page.route(COUNTS, (route) => (down ? route.fulfill(fail) : route.fallback()));
    await page.route(LIST, (route) => (down ? route.fulfill(fail) : route.fallback()));
    await open(page);
    await expect(page.getByText('No se pudieron cargar las cifras')).toBeVisible();
    await expect(page.getByRole('button', { name: /Reintentar|Volver a cargar/ })).toHaveCount(1);
    down = false;
    await page.getByRole('button', { name: 'Reintentar' }).click();
    await expect(figure(page, 'Total')).toHaveText('10');
    await expect(rows(page, 'Empresas: Total')).toHaveCount(10);
  });

  test('relectura fallida tras suspender: el aviso dura más de 9 s y se reintenta', async ({
    page,
  }) => {
    let down = false;
    await page.route(COUNTS, (route) => (down ? route.fulfill(fail) : route.fallback()));
    await page.route('**/api/v1/tenants/*/suspend', (route) =>
      route.fulfill({ json: { data: {} } }),
    );
    await watchAlerts(page);
    await open(page, '?status=ACTIVE');
    await expect(figure(page, 'Total')).toHaveText('10');
    down = true;
    await page.getByRole('button', { name: 'Abrir menú de acciones' }).first().click();
    await page.getByRole('menuitem', { name: 'Suspender' }).click();
    await page.getByRole('button', { name: 'Sí, suspender' }).click();

    const notice = page.getByText('No se pudieron actualizar las cifras', { exact: true });
    await expect(notice).toBeVisible();
    await expect(figure(page, 'Total')).toHaveText('10');
    // Permanencia: la regla pide que el aviso no caduque por temporizador.
    await page.waitForTimeout(9_500);
    await expect(notice).toBeVisible();
    await expect(page.getByText('Empresa suspendida.')).toHaveCount(0);
    // Se anunció una sola vez.
    expect(await figureAlerts(page)).toHaveLength(1);

    await page.getByRole('button', { name: 'Volver a cargar' }).press('Enter');
    await expect(page.getByRole('button', { name: 'Volver a cargar' })).toBeEnabled();
    await expect.poll(() => focusedText(page)).toContain('No se pudieron actualizar las cifras');
    await expect(
      page.getByRole('alert').filter({ hasText: 'No se pudieron actualizar las cifras' }),
    ).toHaveCount(1);

    down = false;
    await page.getByRole('button', { name: 'Volver a cargar' }).click();
    await expect(notice).toHaveCount(0);
    await expect(card(page, 'Activas')).toBeFocused();
  });

  async function hold(page: Page, pattern: RegExp, matches: (url: URL) => boolean) {
    const pending: (() => void)[] = [];
    let held = 0;
    let delivered = 0;
    await page.route(pattern, async (route) => {
      if (!matches(new URL(route.request().url()))) return route.fallback();
      held += 1;
      await new Promise<void>((resolve) => pending.push(resolve));
      await route.fallback();
      delivered += 1;
    });
    return {
      waitHeld: () => expect.poll(() => held).toBeGreaterThan(0),
      release: async () => {
        pending.splice(0).forEach((resolve) => resolve());
        await expect.poll(() => delivered).toBe(held);
        await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 200)));
      },
    };
  }

  test('una lista atrasada de otra tarjeta no pisa la vigente', async ({ page }) => {
    await open(page);
    await expect(rows(page, 'Empresas: Total')).toHaveCount(10);
    const late = await hold(page, LIST, (url) => url.searchParams.get('status') === 'ACTIVE');
    await card(page, 'Activas').click();
    await late.waitHeld();
    await card(page, 'En configuración').click();
    await expect(rows(page, 'Empresas: En configuración')).toHaveCount(2);
    await late.release();
    await expect(rows(page, 'Empresas: En configuración')).toHaveCount(2);
  });

  test('unas cifras atrasadas de otra búsqueda no pisan las vigentes', async ({ page }) => {
    await open(page);
    await expect(figure(page, 'Total')).toHaveText('10');
    const late = await hold(page, COUNTS, (url) => url.searchParams.get('search') === 'And');
    const box = page.getByRole('searchbox', { name: 'Buscar empresa' });
    await box.fill('And');
    await late.waitHeld();
    // Sin las cifras de la búsqueda nueva no se muestran las anteriores ni un 0.
    await expect(figures(page).locator('article[aria-busy="true"]')).toHaveCount(4);
    await expect(figures(page)).not.toContainText(/\d/);
    await box.fill('Andina Inactiva');
    await expect(figure(page, 'Total')).toHaveText('1');
    await late.release();
    await expect(figure(page, 'Total')).toHaveText('1');
  });
});
