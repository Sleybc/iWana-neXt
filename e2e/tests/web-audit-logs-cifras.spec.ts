/**
 * Historial de cambios (`/audit-logs`): tarjetas que filtran el listado
 * (contrato DS 2026-12-08, «Consola de plataforma», v2.63). API simulada, sin PII.
 */
import { expect, test, type Page, type Request } from '@playwright/test';
import { loginAsPlatformAdmin, setupWebApiMocks } from './helpers/web-api-mocks';

test.use({ timezoneId: 'America/Bogota' });

const HOUR = 3_600_000;
const FIGURES = 'Cifras del historial';

type Seed = [action: string, hoursAgo: number, changed?: string];

function entries(prefix: string, seeds: Seed[], actor = 'Operador demo') {
  return seeds.map(([action, hoursAgo, changed], index) => ({
    id: `${prefix}-${index}`,
    tenantId: 'tenant-1',
    userId: 'user-1',
    actor: { id: 'user-1', type: 'platform' as const, displayName: actor },
    action,
    entityType: 'user',
    entityId: 'user-1',
    oldValue: changed ? { [changed]: 'a' } : null,
    newValue: changed ? { [changed]: 'b' } : null,
    ipAddress: '127.0.0.1',
    userAgent: 'Playwright',
    requestId: `req-${prefix}-${index}`,
    createdAt: new Date(Date.now() - hoursAgo * HOUR - index * 1000).toISOString(),
  }));
}

const many = (count: number, action: string, hoursAgo: number, changed?: string): Seed[] =>
  Array.from({ length: count }, () => [action, hoursAgo, changed] as Seed);

/** 24 h: 17 cambios. 24 h anteriores: 19. 2 a 7 días: 3. 7 a 14 días: 1. Hace 20 días: 1. */
const PLATFORM: Seed[] = [
  ...many(3, 'LOGIN', 2),
  ['LOGOUT', 3],
  ...many(2, 'LOGIN_FAILED', 4),
  ['ACCOUNT_LOCKED', 5],
  ['DELETE', 6],
  ['UPDATE', 7, 'status'],
  ['UPDATE', 8, 'name'],
  ['UPDATE', 9, 'note'],
  ['CREATE', 10],
  ['PASSWORD_CHANGED', 11],
  ['MFA_ENABLED', 12],
  ['MFA_DISABLED', 13],
  ['TENANT_SUSPENDED', 14],
  ['TENANT_ACTIVATED', 15],
  ...many(7, 'LOGIN', 30),
  ...many(3, 'LOGIN_FAILED', 31),
  ...many(2, 'DELETE', 32),
  ...many(5, 'PASSWORD_CHANGED', 33),
  ...many(2, 'CREATE', 34),
  ...many(2, 'LOGIN', 96),
  ['DELETE', 97],
  ['LOGIN', 200],
  ['UPDATE', 480, 'note'],
];

const auditData = () => ({
  platformAuditData: entries('p', PLATFORM, 'Administrador plataforma'),
  tenantAuditDataBySlug: {
    'demo-isp': entries('d', [
      ['UPDATE', 1, 'status'],
      ['LOGIN', 2],
    ]),
    'fibernet-col': entries('f', [['DELETE', 72]], 'Operador fibernet'),
  },
});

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

const alerts = (page: Page) =>
  page.evaluate(() => (window as unknown as { __alerts: string[] }).__alerts);

const figures = (page: Page) => page.getByRole('group', { name: FIGURES });
const card = (page: Page, label: string) =>
  figures(page).getByRole('button', { name: new RegExp(`^${label}`) });
const parts = (page: Page, label: string) =>
  page.getByRole('group', { name: `Reparto de ${label}` });
const announcement = (page: Page) => page.locator('p[aria-live="polite"][aria-atomic="true"]');
const figure = (page: Page, label: string) => card(page, label).locator('.text-kpi');
const rows = (page: Page, listName: string) =>
  page.getByRole('table', { name: listName }).locator('tbody tr');
const footer = (page: Page, count: number, pageIndex = 1) =>
  page.getByText(`${count} cambio${count === 1 ? '' : 's'} · Página ${pageIndex}`, { exact: true });

async function open(page: Page, query = '?size=50') {
  await loginAsPlatformAdmin(page);
  await page.goto(`/audit-logs${query}`);
  await expect(
    page.getByRole('heading', { name: 'Historial de cambios', exact: true }),
  ).toBeVisible();
}

/** Registra las peticiones del historial (resumen, listado y exportación). */
function track(page: Page) {
  const log: { kind: 'summary' | 'list' | 'export'; url: URL; slug: string | undefined }[] = [];
  page.on('request', (request: Request) => {
    const url = new URL(request.url());
    const match = /\/api\/v1\/(?:platform-)?audit-logs(\/summary|\/export)?$/.exec(url.pathname);
    // La campana pide los últimos 5 aparte.
    if (!match || url.searchParams.has('excludeAccessEvents')) return;
    const kind = match[1] === '/summary' ? 'summary' : match[1] === '/export' ? 'export' : 'list';
    log.push({ kind, url, slug: request.headers()['x-tenant-slug'] });
  });
  return log;
}

const lastOf = (log: ReturnType<typeof track>, kind: 'summary' | 'list' | 'export') =>
  [...log].reverse().find((item) => item.kind === kind)!;

test.describe('Historial: tarjetas, listado y CSV', () => {
  test.beforeEach(setupWebApiMocks({ ...auditData(), onUnhandledApiRoute: '404' }));

  const EXPECTED = {
    'Cambios críticos': {
      group: 'critical',
      total: 7,
      parts: [
        ['Accesos fallidos', 'failedLogins', 2],
        ['Bajas', 'deletions', 1],
        ['Cambios sensibles', 'sensitiveChanges', 1],
        ['Otros', 'other', 3],
      ],
    },
    Accesos: {
      group: 'access',
      total: 7,
      parts: [
        ['Correctos', 'successful', 3],
        ['Fallidos', 'failed', 2],
        ['Otros', 'other', 2],
      ],
    },
    Seguridad: {
      group: 'security',
      total: 5,
      parts: [
        ['Contraseñas', 'passwords', 1],
        ['Dos pasos de verificación', 'twoStep', 2],
        ['Empresas', 'companies', 2],
      ],
    },
    Total: {
      group: null,
      total: 17,
      parts: [
        ['Medios', 'medium', 3],
        ['Normales', 'normal', 7],
      ],
    },
  } as const;

  test('cada grupo y parte abre su total, con el mismo corte en resumen, listado y CSV', async ({
    page,
  }) => {
    const log = track(page);
    await open(page);
    await expect(footer(page, 17)).toBeVisible();

    const expectSameCut = async (group: string | null, part: string | null) => {
      const response = lastOf(log, 'list');
      await page.getByRole('button', { name: 'Descargar CSV' }).click();
      await expect
        .poll(() => log.filter((item) => item.kind === 'export').length)
        .toBeGreaterThan(0);
      const exported = lastOf(log, 'export');
      for (const key of ['fromDate', 'toDate', 'group', 'part', 'action']) {
        expect(exported.url.searchParams.get(key), `CSV ${key}`).toBe(
          response.url.searchParams.get(key),
        );
      }
      expect(response.url.searchParams.get('group')).toBe(group);
      expect(response.url.searchParams.get('part')).toBe(part);
      expect(response.url.searchParams.get('fromDate')).toBeTruthy();
      expect(response.url.searchParams.get('toDate')).toBeTruthy();
    };

    for (const [label, expected] of Object.entries(EXPECTED)) {
      await card(page, label).click();
      await expect(card(page, label)).toHaveAttribute('aria-pressed', 'true');
      await expect(figure(page, label)).toHaveText(String(expected.total));
      await expect(footer(page, expected.total)).toBeVisible();
      await expect(rows(page, `Cambios: ${label}`)).toHaveCount(expected.total);
      await expectSameCut(expected.group, null);

      for (const [partName, part, count] of expected.parts) {
        const short = partName === 'Dos pasos de verificación' ? 'Dos pasos' : partName;
        const chip = parts(page, label).getByRole('button', { name: new RegExp(`^${partName},`) });
        await expect(chip).toHaveAccessibleName(
          part === 'twoStep'
            ? `${partName}, ${count}`
            : `${partName}, ${count} cambio${count === 1 ? '' : 's'}`,
        );
        await chip.click();
        await expect(chip).toHaveAttribute('aria-pressed', 'true');
        await expect(footer(page, count)).toBeVisible();
        await expect(rows(page, `Cambios: ${label}, ${short}`)).toHaveCount(count);
        await expect(announcement(page)).toHaveText(
          `${count} cambio${count === 1 ? '' : 's'} en ${label}, ${short}`,
        );
        await expectSameCut(expected.group, part);
        await chip.click();
        await expect(chip).toHaveAttribute('aria-pressed', 'false');
      }
    }

    // El corte del listado es el del resumen.
    const list = lastOf(log, 'list').url.searchParams;
    const span = Date.parse(list.get('toDate')!) - Date.parse(list.get('fromDate')!);
    expect(span).toBe(24 * HOUR);
  });

  test('las filas de cada importancia llevan la misma importancia que la tarjeta', async ({
    page,
  }) => {
    await open(page);
    const table = (name: string) => page.getByRole('table', { name });

    await card(page, 'Cambios críticos').click();
    await expect(footer(page, 7)).toBeVisible();
    await expect(
      table('Cambios: Cambios críticos').getByText('Crítico', { exact: true }),
    ).toHaveCount(7);

    await card(page, 'Total').click();
    await parts(page, 'Total')
      .getByRole('button', { name: /^Medios,/ })
      .click();
    await expect(footer(page, 3)).toBeVisible();
    await expect(table('Cambios: Total, Medios').getByText('Medio', { exact: true })).toHaveCount(
      3,
    );

    await parts(page, 'Total')
      .getByRole('button', { name: /^Normales,/ })
      .click();
    await expect(footer(page, 7)).toBeVisible();
    await expect(table('Cambios: Total, Normales').getByText(/^(Crítico|Medio)$/)).toHaveCount(0);
  });

  test('el chip «Críticos» de Total elige su tarjeta y le pasa el foco', async ({ page }) => {
    await open(page);
    await parts(page, 'Total').getByRole('button', { name: 'Críticos, 7 cambios' }).press('Enter');
    await expect(card(page, 'Cambios críticos')).toHaveAttribute('aria-pressed', 'true');
    await expect(card(page, 'Cambios críticos')).toBeFocused();
    await expect(footer(page, 7)).toBeVisible();
    // Pulsar la tarjeta elegida no la quita.
    await card(page, 'Cambios críticos').press('Enter');
    await expect(card(page, 'Cambios críticos')).toHaveAttribute('aria-pressed', 'true');
  });

  test('periodo: 24 h frente a 7 días, con la elección de vuelta en «Total»', async ({ page }) => {
    const log = track(page);
    await open(page);
    await card(page, 'Accesos').click();
    await page.getByRole('button', { name: 'Últimos 7 días' }).click();

    await expect(card(page, 'Total')).toHaveAttribute('aria-pressed', 'true');
    await expect(figure(page, 'Total')).toHaveText('39');
    await expect(figure(page, 'Cambios críticos')).toHaveText('13');
    await expect(figure(page, 'Accesos')).toHaveText('19');
    await expect(figure(page, 'Seguridad')).toHaveText('10');
    await expect(footer(page, 39)).toBeVisible();
    expect(lastOf(log, 'summary').url.searchParams.get('window')).toBe('7d');
    const list = lastOf(log, 'list').url.searchParams;
    expect(Date.parse(list.get('toDate')!) - Date.parse(list.get('fromDate')!)).toBe(168 * HOUR);
    await expect(page).toHaveURL(/window=7d/);
    await expect(page.getByRole('button', { name: 'Últimos 7 días' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  test('comparación: más, menos e igual, visible corto y completo para lector', async ({
    page,
  }) => {
    await open(page);
    const line = async (label: string, visible: string, spoken: string) => {
      await expect(
        card(page, label).locator('[aria-hidden="true"]', { hasText: visible }),
      ).toBeVisible();
      await expect(card(page, label)).toHaveAccessibleName(new RegExp(spoken));
      expect(await card(page, label).getAttribute('aria-label')).toBeNull();
      await expect(card(page, label)).not.toHaveAccessibleName(/que antes/);
    };
    await line('Cambios críticos', '2 más que antes', '2 más que en las 24 h anteriores');
    await line('Accesos', '3 menos que antes', '3 menos que en las 24 h anteriores');
    await expect(card(page, 'Seguridad')).toContainText('Igual que antes');
    await expect(card(page, 'Seguridad')).toHaveAccessibleName(/Igual que en las 24 h anteriores/);
    await line('Total', '2 menos que antes', '2 menos que en las 24 h anteriores');

    await page.getByRole('button', { name: 'Últimos 7 días' }).click();
    await line('Total', '38 más que antes', '38 más que en los 7 días anteriores');
  });

  test('comparación: sin periodo anterior dice «Sin comparación», nunca 0', async ({ page }) => {
    await page.route('**/api/v1/platform-audit-logs/summary**', async (route) => {
      const now = new Date().toISOString();
      await route.fulfill({
        json: {
          from: null,
          to: now,
          previousFrom: null,
          total: 0,
          groups: { critical: 0, access: 0, security: 0 },
          parts: { critical: {}, access: {}, security: {}, total: {} },
          previous: null,
        },
      });
    });
    await open(page);
    for (const label of ['Cambios críticos', 'Accesos', 'Seguridad', 'Total']) {
      await expect(card(page, label)).toContainText('Sin comparación');
      await expect(card(page, label)).not.toContainText('que antes');
    }
  });

  test('las fechas a mano sustituyen al periodo y quitarlas lo devuelve', async ({ page }) => {
    const log = track(page);
    await open(page);
    await page.getByRole('button', { name: 'Últimos 7 días' }).click();
    await expect(footer(page, 39)).toBeVisible();
    await card(page, 'Accesos').click();

    const today = new Date().toLocaleDateString('es-CO', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      timeZone: 'America/Bogota',
    });
    const pickToday = async (trigger: string | RegExp) => {
      await page.locator(trigger as string).click();
      await page
        .locator('[data-state="open"][data-side]')
        .last()
        .getByRole('button', { name: new RegExp(`\\b${today}\\b`, 'i') })
        .click();
    };
    await pickToday('#audit-date-from');

    for (const name of ['Últimas 24 h', 'Últimos 7 días']) {
      await expect(page.getByRole('button', { name })).toHaveAttribute('aria-pressed', 'false');
    }
    await expect(card(page, 'Total')).toHaveAttribute('aria-pressed', 'true');
    await expect(card(page, 'Total')).toContainText('En las fechas elegidas');
    await expect.poll(() => lastOf(log, 'summary').url.searchParams.has('fromDate')).toBe(true);
    expect(lastOf(log, 'summary').url.searchParams.has('window')).toBe(false);
    await expect
      .poll(() => lastOf(log, 'list').url.searchParams.get('fromDate'))
      .toMatch(/T05:00:00\.000Z$/);
    await expect(page).toHaveURL(/[?&]from=\d{4}-\d{2}-\d{2}/);

    // Volver a pulsar el día elegido quita la fecha: vuelve el último periodo.
    await pickToday('#audit-date-from');
    await expect(page.getByRole('button', { name: 'Últimos 7 días' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(footer(page, 39)).toBeVisible();
    await expect(page).not.toHaveURL(/from=/);

    // Pulsar un periodo borra las fechas.
    await pickToday('#audit-date-from');
    await page.getByRole('button', { name: 'Últimas 24 h' }).click();
    await expect(page.locator('#audit-date-from')).toHaveText('Fecha desde');
    await expect(footer(page, 17)).toBeVisible();
    await expect(page).not.toHaveURL(/from=|window=/);
  });

  for (const [name, steps, stale] of [
    ['elegir «Accesos» y volver a «Total»', ['Accesos', 'Total'], /group=/],
    ['pasar a 7 días y volver a 24 h', ['Últimos 7 días', 'Últimas 24 h'], /window=/],
  ] as const) {
    test(`${name} deja la dirección limpia, también tras salir y volver`, async ({ page }) => {
      await open(page, '');
      await expect(footer(page, 10)).toBeVisible();
      for (const step of steps) {
        await page.getByRole('button', { name: new RegExp(`^${step}`) }).click();
        await expect(footer(page, 10).or(footer(page, 7))).toBeVisible();
      }
      await expect(card(page, 'Total')).toHaveAttribute('aria-pressed', 'true');
      await expect(page).not.toHaveURL(stale);
      await expect(page).toHaveURL(/\/audit-logs$/);

      await page.getByRole('link', { name: 'Empresas', exact: true }).click();
      await expect(page.getByRole('heading', { name: 'Empresas', exact: true })).toBeVisible();
      await page.goBack();
      await expect(page).toHaveURL(/\/audit-logs$/);
      await expect(card(page, 'Total')).toHaveAttribute('aria-pressed', 'true');
      await expect(footer(page, 10)).toBeVisible();
      await page.goForward();
      await expect(page).toHaveURL(/\/tenants/);
    });
  }

  test('atrás y adelante restauran el filtro que estaba puesto, y Total tras volver', async ({
    page,
  }) => {
    await open(page, '');
    await card(page, 'Accesos').click();
    await expect(footer(page, 7)).toBeVisible();
    await page.getByRole('button', { name: 'Últimos 7 días' }).click();
    await card(page, 'Seguridad').click();
    await expect(page).toHaveURL(/window=7d&group=security|group=security.*window=7d/);

    await page.getByRole('link', { name: 'Empresas', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Empresas', exact: true })).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(/group=security/);
    await expect(card(page, 'Seguridad')).toHaveAttribute('aria-pressed', 'true');
    await expect(footer(page, 10)).toBeVisible();

    await card(page, 'Total').click();
    await page.getByRole('button', { name: 'Últimas 24 h' }).click();
    await expect(page).toHaveURL(/\/audit-logs$/);
    await page.goForward();
    await expect(page).toHaveURL(/\/tenants/);
    await page.goBack();
    await expect(page).toHaveURL(/\/audit-logs$/);
    await expect(card(page, 'Total')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('button', { name: 'Últimas 24 h' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  test('el filtro de acción conserva tarjeta y tramo y viaja al CSV', async ({ page }) => {
    const log = track(page);
    await open(page);
    await card(page, 'Cambios críticos').click();
    await page.locator('#audit-action-filter').click();
    await page.getByRole('option', { name: 'Acceso fallido' }).click();

    await expect(card(page, 'Cambios críticos')).toHaveAttribute('aria-pressed', 'true');
    await expect(figure(page, 'Cambios críticos')).toHaveText('2');
    await expect(figure(page, 'Total')).toHaveText('2');
    await expect(footer(page, 2)).toBeVisible();
    await page.getByRole('button', { name: 'Descargar CSV' }).click();
    await expect.poll(() => log.filter((item) => item.kind === 'export').length).toBe(1);
    expect(lastOf(log, 'export').url.searchParams.get('action')).toBe('LOGIN_FAILED');
    expect(lastOf(log, 'export').url.searchParams.get('group')).toBe('critical');

    await card(page, 'Seguridad').click();
    await expect(page.getByText('Sin cambios con estos filtros')).toBeVisible();
  });

  test('cambio de empresa: cifras, lista y CSV de la empresa, desde «Total»', async ({ page }) => {
    const log = track(page);
    await open(page, '?size=50&scope=empresa');
    await expect(footer(page, 2)).toBeVisible();
    await card(page, 'Accesos').click();
    await expect(footer(page, 1)).toBeVisible();

    await page.getByRole('combobox', { name: 'Seleccionar empresa' }).click();
    await page.getByRole('option', { name: 'Fibernet Colombia' }).click();
    await expect(card(page, 'Total')).toHaveAttribute('aria-pressed', 'true');
    await expect(figure(page, 'Total')).toHaveText('0');
    await expect(page.getByText('Sin cambios en las últimas 24 h')).toBeVisible();
    for (const kind of ['summary', 'list'] as const) {
      expect(lastOf(log, kind).slug).toBe('fibernet-col');
    }

    await page.getByRole('button', { name: 'Ver los últimos 7 días' }).press('Enter');
    await expect(page.getByRole('heading', { name: 'Listado de cambios' })).toBeFocused();
    await expect(footer(page, 1)).toBeVisible();
    await expect(page.getByText('Operador fibernet', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Descargar CSV' }).click();
    await expect.poll(() => log.filter((item) => item.kind === 'export').length).toBe(1);
    expect(lastOf(log, 'export').slug).toBe('fibernet-col');

    await card(page, 'Accesos').click();
    await expect(page.getByText('No hay cambios en este grupo')).toBeVisible();
  });

  test('paginación: página 2 con cursor; elegir tarjeta vuelve a la primera', async ({ page }) => {
    const log = track(page);
    await open(page, '');
    await expect(footer(page, 10)).toBeVisible();
    const first = await rows(page, 'Cambios: Total').allInnerTexts();
    await page.getByRole('button', { name: 'Siguiente' }).click();
    await expect(footer(page, 7, 2)).toBeVisible();
    expect(lastOf(log, 'list').url.searchParams.get('cursor')).toBe('p-9');
    expect(first).toHaveLength(10);
    // La paginación no relee las cifras.
    expect(log.filter((item) => item.kind === 'summary')).toHaveLength(1);
    await page.getByRole('button', { name: 'Descargar CSV' }).click();
    await expect.poll(() => log.filter((item) => item.kind === 'export').length).toBe(1);
    expect(lastOf(log, 'export').url.searchParams.has('cursor')).toBe(false);

    await card(page, 'Accesos').click();
    await expect(footer(page, 7)).toBeVisible();
    await expect(page.getByRole('button', { name: '← Anterior' })).toBeDisabled();
    expect(lastOf(log, 'list').url.searchParams.has('cursor')).toBe(false);
  });

  test('dirección compartida y recarga conservan ámbito, empresa, periodo, grupo y parte', async ({
    page,
  }) => {
    await open(page, '?scope=empresa&tenant=fibernet-col&window=7d&group=critical&part=deletions');
    const expectState = async () => {
      await expect(page.getByRole('tab', { name: 'Cambios por empresa' })).toHaveAttribute(
        'aria-selected',
        'true',
      );
      await expect(page.getByRole('combobox', { name: 'Seleccionar empresa' })).toContainText(
        'Fibernet Colombia',
      );
      await expect(page.getByRole('button', { name: 'Últimos 7 días' })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      await expect(card(page, 'Cambios críticos')).toHaveAttribute('aria-pressed', 'true');
      await expect(
        parts(page, 'Cambios críticos').getByRole('button', { name: /^Bajas,/ }),
      ).toHaveAttribute('aria-pressed', 'true');
      await expect(footer(page, 1)).toBeVisible();
    };
    await expectState();
    await page.reload();
    await expectState();

    await page.getByRole('link', { name: 'Empresas', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Empresas', exact: true })).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(/\/audit-logs\?.*part=deletions/);
    await expectState();
    await page.goForward();
    await expect(page.getByRole('heading', { name: 'Empresas', exact: true })).toBeVisible();
  });

  for (const [query, label, part] of [
    ['?group=bogus&part=nope&window=99d', 'Total', null],
    ['?group=access&part=passwords', 'Accesos', null],
    ['?part=companies', 'Total', null],
    ['?part=medium', 'Total', 'Medios'],
  ] as const) {
    test(`dirección con grupo o parte no válidos: ${query}`, async ({ page }) => {
      await open(page, query);
      await expect(card(page, label)).toHaveAttribute('aria-pressed', 'true');
      await expect(page.getByRole('button', { name: 'Últimas 24 h' })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      if (part) {
        await expect(
          parts(page, label).getByRole('button', { name: new RegExp(`^${part},`) }),
        ).toHaveAttribute('aria-pressed', 'true');
      } else {
        await expect(parts(page, label).getByRole('button', { pressed: true })).toHaveCount(0);
        await expect(page).not.toHaveURL(/part=/);
      }
      await expect(page).not.toHaveURL(/bogus|nope|99d/);
    });
  }
});

test.describe('Historial: fallos y respuestas desordenadas', () => {
  test.beforeEach(setupWebApiMocks({ ...auditData(), onUnhandledApiRoute: '404' }));

  const SUMMARY = /\/api\/v1\/platform-audit-logs\/summary/;
  const LIST = /\/api\/v1\/platform-audit-logs\?(?!.*excludeAccessEvents)/;
  const fail = { status: 503, json: {} };

  test('fallan las cifras: sin ningún 0, chips sin conteo y listado intacto', async ({ page }) => {
    await page.route(SUMMARY, (route) => route.fulfill(fail));
    await open(page);
    await expect(page.getByText('No se pudieron cargar las cifras')).toBeVisible();
    for (const label of ['Cambios críticos', 'Accesos', 'Seguridad', 'Total']) {
      await expect(card(page, label)).toContainText('Sin dato');
      await expect(card(page, label)).toContainText('No se pudo cargar');
      await expect(card(page, label)).not.toContainText(/\d/);
    }
    await expect(parts(page, 'Total')).not.toContainText(/\d/);
    await expect(footer(page, 17)).toBeVisible();
    // Sin cifras las tarjetas siguen filtrando.
    await card(page, 'Accesos').click();
    await expect(footer(page, 7)).toBeVisible();
    // El fallo lo dice la alerta; el anuncio solo nombra el grupo, para no repetirlo.
    await expect(announcement(page)).toHaveText('Cambios en Accesos');
  });

  test('falla el listado: las cifras siguen y hay un solo reintento', async ({ page }) => {
    let down = true;
    await page.route(LIST, (route) => (down ? route.fulfill(fail) : route.fallback()));
    await open(page);
    await expect(page.getByRole('button', { name: 'Reintentar' })).toBeVisible();
    await expect(figure(page, 'Total')).toHaveText('17');
    await expect(page.getByRole('button', { name: 'Volver a cargar' })).toHaveCount(0);
    await expect(page.getByText(/^Sin cambios/)).toHaveCount(0);
    down = false;
    await page.getByRole('button', { name: 'Reintentar' }).click();
    await expect(footer(page, 17)).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Listado de cambios' })).toBeFocused();
  });

  const COUNT_IN_FOOTER = /\d+ cambios? · Página/;

  test('con el listado fallido el pie no afirma ninguna cifra', async ({ page }) => {
    await page.route(LIST, (route) => route.fulfill(fail));
    await open(page);
    await expect(page.getByRole('button', { name: 'Reintentar' })).toBeVisible();
    await expect(page.getByText(COUNT_IN_FOOTER)).toHaveCount(0);
    await expect(page.getByText(/^Sin (cambios|actividad)/)).toHaveCount(0);
  });

  for (const [query, message] of [
    ['?from=2030-01-02', 'La fecha desde es posterior a hoy. Elige una fecha anterior.'],
    [
      '?from=2026-01-10&to=2026-01-02',
      'La fecha desde es posterior a la fecha hasta. Cambia una de las dos.',
    ],
  ] as const) {
    test(`fechas imposibles (${query}): aviso, sin cifra ni vacío falso`, async ({ page }) => {
      await open(page, query);
      await expect(page.getByText(message)).toBeVisible();
      await expect(page.getByText(COUNT_IN_FOOTER)).toHaveCount(0);
      await expect(page.getByText(/^Sin (cambios|actividad)/)).toHaveCount(0);
      await expect(figures(page)).toHaveCount(0);
    });
  }

  const TENANTS = /\/api\/v1\/tenants\?/;

  test('empresas lentas: «Cargando», sin cifra ni «Sin empresas activas»', async ({ page }) => {
    let release = () => {};
    await page.route(TENANTS, async (route) => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      await route.fallback();
    });
    await open(page, '?scope=empresa');
    await expect(page.getByText('Cargando…', { exact: true })).toBeVisible();
    await expect(page.getByText(COUNT_IN_FOOTER)).toHaveCount(0);
    await expect(page.getByText('Sin empresas activas')).toHaveCount(0);
    await expect(page.getByText(/^Sin (cambios|actividad)/)).toHaveCount(0);
    await expect(page.locator('main')).not.toContainText(/(^|\s)0 (cambios|empresas)/);
    release();
    await expect(footer(page, 2)).toBeVisible();
  });

  test('empresas caídas: aviso propio con reintento, sin cifra ni «Sin empresas activas»', async ({
    page,
  }) => {
    let down = true;
    await page.route(TENANTS, (route) => (down ? route.fulfill(fail) : route.fallback()));
    await open(page, '?scope=empresa');
    const alert = page.getByRole('alert').filter({ hasText: /empresas/i });
    await expect(alert).toHaveCount(1);
    await expect(page.getByText(COUNT_IN_FOOTER)).toHaveCount(0);
    await expect(page.getByText('Sin empresas activas')).toHaveCount(0);
    await expect(page.getByText(/^Sin (cambios|actividad)/)).toHaveCount(0);
    down = false;
    await alert.getByRole('button', { name: 'Reintentar' }).click();
    await expect(footer(page, 2)).toBeVisible();
    await expect(alert).toHaveCount(0);
  });

  test('cifras no cargadas: una sola alerta y el foco queda en el aviso si el reintento falla', async ({
    page,
  }) => {
    await watchAlerts(page);
    let down = true;
    await page.route(SUMMARY, (route) => (down ? route.fulfill(fail) : route.fallback()));
    await open(page);
    const alert = page.getByRole('alert').filter({ hasText: 'No se pudieron cargar las cifras' });
    await expect(alert).toHaveCount(1);
    await expect(footer(page, 17)).toBeVisible();
    await card(page, 'Accesos').click();
    await expect(footer(page, 7)).toBeVisible();
    await expect(alert).toHaveCount(1);

    const before = (await alerts(page)).length;
    await page.getByRole('button', { name: 'Volver a cargar' }).press('Enter');
    await expect.poll(async () => (await alerts(page)).length).toBe(before + 1);
    await expect(alert).toHaveCount(1);
    await expect
      .poll(() => page.evaluate(() => document.activeElement?.textContent ?? ''))
      .toContain('No se pudieron cargar las cifras');
    await expect(page.locator(':focus')).not.toHaveAttribute('role', 'button');

    down = false;
    await page.getByRole('button', { name: 'Volver a cargar' }).press('Enter');
    await expect(figure(page, 'Accesos')).toHaveText('7');
    await expect(card(page, 'Accesos')).toBeFocused();
  });

  test('fallan los dos: un solo «Reintentar» que recupera ambos', async ({ page }) => {
    let down = true;
    await page.route(SUMMARY, (route) => (down ? route.fulfill(fail) : route.fallback()));
    await page.route(LIST, (route) => (down ? route.fulfill(fail) : route.fallback()));
    await open(page);
    await expect(page.getByText('No se pudieron cargar las cifras')).toBeVisible();
    await expect(card(page, 'Total')).toContainText('Sin dato');
    await expect(page.getByRole('button', { name: /Reintentar|Volver a cargar/ })).toHaveCount(1);
    down = false;
    await page.getByRole('button', { name: 'Reintentar' }).click();
    await expect(figure(page, 'Total')).toHaveText('17');
    await expect(footer(page, 17)).toBeVisible();
  });

  test('relectura fallida de las cifras: el aviso dura más de 9 s y se reintenta', async ({
    page,
  }) => {
    let listDown = false;
    let summaryDown = false;
    await page.route(LIST, (route) => (listDown ? route.fulfill(fail) : route.fallback()));
    await page.route(SUMMARY, (route) => (summaryDown ? route.fulfill(fail) : route.fallback()));
    await open(page, '');
    await expect(footer(page, 10)).toBeVisible();

    listDown = true;
    await page.getByRole('button', { name: 'Siguiente' }).click();
    await expect(page.getByRole('button', { name: 'Reintentar' })).toBeVisible();
    listDown = false;
    summaryDown = true;
    await page.getByRole('button', { name: 'Reintentar' }).click();

    const notice = page.getByText('No se pudieron actualizar las cifras', { exact: true });
    await expect(notice).toBeVisible();
    await expect(footer(page, 10)).toBeVisible();
    await expect(figure(page, 'Total')).toHaveText('17');
    // Permanencia: la regla pide que el aviso no caduque por temporizador.
    await page.waitForTimeout(9_500);
    await expect(notice).toBeVisible();
    await expect(page.getByRole('alert').filter({ hasText: 'las cifras' })).toHaveCount(1);

    await page.getByRole('button', { name: 'Volver a cargar' }).press('Enter');
    await expect(page.getByRole('button', { name: 'Volver a cargar' })).toBeEnabled();
    await expect(page.getByRole('alert').filter({ hasText: 'las cifras' })).toHaveCount(1);
    await expect
      .poll(() => page.evaluate(() => document.activeElement?.textContent ?? ''))
      .toContain('No se pudieron actualizar las cifras');

    summaryDown = false;
    await page.getByRole('button', { name: 'Volver a cargar' }).click();
    await expect(notice).toHaveCount(0);
    await expect(card(page, 'Total')).toBeFocused();
  });

  /** Retiene las peticiones que cumplan `hold` hasta que se llame a `release`. */
  async function hold(page: Page, pattern: RegExp, matches: (url: URL, slug?: string) => boolean) {
    const pending: (() => void)[] = [];
    let held = 0;
    let delivered = 0;
    await page.route(pattern, async (route) => {
      if (matches(new URL(route.request().url()), route.request().headers()['x-tenant-slug'])) {
        held += 1;
        await new Promise<void>((resolve) => pending.push(resolve));
        await route.fallback();
        delivered += 1;
        return;
      }
      await route.fallback();
    });
    return {
      waitHeld: () => expect.poll(() => held).toBeGreaterThan(0),
      release: async () => {
        pending.splice(0).forEach((resolve) => resolve());
        await expect.poll(() => delivered).toBe(held);
      },
    };
  }

  test('una lista atrasada de otra tarjeta no pisa la vigente', async ({ page }) => {
    await open(page);
    await expect(footer(page, 17)).toBeVisible();
    const late = await hold(page, LIST, (url) => url.searchParams.get('group') === 'access');
    await card(page, 'Accesos').click();
    await late.waitHeld();
    await card(page, 'Seguridad').click();
    await expect(footer(page, 5)).toBeVisible();
    await late.release();
    await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 200)));
    await expect(footer(page, 5)).toBeVisible();
    await expect(rows(page, 'Cambios: Seguridad')).toHaveCount(5);
  });

  test('un resumen atrasado del periodo anterior no pisa el vigente', async ({ page }) => {
    const late = await hold(page, SUMMARY, (url) => url.searchParams.get('window') === '24h');
    await open(page);
    await late.waitHeld();
    // Mientras no llega, no hay ningún 0.
    await expect(figures(page).locator('article[aria-busy="true"]')).toHaveCount(4);
    await expect(figures(page)).not.toContainText(/\d/);
    await page.getByRole('button', { name: 'Últimos 7 días' }).click();
    await expect(figure(page, 'Total')).toHaveText('39');
    await late.release();
    await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 200)));
    await expect(figure(page, 'Total')).toHaveText('39');
    await expect(footer(page, 39)).toBeVisible();
  });

  test('las respuestas atrasadas de otra empresa no pisan la elegida', async ({ page }) => {
    await open(page);
    const tenantApi = /\/api\/v1\/audit-logs(\/summary)?\?/;
    const late = await hold(page, tenantApi, (_url, slug) => slug === 'demo-isp');
    await page.getByRole('tab', { name: 'Cambios por empresa' }).click();
    await late.waitHeld();
    await page.getByRole('button', { name: 'Últimos 7 días' }).click();
    await page.getByRole('combobox', { name: 'Seleccionar empresa' }).click();
    await page.getByRole('option', { name: 'Fibernet Colombia' }).click();
    await expect(figure(page, 'Total')).toHaveText('1');
    await late.release();
    await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 200)));
    await expect(figure(page, 'Total')).toHaveText('1');
    await expect(page.getByText('Operador fibernet', { exact: true })).toBeVisible();
    await expect(page.getByText('Operador demo', { exact: true })).toHaveCount(0);
  });
});

/**
 * «Actividad reciente» del Inicio y «Ver todo» de la campana enlazan con `?from=` en el día del
 * cambio más antiguo que muestran; el menú lateral entra en 24 h.
 */
test.describe('Historial: llegada desde el Inicio, la campana y el menú', () => {
  for (const days of [3, 20] as const) {
    test.describe(`cambio de hace ${days} días`, () => {
      test.beforeEach(
        setupWebApiMocks({
          platformAuditData: entries('old', [['DELETE', days * 24]], 'Administrador plataforma'),
          onUnhandledApiRoute: '404',
        }),
      );

      // Día local del navegador (Bogotá) en que ocurrió el cambio.
      const day = () =>
        new Date(Date.now() - days * 24 * HOUR).toLocaleDateString('sv-SE', {
          timeZone: 'America/Bogota',
        });

      const expectArrival = async (page: Page) => {
        await expect(page).toHaveURL(new RegExp(`/audit-logs\\?from=${day()}$`));
        await expect(footer(page, 1)).toBeVisible();
        await expect(card(page, 'Total')).toHaveAttribute('aria-pressed', 'true');
        await expect(figure(page, 'Total')).toHaveText('1');
        await expect(card(page, 'Total')).toContainText('En las fechas elegidas');
        await expect(page.locator('#audit-date-from')).not.toHaveText('Fecha desde');
        await expect(
          page.getByRole('group', { name: 'Periodo' }).getByRole('button', { pressed: true }),
        ).toHaveCount(0);
        await expect(page.getByRole('tab', { name: 'Cambios de plataforma' })).toHaveAttribute(
          'aria-selected',
          'true',
        );
      };
      const viaBell = async (page: Page) => {
        await page.getByRole('button', { name: /^Actividad reciente/ }).click();
        await page.getByRole('link', { name: /Ver todo/ }).click();
      };
      const viaDashboard = async (page: Page) => {
        await page.getByRole('link', { name: 'Centro de control', exact: true }).click();
        await page.locator('main a[href^="/audit-logs"]').click();
      };
      const viaSidebar = async (page: Page) => {
        await page.getByRole('link', { name: 'Historial de cambios', exact: true }).click();
      };
      const expectDefault = async (page: Page) => {
        await expect(page).toHaveURL(/\/audit-logs$/);
        await expect(page.getByRole('button', { name: 'Últimas 24 h' })).toHaveAttribute(
          'aria-pressed',
          'true',
        );
        await expect(card(page, 'Total')).toHaveAttribute('aria-pressed', 'true');
        await expect(page.locator('#audit-date-from')).toHaveText('Fecha desde');
        await expect(page.getByText('Sin cambios en las últimas 24 h')).toBeVisible();
      };
      /** Deja el Historial con otra pestaña, periodo, tarjeta y vista. */
      const dirty = async (page: Page) => {
        await page.getByRole('tab', { name: 'Cambios por empresa' }).click();
        await page.getByRole('button', { name: 'Últimos 7 días' }).click();
        await card(page, 'Accesos').click();
        await page.getByRole('button', { name: 'Detalle', exact: true }).click();
        await expect(page).toHaveURL(/group=access/);
      };

      test('desde «Actividad reciente», la campana y el menú lateral', async ({ page }) => {
        await loginAsPlatformAdmin(page);
        await page.locator('main a[href^="/audit-logs"]').click();
        await expectArrival(page);
        await viaSidebar(page);
        await expectDefault(page);
        await viaBell(page);
        await expectArrival(page);

        // Ya en el Historial y con otros filtros.
        await viaSidebar(page);
        await dirty(page);
        await viaBell(page);
        await expectArrival(page);
        await dirty(page);
        await viaSidebar(page);
        await expectDefault(page);

        // Con el Historial ya visitado y filtrado, desde fuera.
        await dirty(page);
        await viaDashboard(page);
        await expectArrival(page);
        await dirty(page);
        await page.getByRole('link', { name: 'Centro de control', exact: true }).click();
        await viaBell(page);
        await expectArrival(page);

        // Dos veces el mismo enlace, habiendo filtrado entre una y otra.
        await card(page, 'Accesos').click();
        await viaBell(page);
        await expectArrival(page);
      });

      test('atrás y adelante tras llegar con fecha', async ({ page }) => {
        await loginAsPlatformAdmin(page);
        await page.locator('main a[href^="/audit-logs"]').click();
        await expectArrival(page);
        await page.goBack();
        await expect(page).toHaveURL(/\/dashboard$/);
        await page.goForward();
        await expectArrival(page);
        await viaSidebar(page);
        await expectDefault(page);
        await page.goBack();
        await expectArrival(page);
        await page.goForward();
        await expectDefault(page);
      });
    });
  }
});

/**
 * Las fechas a mano cortan por el día del navegador: a las 20:00 en Bogotá (ya es «mañana» en UTC)
 * y en UTC, «hasta hoy» incluye lo último y «desde hoy» empieza a medianoche local.
 */
for (const [zone, offset] of [
  ['America/Bogota', '-05:00'],
  ['UTC', '+00:00'],
] as const) {
  test.describe(`Historial: fechas a mano a las 20:00 (${zone})`, () => {
    test.use({ timezoneId: zone });
    const at = (day: string, time: string) => new Date(`${day}T${time}${offset}`).toISOString();
    const rowsAt = [
      ['ultimo', at('2026-12-24', '19:55:00'), 'Último cambio'],
      ['temprano', at('2026-12-24', '00:00:30'), 'Cambio de la madrugada'],
      ['ayer', at('2026-12-23', '23:59:30'), 'Cambio de ayer'],
    ] as const;
    test.beforeEach(
      setupWebApiMocks({
        platformAuditData: rowsAt.map(([id, createdAt, actor]) => ({
          ...entries(id, [['DELETE', 0]], actor)[0]!,
          createdAt,
        })),
        onUnhandledApiRoute: '404',
      }),
    );

    const pick = async (page: Page, trigger: string, day: number) => {
      await page.locator(trigger).click();
      await page
        .locator('[data-state="open"][data-side]')
        .last()
        .getByRole('button', { name: new RegExp(`\\b${day} de diciembre de 2026`, 'i') })
        .click();
    };
    const expectActors = async (page: Page, expected: readonly string[]) => {
      await expect(footer(page, expected.length)).toBeVisible();
      await expect(figure(page, 'Total')).toHaveText(String(expected.length));
      for (const [, , actor] of rowsAt) {
        await expect(page.getByText(actor, { exact: true })).toHaveCount(
          expected.includes(actor) ? 1 : 0,
        );
      }
    };

    test('«hasta hoy» incluye lo último y «desde hoy» empieza a medianoche', async ({ page }) => {
      await page.clock.setFixedTime(new Date(`2026-12-24T20:00:00${offset}`));
      const log = track(page);
      await open(page, '');

      await pick(page, '#audit-date-to', 24);
      await expectActors(page, ['Último cambio', 'Cambio de la madrugada', 'Cambio de ayer']);
      expect(lastOf(log, 'list').url.searchParams.get('toDate')).toBe(
        at('2026-12-24', '23:59:59.999'),
      );
      await expect(page).toHaveURL(/to=2026-12-24/);

      await pick(page, '#audit-date-from', 24);
      await expectActors(page, ['Último cambio', 'Cambio de la madrugada']);
      for (const kind of ['summary', 'list'] as const) {
        expect(lastOf(log, kind).url.searchParams.get('fromDate')).toBe(
          at('2026-12-24', '00:00:00.000'),
        );
      }
      await page.getByRole('button', { name: 'Descargar CSV' }).click();
      await expect.poll(() => log.filter((item) => item.kind === 'export').length).toBe(1);
      expect(lastOf(log, 'export').url.searchParams.get('fromDate')).toBe(
        at('2026-12-24', '00:00:00.000'),
      );
      expect(lastOf(log, 'export').url.searchParams.get('toDate')).toBe(
        at('2026-12-24', '23:59:59.999'),
      );
    });

    test('«desde mañana» avisa que la fecha es posterior a hoy', async ({ page }) => {
      await page.clock.setFixedTime(new Date(`2026-12-24T20:00:00${offset}`));
      await open(page, '');
      await pick(page, '#audit-date-from', 25);
      await expect(
        page.getByText('La fecha desde es posterior a hoy. Elige una fecha anterior.'),
      ).toBeVisible();
      await expect(page.getByText(/\d+ cambios? · Página/)).toHaveCount(0);
    });
  });
}
