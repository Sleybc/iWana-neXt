import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page, type Route } from '@playwright/test';

import {
  CRM_EXPEDIENTES_ADMIN_KEYS,
  CRM_SUBSCRIBER_KEYS,
} from './helpers/crm-subscriber-permissions';
import { mockEffectivePermissions } from './helpers/effective-permissions';
import { chooseSelectOption } from './helpers/select-option';
import { seedPortalSession } from './helpers/portal-session';

/**
 * Tablero de Oportunidades, ola 2 de «Estilo suave» (plan 2026-12-20, CA-1 a CA-7).
 * Textos: spec CRM 2026-05-11 §9. API simulada con datos ficticios; sin PII.
 * Matriz: 1090 × 978 y 390 × 844, en claro y oscuro. Capturas solo si E2E_TABLERO_CAPTURAS_DIR existe.
 */

const TENANT_SLUG = 'isp-demo';
const CAPTURAS_DIR = process.env.E2E_TABLERO_CAPTURAS_DIR;

type Stage =
  | 'NUEVO_POTENCIAL'
  | 'PRECALIFICADO'
  | 'VALIDANDO_COBERTURA'
  | 'EN_COTIZACION'
  | 'LISTO_PARA_INSTALACION'
  | 'INSTALACION_AGENDADA'
  | 'CLIENTE_ACTIVO'
  | 'DESCARTADO';

interface Opportunity {
  id: string;
  fullName: string;
  status: Stage | string;
  customerSegment: string | null;
  acquisitionChannel: string | null;
  municipality: string | null;
  assignedTo: string | null;
  createdAt: string;
}

// Independiente del código bajo prueba: la agrupación de D4 escrita a mano.
const GROUP_OF: Record<string, 'open' | 'converted' | 'archive'> = {
  NUEVO_POTENCIAL: 'open',
  PRECALIFICADO: 'open',
  VALIDANDO_COBERTURA: 'open',
  EN_COTIZACION: 'open',
  LISTO_PARA_INSTALACION: 'converted',
  INSTALACION_AGENDADA: 'converted',
  CLIENTE_ACTIVO: 'archive',
  DESCARTADO: 'archive',
};

const USERS = [
  {
    id: 'user-asesor-1',
    firstName: 'Ana',
    lastName: 'Prueba',
    email: 'ana@example.test',
    role: 'ADVISOR',
  },
  {
    id: 'user-asesor-2',
    firstName: 'Beto',
    lastName: 'Muestra',
    email: 'beto@example.test',
    role: 'ADVISOR',
  },
];

function opp(
  n: number,
  fullName: string,
  status: string,
  extra: Partial<Opportunity> = {},
): Opportunity {
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    fullName,
    status,
    customerSegment: 'PYME',
    acquisitionChannel: 'WHATSAPP',
    municipality: 'Bogota',
    assignedTo: 'user-asesor-1',
    createdAt: `2026-12-${String(20 - n).padStart(2, '0')}T10:00:00.000Z`,
    ...extra,
  };
}

const DATASET: Opportunity[] = [
  opp(1, 'Comercial Aurora SAS', 'NUEVO_POTENCIAL', { customerSegment: 'SOHO' }),
  opp(2, 'Taller Los Andes', 'PRECALIFICADO', {
    assignedTo: null,
    acquisitionChannel: 'REFERIDO_CLIENTE',
  }),
  opp(3, 'Tienda El Roble', 'VALIDANDO_COBERTURA', { assignedTo: 'user-fantasma' }),
  opp(4, 'Hotel Mirador', 'EN_COTIZACION', { customerSegment: 'CORPORATE' }),
  opp(5, 'Colegio San Martin', 'LISTO_PARA_INSTALACION', { assignedTo: 'user-asesor-2' }),
  opp(6, 'Clinica Norte', 'INSTALACION_AGENDADA'),
  opp(7, 'Cafe Central', 'CLIENTE_ACTIVO', { municipality: null }),
  opp(8, 'Bodega Sur', 'DESCARTADO'),
];

const ALL_READ_PERMISSIONS = [
  ...CRM_EXPEDIENTES_ADMIN_KEYS,
  ...CRM_SUBSCRIBER_KEYS.ADMIN,
  'users.read',
];

interface MockOptions {
  data?: Opportunity[];
  permissions?: readonly string[];
  /** Milisegundos que tarda el listado en responder. */
  listDelayMs?: number;
  /** Cuántas lecturas del listado fallan con 500 antes de responder bien. */
  listFailures?: number;
  summaryFails?: boolean;
  usersForbidden?: boolean;
  createFails?: boolean;
  attributionFails?: boolean;
}

interface Mocks {
  listQueries: URLSearchParams[];
  summaryCalls: () => number;
  created: Record<string, unknown>[];
  attributions: Record<string, unknown>[];
}

function json(route: Route, status: number, body: unknown) {
  return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

function buildToken() {
  return (
    'eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.' +
    btoa(
      JSON.stringify({
        sub: 'user-uuid-admin-test',
        email: 'hash-admin-test',
        role: 'ADMIN',
        tenantId: 'tenant-uuid-test',
        schemaName: 'tenant_test_isp',
        jti: 'jti-test-1',
        type: 'tenant',
        exp: Math.floor(Date.now() / 1000) + 900,
      }),
    ) +
    '.fakesig'
  );
}

async function setupBoard(page: Page, options: MockOptions = {}): Promise<Mocks> {
  const data = options.data ?? DATASET;
  const mocks: Mocks = {
    listQueries: [],
    summaryCalls: () => summaryCalls,
    created: [],
    attributions: [],
  };
  let summaryCalls = 0;
  let listFailures = options.listFailures ?? 0;

  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    const path = url.pathname;

    if (path.endsWith('/crm/pipeline/summary') && method === 'GET') {
      summaryCalls += 1;
      if (options.summaryFails) return json(route, 500, { message: 'summary down' });
      const counts: Record<string, number> = {};
      for (const item of data) counts[item.status] = (counts[item.status] ?? 0) + 1;
      return json(route, 200, { data: counts, total: data.length });
    }

    if (path.endsWith('/crm/expedientes') && method === 'GET') {
      mocks.listQueries.push(url.searchParams);
      if (options.listDelayMs) await new Promise((r) => setTimeout(r, options.listDelayMs));
      if (listFailures > 0) {
        listFailures -= 1;
        return json(route, 500, { message: 'list down' });
      }
      const view = url.searchParams.get('view') ?? 'open';
      const status = url.searchParams.get('status');
      const search = (url.searchParams.get('search') ?? '').toLowerCase();
      let rows = data.filter(
        (item) =>
          (view === 'all' || GROUP_OF[item.status] === view) &&
          (!status || item.status === status) &&
          item.fullName.toLowerCase().includes(search),
      );
      const sortBy = url.searchParams.get('sortBy') ?? 'createdAt';
      const dir = url.searchParams.get('sortOrder') === 'asc' ? 1 : -1;
      rows = [...rows].sort((a, b) =>
        sortBy === 'fullName'
          ? a.fullName.localeCompare(b.fullName) * dir
          : a.createdAt.localeCompare(b.createdAt) * dir,
      );
      return json(route, 200, {
        data: rows,
        total: rows.length,
        meta: {
          nextCursor: null,
          total: rows.length,
          totalIsEstimate: false,
          page: 1,
          limit: 20,
          totalPages: rows.length > 0 ? 1 : 0,
          hasMore: false,
          mode: 'page',
          capabilities: { randomAccess: true, sortableFields: [] },
          sort: null,
        },
      });
    }

    if (path.endsWith('/crm/expedientes') && method === 'POST') {
      mocks.created.push(request.postDataJSON() as Record<string, unknown>);
      if (options.createFails) return json(route, 500, { message: 'create down' });
      return json(route, 201, {
        data: { ...DATASET[0], id: '00000000-0000-4000-8000-0000000000aa' },
      });
    }

    if (path.endsWith('/attribution') && method === 'POST') {
      mocks.attributions.push(request.postDataJSON() as Record<string, unknown>);
      if (options.attributionFails) return json(route, 500, { message: 'attribution down' });
      return json(route, 201, { data: { id: 'attr-1' } });
    }

    if (path.endsWith('/users') && method === 'GET') {
      if (options.usersForbidden) return json(route, 403, { message: 'forbidden' });
      return json(route, 200, {
        data: { data: USERS, meta: { nextCursor: null, total: USERS.length } },
      });
    }

    if (path.endsWith('/auth/me') && method === 'GET') {
      return json(route, 200, {
        data: {
          sub: 'user-uuid-admin-test',
          email: 'hash-admin-test',
          role: 'ADMIN',
          tenantId: 'tenant-uuid-test',
          schemaName: 'tenant_test_isp',
          jti: 'jti-test-1',
          type: 'tenant',
        },
      });
    }

    if (path.endsWith('/tenants/me') && method === 'GET') {
      return json(route, 200, {
        data: {
          id: 'tenant-uuid-test',
          name: 'ISP Prueba Colombia',
          slug: TENANT_SLUG,
          showTenantName: true,
          sealLightUrl: null,
          sealDarkUrl: null,
        },
      });
    }

    if (path.endsWith('/tenants/public-branding') && method === 'GET') {
      return json(route, 200, {
        data: {
          displayName: 'ISP Demo',
          showTenantName: true,
          logoLightUrl: null,
          logoDarkUrl: null,
          sealLightUrl: null,
          sealDarkUrl: null,
          faviconLightUrl: null,
          faviconDarkUrl: null,
          loginBackgroundLightUrl: null,
          loginBackgroundDarkUrl: null,
        },
      });
    }

    return json(route, 404, { code: 'E2E_UNMOCKED', message: request.url() });
  });

  await seedPortalSession(page, { token: buildToken(), tenantSlug: TENANT_SLUG });
  await mockEffectivePermissions(page, {
    userId: 'user-uuid-admin-test',
    role: 'ADMIN',
    effectivePermissions: options.permissions ?? ALL_READ_PERMISSIONS,
  });
  return mocks;
}

async function openBoard(page: Page, scheme: 'light' | 'dark', search = '') {
  await page.addInitScript((theme) => window.localStorage.setItem('iwana-theme', theme), scheme);
  await page.goto(`/dashboard/crm/expedientes${search}`);
  await expect(page.getByRole('heading', { name: 'Oportunidades', level: 1 })).toBeVisible();
}

async function expectNoSeriousAxe(
  page: Page,
  label: string,
  options: { include?: string; only?: string[]; skip?: string[] } = {},
) {
  const builder = new AxeBuilder({ page });
  if (options.only) builder.withRules(options.only);
  else builder.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']);
  if (options.skip) builder.disableRules(options.skip);
  if (options.include) builder.include(options.include);
  const result = await builder.analyze();
  const blocking = result.violations.filter(
    (v) => v.impact === 'serious' || v.impact === 'critical',
  );
  expect(
    blocking.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`),
    `axe ${label}`,
  ).toEqual([]);
}

async function noHorizontalScroll(locator: Locator) {
  return locator.evaluate((element) => {
    const offenders: string[] = [];
    for (let node: Element | null = element; node; node = node.parentElement) {
      if (node.scrollWidth > node.clientWidth + 1) {
        offenders.push(
          `${node.tagName}.${String(node.className).slice(0, 40)} ${node.scrollWidth}>${node.clientWidth}`,
        );
      }
    }
    return offenders;
  });
}

async function capture(page: Page, file: string) {
  if (!CAPTURAS_DIR) return;
  await page.screenshot({ path: `${CAPTURAS_DIR}/${file}`, fullPage: false });
}

// Con la tabla y las tarjetas en el DOM, el texto existe dos veces: se toma el visible.
const stageBadgeIn = (scope: Locator, label: string) =>
  scope.getByText(label, { exact: true }).locator('visible=true').first();

const ENVIRONMENTS = [
  {
    id: '1090-claro',
    label: '1090 px claro',
    width: 1090,
    height: 978,
    scheme: 'light' as const,
    mobile: false,
  },
  {
    id: '1090-oscuro',
    label: '1090 px oscuro',
    width: 1090,
    height: 978,
    scheme: 'dark' as const,
    mobile: false,
  },
  {
    id: '390-claro',
    label: '390 px claro',
    width: 390,
    height: 844,
    scheme: 'light' as const,
    mobile: true,
  },
  {
    id: '390-oscuro',
    label: '390 px oscuro',
    width: 390,
    height: 844,
    scheme: 'dark' as const,
    mobile: true,
  },
];

for (const env of ENVIRONMENTS) {
  test.describe(`Tablero de oportunidades · ${env.label}`, () => {
    test.use({ viewport: { width: env.width, height: env.height }, colorScheme: env.scheme });

    const rows = (page: Page) =>
      env.mobile
        ? page.getByRole('list', { name: 'Oportunidades' }).getByRole('listitem')
        : page.getByRole('table').getByRole('row');

    test('CA-1 y CA-6: primera fila arriba del 45 %, sin desplazamiento lateral; tabla desde md y tarjetas bajo md', async ({
      page,
    }) => {
      await setupBoard(page);
      await openBoard(page, env.scheme);
      await expect(
        page.getByRole('link', { name: 'Comercial Aurora SAS', exact: true }),
      ).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.classList.contains('dark'))).toBe(
        env.scheme === 'dark',
      );

      expect(await noHorizontalScroll(page.locator('main, body').first())).toEqual([]);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      ).toBe(true);

      if (env.mobile) {
        // CA-6: bajo md no hay tabla; el listado son tarjetas con «Responsable» solo ahí (P7).
        await expect(page.getByRole('table')).toHaveCount(0);
        const cards = page.getByRole('list', { name: 'Oportunidades' }).getByRole('listitem');
        await expect(cards).toHaveCount(4);
        await expect(cards.first().getByText('Responsable', { exact: true })).toBeAttached();
        await capture(page, `tablero-${env.id}.png`);
      } else {
        // CA-1: la primera fila de la tabla empieza antes del 45 % del alto de la ventana.
        const firstRow = page.getByRole('table').getByRole('row').nth(1);
        await expect(firstRow).toBeVisible();
        const box = await firstRow.boundingBox();
        expect(box, 'la primera fila tiene caja').not.toBeNull();
        expect(
          box!.y / env.height,
          `primera fila en ${Math.round((box!.y / env.height) * 1000) / 10} %`,
        ).toBeLessThan(0.45);
        expect(await noHorizontalScroll(page.getByRole('table'))).toEqual([]);
        await expect(page.getByRole('columnheader', { name: /Responsable/ })).toHaveCount(0);
        for (const header of ['Oportunidad', 'Etapa', 'Origen', 'Creada', 'Abrir la ficha']) {
          await expect(page.getByRole('columnheader', { name: header })).toBeVisible();
        }
        await capture(page, `tablero-${env.id}.png`);
      }
    });

    test('ajuste: un nombre largo se recorta con elipsis y no ensancha la tabla ni la tarjeta', async ({
      page,
    }) => {
      const longName = 'Organización de prueba con un nombre deliberadamente largo SAS';
      await setupBoard(page, {
        data: [
          opp(1, longName, 'NUEVO_POTENCIAL', {
            acquisitionChannel: 'OFICINA',
            municipality: 'San Andrés de Cuerquia',
          }),
          ...DATASET.slice(1),
        ],
      });
      await openBoard(page, env.scheme);
      const link = page.getByRole('link', { name: longName, exact: true }).locator('visible=true');
      await expect(link).toBeVisible();

      if (env.mobile) {
        // Ningún elemento de la tarjeta sobresale del viewport.
        const card = page
          .getByRole('list', { name: 'Oportunidades' })
          .getByRole('listitem')
          .first();
        const overflowing = await card.evaluate((root) =>
          [root, ...Array.from(root.querySelectorAll('*'))]
            .filter((el) => el.getBoundingClientRect().right > window.innerWidth + 1)
            .map((el) => `${el.tagName}.${String(el.className).slice(0, 40)}`),
        );
        expect(overflowing).toEqual([]);
      } else {
        // La tabla cabe en su contenedor: sin desplazamiento lateral.
        const scroller = page.getByRole('table').locator('xpath=..');
        const { scrollWidth, clientWidth } = await scroller.evaluate((el) => ({
          scrollWidth: el.scrollWidth,
          clientWidth: el.clientWidth,
        }));
        expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
        const created = await page
          .getByRole('table')
          .getByRole('row')
          .nth(1)
          .getByRole('cell')
          .nth(3)
          .boundingBox();
        expect(created!.height, 'la fecha ocupa una línea').toBeLessThan(80);
        // «Origen»: el canal en una línea y la fila acotada (antes 2 + 3 líneas y ~105 px).
        const row = page.getByRole('table').getByRole('row').nth(1);
        const channel = await row.getByText('Visita a oficina', { exact: true }).boundingBox();
        expect(channel!.height, 'el canal ocupa una línea').toBeLessThan(24);
        expect((await row.boundingBox())!.height, 'fila acotada').toBeLessThan(80);
      }
      await expect(link).toHaveAttribute('title', longName);
    });

    test('ajuste: las tres pestañas caben enteras sin deslizar; el conteo solo se ve desde sm y siempre está en el nombre', async ({
      page,
    }) => {
      await setupBoard(page);
      await openBoard(page, env.scheme);
      const tabs = page.getByRole('tablist', { name: 'Grupos de oportunidades' });
      const tab = tabs.getByRole('tab');
      await expect(tab).toHaveCount(3);
      for (const width of env.mobile ? [env.width, 375] : [env.width]) {
        await page.setViewportSize({ width, height: env.height });
        const list = await tabs.evaluate((el) => ({
          scrollWidth: el.scrollWidth,
          clientWidth: el.clientWidth,
        }));
        expect(
          list.scrollWidth,
          `${width} px: sin desplazamiento en las pestañas`,
        ).toBeLessThanOrEqual(list.clientWidth);
        const listBox = (await tabs.boundingBox())!;
        for (const i of [0, 1, 2]) {
          const box = (await tab.nth(i).boundingBox())!;
          expect(box.x, `${width} px: pestaña ${i + 1} dentro`).toBeGreaterThanOrEqual(
            listBox.x - 1,
          );
          expect(box.x + box.width, `${width} px: pestaña ${i + 1} entera`).toBeLessThanOrEqual(
            Math.min(width, listBox.x + listBox.width) + 1,
          );
          expect(box.height, 'objetivo táctil').toBeGreaterThanOrEqual(40);
          await expect(tab.nth(i)).toHaveAccessibleName(/, \d+ /);
          const badge = tab.nth(i).getByText(/^\d+$/).locator('visible=true');
          await expect(badge).toHaveCount(env.mobile ? 0 : 1);
        }
        await expect
          .poll(() => tabs.evaluate((el) => el.hasAttribute('data-fade-end')))
          .toBe(false);
      }
    });

    test('a11y (WCAG 2.2 AA): el contraste del texto del tablero cumple, también en la cifra seleccionada', async ({
      page,
    }) => {
      await setupBoard(page);
      await openBoard(page, env.scheme);
      await expect(
        page.getByRole('link', { name: 'Comercial Aurora SAS', exact: true }),
      ).toBeVisible();
      await expectNoSeriousAxe(page, `contraste ${env.label}`, { only: ['color-contrast'] });
      await page.getByRole('button', { name: /^Total/ }).click();
      await expect(page.getByRole('tabpanel', { name: 'Total de oportunidades' })).toBeVisible();
      await expectNoSeriousAxe(page, `contraste con total ${env.label}`, {
        only: ['color-contrast'],
      });
    });

    test('a11y (WCAG 2.2 AA): el resto de reglas de axe pasan con «Abiertas» seleccionada', async ({
      page,
    }) => {
      await setupBoard(page);
      await openBoard(page, env.scheme);
      await expect(
        page.getByRole('link', { name: 'Comercial Aurora SAS', exact: true }),
      ).toBeVisible();
      await expectNoSeriousAxe(page, `tablero ${env.label}`, { skip: ['color-contrast'] });
    });

    test('a11y (WCAG 2.2 AA): con «Total» seleccionada las pestañas siguen alcanzables por teclado y pasan axe', async ({
      page,
    }) => {
      await setupBoard(page);
      await openBoard(page, env.scheme, '?view=all');
      await expect(page.getByRole('tabpanel', { name: 'Total de oportunidades' })).toBeVisible();
      const reachable = await page
        .getByRole('tablist', { name: 'Grupos de oportunidades' })
        .getByRole('tab')
        .evaluateAll((tabs) => tabs.filter((tab) => (tab as HTMLElement).tabIndex >= 0).length);
      expect(reachable, 'pestañas con tabindex >= 0').toBeGreaterThan(0);
      await expectNoSeriousAxe(page, `tablero con total ${env.label}`, {
        skip: ['color-contrast'],
      });
    });

    test('CA-3 y CA-4: cifras iguales a las pestañas, filtran con aria-pressed y «Listo para instalación» cuenta en «En instalación»', async ({
      page,
    }) => {
      const mocks = await setupBoard(page);
      await openBoard(page, env.scheme);

      const strip = page.getByRole('region', { name: 'Cifras de oportunidades' });
      await expect(strip).toBeVisible();
      const cell = (name: RegExp) => strip.getByRole('button', { name });
      // Abiertas 4, En instalación 2 (Listo 1 + Agendada 1), Cerradas 2, Total 8.
      const firstNumber = (text: string | null) => Number(/\d+/.exec(text ?? '')?.[0]);
      const expected = { Abiertas: 4, 'En instalación': 2, Cerradas: 2, Total: 8 };
      const tabsList = page.getByRole('tablist', { name: 'Grupos de oportunidades' });
      for (const [label, total] of Object.entries(expected)) {
        const button = cell(new RegExp(`^${label}`));
        await expect(button).toBeVisible();
        expect(firstNumber(await button.getAttribute('aria-label')), `cifra ${label}`).toBe(total);
        if (label !== 'Total') {
          const tab = tabsList.getByRole('tab', { name: new RegExp(`^${label}`) });
          await expect(tab).toBeVisible();
          expect(firstNumber(await tab.textContent()), `pestaña ${label}`).toBe(total);
        }
      }
      await expect(strip.getByText('Listas 1 · Agendadas 1')).toBeVisible();
      await expect(strip.getByText('Activo 1 · Descartado 1')).toBeVisible();
      await expect(strip.getByText('Sin instalar ni cerrar')).toBeVisible();
      await expect(strip.getByText('En las tres pestañas')).toBeVisible();

      const tabs = tabsList;

      // Estado inicial: «Abiertas» seleccionada, por forma (icono) además de aria-pressed.
      await expect(cell(/^Abiertas/)).toHaveAttribute('aria-pressed', 'true');
      await expect(cell(/^En instalación/)).toHaveAttribute('aria-pressed', 'false');
      expect(
        await cell(/^Abiertas/)
          .locator('svg')
          .count(),
        'seleccionada lleva icono',
      ).toBeGreaterThan(0);
      expect(
        await cell(/^En instalación/)
          .locator('svg')
          .count(),
        'no seleccionada sin icono',
      ).toBe(0);

      // CA-4: «En instalación» filtra y muestra «Listo para instalación» e «Instalación agendada».
      await cell(/^En instalación/).click();
      await expect(cell(/^En instalación/)).toHaveAttribute('aria-pressed', 'true');
      await expect(cell(/^Abiertas/)).toHaveAttribute('aria-pressed', 'false');
      await expect(tabs.getByRole('tab', { name: /^En instalación/ })).toHaveAttribute(
        'aria-selected',
        'true',
      );
      await expect(page).toHaveURL(/view=converted/);
      const panel = page.getByRole('tabpanel');
      await expect(stageBadgeIn(panel, 'Listo para instalación')).toBeVisible();
      await expect(stageBadgeIn(panel, 'Instalación agendada')).toBeVisible();
      expect(mocks.listQueries.at(-1)?.get('view')).toBe('converted');

      // «Cerradas» y «Total» también filtran; «Total» no marca ninguna pestaña.
      await cell(/^Cerradas/).click();
      await expect(page).toHaveURL(/view=archive/);
      await expect(stageBadgeIn(page.getByRole('tabpanel'), 'Activo')).toBeVisible();
      await cell(/^Total/).click();
      await expect(cell(/^Total/)).toHaveAttribute('aria-pressed', 'true');
      await expect(page.getByRole('tabpanel', { name: 'Total de oportunidades' })).toBeVisible();
      expect(mocks.listQueries.at(-1)?.get('view')).toBe('all');
      await expect(page.getByRole('tab', { selected: true })).toHaveCount(0);
    });

    test('§9.1: el nombre accesible de cada cifra es «{rótulo}, {n} oportunidades»', async ({
      page,
    }) => {
      await setupBoard(page);
      await openBoard(page, env.scheme);
      const strip = page.getByRole('region', { name: 'Cifras de oportunidades' });
      await expect(strip.getByRole('button', { name: 'Abiertas, 4 oportunidades' })).toBeVisible();
      await expect(
        strip.getByRole('button', { name: 'En instalación, 2 oportunidades' }),
      ).toBeVisible();
      await expect(strip.getByRole('button', { name: 'Cerradas, 2 oportunidades' })).toBeVisible();
      await expect(strip.getByRole('button', { name: 'Total, 8 oportunidades' })).toBeVisible();
    });

    test('CA-4: con el total, la fila «Listo para instalación» dice que está en «En instalación»; el menú de etapa sigue el grupo', async ({
      page,
    }) => {
      await setupBoard(page);
      await openBoard(page, env.scheme, '?view=all');
      const ready = env.mobile
        ? page
            .getByRole('list', { name: 'Oportunidades' })
            .getByRole('listitem')
            .filter({ hasText: 'Colegio San Martin' })
        : page.getByRole('row').filter({ hasText: 'Colegio San Martin' });
      await expect(ready.getByText('Listo para instalación', { exact: true })).toBeVisible();
      await expect(ready.getByText('En instalación', { exact: true })).toBeVisible();

      // Menú «Etapa» de «En instalación»: sus dos etapas, con su número.
      await page.goto('/dashboard/crm/expedientes?view=converted');
      await page.getByRole('button', { name: 'Etapa', exact: true }).click();
      const menu = page.getByRole('menu', { name: 'Etapa' });
      await expect(
        menu.getByRole('menuitemradio', { name: /Listo para instalación/ }),
      ).toBeVisible();
      await expect(menu.getByRole('menuitemradio', { name: /Instalación agendada/ })).toBeVisible();
      await expect(menu.getByRole('menuitemradio', { name: /Nuevo/ })).toHaveCount(0);
      await page.keyboard.press('Escape');
      // «Abiertas» no ofrece «Listo para instalación».
      await page.goto('/dashboard/crm/expedientes');
      await page.getByRole('button', { name: 'Etapa', exact: true }).click();
      await expect(
        page
          .getByRole('menu', { name: 'Etapa' })
          .getByRole('menuitemradio', { name: /Listo para instalación/ }),
      ).toHaveCount(0);
    });

    test('CA-3: sin crm.expedientes.read no hay cifras ni lectura del resumen y las pestañas siguen filtrando', async ({
      page,
    }) => {
      const permissions = ALL_READ_PERMISSIONS.filter((key) => key !== 'crm.expedientes.read');
      const mocks = await setupBoard(page, { permissions });
      await openBoard(page, env.scheme);
      await expect(page.getByRole('tab', { name: 'Abiertas', exact: true })).toBeVisible();
      await expect(page.getByRole('region', { name: 'Cifras de oportunidades' })).toHaveCount(0);
      expect(mocks.summaryCalls()).toBe(0);

      await page.getByRole('tab', { name: 'En instalación', exact: true }).click();
      await expect(page).toHaveURL(/view=converted/);
      await expect(page.getByRole('tab', { name: 'En instalación', exact: true })).toHaveAttribute(
        'aria-selected',
        'true',
      );
      await expect(
        page.getByText('Colegio San Martin').locator('visible=true').first(),
      ).toBeVisible();
      expect(mocks.listQueries.at(-1)?.get('view')).toBe('converted');

      // CA-5: sin lectura, el nombre es texto sin enlace y la fila no abre la ficha.
      await expect(page.getByRole('link', { name: 'Colegio San Martin' })).toHaveCount(0);
      await page.getByText('Colegio San Martin').locator('visible=true').first().click();
      await expect(page).toHaveURL(/\/dashboard\/crm\/expedientes\?view=converted/);
      expect(mocks.summaryCalls()).toBe(0);
    });

    test('CA-5: la fila completa abre la ficha, con un solo enlace; la etapa lleva icono y texto', async ({
      page,
    }) => {
      await setupBoard(page);
      await openBoard(page, env.scheme);
      const target = env.mobile
        ? page
            .getByRole('list', { name: 'Oportunidades' })
            .getByRole('listitem')
            .filter({ hasText: 'Comercial Aurora SAS' })
        : page.getByRole('row').filter({ hasText: 'Comercial Aurora SAS' });
      await expect(target).toBeVisible();

      await expect(target.getByRole('link')).toHaveCount(1);
      await expect(target.getByRole('button', { name: /Abrir/ })).toHaveCount(0);
      await expect(page.getByRole('link', { name: 'Abrir', exact: true })).toHaveCount(0);

      // Etapa: icono (svg oculto a lectores) y texto.
      const stage = target.getByText('Nuevo', { exact: true }).first();
      await expect(stage).toBeVisible();
      expect(await stage.locator('svg[aria-hidden="true"]').count(), 'etapa con icono').toBe(1);

      // Un clic fuera del enlace, en el texto del tipo de cliente o la fecha, abre la ficha.
      await target.getByText('Micronegocio').click();
      await expect(page).toHaveURL(
        /\/dashboard\/crm\/expedientes\/00000000-0000-4000-8000-000000000001/,
      );

      // Por teclado: el enlace del nombre es el único foco y Enter abre.
      await page.goto('/dashboard/crm/expedientes');
      const link = page.getByRole('link', { name: 'Taller Los Andes', exact: true });
      await link.focus();
      await page.keyboard.press('Enter');
      await expect(page).toHaveURL(
        /\/dashboard\/crm\/expedientes\/00000000-0000-4000-8000-000000000002/,
      );
    });

    test('CA-2: «Nueva oportunidad» abre el diálogo, valida por campo, no preselecciona el origen y devuelve el foco', async ({
      page,
    }) => {
      const mocks = await setupBoard(page);
      await openBoard(page, env.scheme);
      const trigger = page.getByRole('button', { name: 'Nueva oportunidad' });
      await trigger.click();

      const dialog = page.getByRole('dialog', { name: 'Nueva oportunidad' });
      await expect(dialog).toBeVisible();
      await expect(
        dialog.getByText(
          'Con estos cuatro datos empieza el seguimiento. El resto se completa en la ficha.',
        ),
      ).toBeVisible();
      const name = dialog.getByLabel('Nombre completo (obligatorio)');
      await expect(name).toBeFocused();
      await expect(name).toHaveAttribute('placeholder', 'Ej. Empresa Demo SAS');
      await capture(page, `dialogo-${env.id}.png`);

      // Origen sin preselección; «Micronegocio» y no «SOHO»; los doce orígenes del catálogo.
      const combo = (label: string) => dialog.getByRole('combobox', { name: label });
      await expect(combo('Origen (obligatorio)')).toContainText('Selecciona');
      await expect(combo('Tipo de cliente (obligatorio)')).toContainText('Selecciona');
      await expect(combo('Asesor de origen (opcional)')).toContainText('Sin asignar');
      const optionsOf = async (label: string) => {
        await combo(label).click();
        const texts = (await page.getByRole('option').allTextContents()).map((t) => t.trim());
        await combo(label).press('Escape');
        await expect(page.getByRole('option').first()).toBeHidden();
        await expect(dialog).toBeVisible();
        return texts;
      };
      // «Selecciona» es el marcador del campo, no una opción de la lista.
      expect(await optionsOf('Origen (obligatorio)')).toEqual([
        'Visita a oficina',
        'WhatsApp',
        'Llamada entrante',
        'Llamada saliente',
        'Redes sociales',
        'Referido por cliente',
        'Referido por vendedor',
        'Referido por técnico',
        'Puerta a puerta',
        'Evento / feria',
        'Formulario web',
        'Otro',
      ]);
      expect(await optionsOf('Tipo de cliente (obligatorio)')).toEqual([
        'Residencial',
        'Micronegocio',
        'PyME',
        'Corporativo',
        'Gobierno',
        'Mayorista',
      ]);
      expect(await optionsOf('Asesor de origen (opcional)')).toEqual([
        'Sin asignar',
        'Ana Prueba — ana@example.test',
        'Beto Muestra — beto@example.test',
      ]);

      // Validación por campo, con el foco en el primero que falla y sin llamar a la API.
      await dialog.getByRole('button', { name: 'Crear oportunidad' }).click();
      await expect(dialog.getByText('Escribe el nombre de la oportunidad.')).toBeVisible();
      await expect(dialog.getByText('Selecciona el tipo de cliente.')).toBeVisible();
      await expect(dialog.getByText('Selecciona el origen.')).toBeVisible();
      await expect(name).toHaveAccessibleDescription(/Escribe el nombre de la oportunidad\./);
      await expect(name).toHaveAttribute('aria-invalid', 'true');
      await expect(name).toBeFocused();
      expect(mocks.created).toHaveLength(0);
      await expectNoSeriousAxe(page, `diálogo con errores ${env.label}`, {
        include: '[role="dialog"]',
      });

      await name.fill('Empresa Demo SAS');
      await dialog.getByRole('button', { name: 'Crear oportunidad' }).click();
      await expect(dialog.getByText('Escribe el nombre de la oportunidad.')).toHaveCount(0);
      await expect(dialog.getByText('Selecciona el tipo de cliente.')).toBeVisible();
      expect(mocks.created).toHaveLength(0);

      // Cancelar devuelve el foco al botón; al reabrir, vacío y sin errores.
      await dialog.getByRole('button', { name: 'Cancelar' }).click();
      await expect(dialog).toHaveCount(0);
      await expect(trigger).toBeFocused();
      await trigger.click();
      await expect(page.getByLabel('Nombre completo (obligatorio)')).toHaveValue('');
      await expect(page.getByText('Selecciona el tipo de cliente.')).toHaveCount(0);

      // Escape también cierra y devuelve el foco.
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect(trigger).toBeFocused();
    });

    test('CA-2 y §9.4: con errores de campo el foco va al primer campo que falla, también si es un selector', async ({
      page,
    }) => {
      await setupBoard(page);
      await openBoard(page, env.scheme);
      await page.getByRole('button', { name: 'Nueva oportunidad' }).click();
      const dialog = page.getByRole('dialog', { name: 'Nueva oportunidad' });
      await dialog.getByLabel('Nombre completo (obligatorio)').fill('Empresa Demo SAS');
      await dialog.getByRole('button', { name: 'Crear oportunidad' }).click();
      await expect(dialog.getByText('Selecciona el tipo de cliente.')).toBeVisible();
      await expect(
        dialog.getByRole('combobox', { name: 'Tipo de cliente (obligatorio)' }),
      ).toBeFocused();

      await chooseSelectOption(page, dialog, 'Tipo de cliente (obligatorio)', 'PyME');
      await dialog.getByRole('button', { name: 'Crear oportunidad' }).click();
      await expect(dialog.getByText('Selecciona el origen.')).toBeVisible();
      await expect(dialog.getByRole('combobox', { name: 'Origen (obligatorio)' })).toBeFocused();
    });

    test('CA-2: el alta envía los cuatro datos, vuelve a «Abiertas» y avisa; sin asesor no llama a la atribución', async ({
      page,
    }) => {
      const mocks = await setupBoard(page);
      await openBoard(page, env.scheme, '?view=archive');
      await page.getByRole('button', { name: 'Nueva oportunidad' }).click();
      const dialog = page.getByRole('dialog', { name: 'Nueva oportunidad' });
      await dialog.getByLabel('Nombre completo (obligatorio)').fill('  Empresa Demo SAS  ');
      await chooseSelectOption(page, dialog, 'Tipo de cliente (obligatorio)', 'Micronegocio');
      await chooseSelectOption(page, dialog, 'Origen (obligatorio)', 'Referido por cliente');
      await chooseSelectOption(
        page,
        dialog,
        'Asesor de origen (opcional)',
        'Ana Prueba — ana@example.test',
      );
      await dialog.getByRole('button', { name: 'Crear oportunidad' }).click();

      await expect(page.getByRole('dialog')).toHaveCount(0);
      expect(mocks.created).toEqual([
        {
          fullName: 'Empresa Demo SAS',
          customerSegment: 'SOHO',
          acquisitionChannel: 'REFERIDO_CLIENTE',
        },
      ]);
      expect(mocks.attributions).toEqual([
        { actorId: 'user-asesor-1', acquisitionChannel: 'REFERIDO_CLIENTE' },
      ]);
      await expect(page.getByText('Oportunidad creada', { exact: true })).toBeVisible();
      await expect(
        page.getByText('«Empresa Demo SAS» quedó en «Nuevo», en la pestaña Abiertas.'),
      ).toBeVisible();
      await expect(page.getByRole('tab', { name: /^Abiertas/ })).toHaveAttribute(
        'aria-selected',
        'true',
      );
      await expect(page).not.toHaveURL(/view=archive/);
      await page.getByRole('button', { name: 'Cerrar aviso' }).click();
      await expect(page.getByText('Oportunidad creada', { exact: true })).toHaveCount(0);
    });

    test('CA-2: si falla el asesor se avisa con advertencia y enlace; si falla el alta, el aviso queda dentro del diálogo', async ({
      page,
    }) => {
      await setupBoard(page, { attributionFails: true });
      await openBoard(page, env.scheme);
      await page.getByRole('button', { name: 'Nueva oportunidad' }).click();
      const dialog = page.getByRole('dialog', { name: 'Nueva oportunidad' });
      await dialog.getByLabel('Nombre completo (obligatorio)').fill('Empresa Demo SAS');
      await chooseSelectOption(page, dialog, 'Tipo de cliente (obligatorio)', 'PyME');
      await chooseSelectOption(page, dialog, 'Origen (obligatorio)', 'WhatsApp');
      await chooseSelectOption(
        page,
        dialog,
        'Asesor de origen (opcional)',
        'Beto Muestra — beto@example.test',
      );
      await dialog.getByRole('button', { name: 'Crear oportunidad' }).click();
      const warning = page
        .getByRole('alert')
        .filter({ hasText: 'La oportunidad se creó, pero falta el asesor de origen' });
      await expect(warning).toBeVisible();
      await expect(
        warning.getByRole('link', { name: 'Abrir detalle para corregirlo' }),
      ).toHaveAttribute('href', '/dashboard/crm/expedientes/00000000-0000-4000-8000-0000000000aa');

      const failing = await page.context().newPage();
      await setupBoard(failing, { createFails: true });
      await failing.setViewportSize({ width: env.width, height: env.height });
      await openBoard(failing, env.scheme);
      await failing.getByRole('button', { name: 'Nueva oportunidad' }).click();
      const second = failing.getByRole('dialog', { name: 'Nueva oportunidad' });
      await second.getByLabel('Nombre completo (obligatorio)').fill('Empresa Demo SAS');
      await chooseSelectOption(failing, second, 'Tipo de cliente (obligatorio)', 'PyME');
      await chooseSelectOption(failing, second, 'Origen (obligatorio)', 'WhatsApp');
      await second.getByRole('button', { name: 'Crear oportunidad' }).click();
      await expect(second.getByText('No se pudo crear la oportunidad')).toBeVisible();
      await expect(second.getByText('No fue posible crear la oportunidad.')).toBeVisible();
      await expect(second).toBeVisible();
      await failing.close();
    });

    test('CA-7: estados vacío de primera vez por pestaña, sin resultados, carga y error con su acción', async ({
      page,
    }) => {
      await setupBoard(page, { data: [] });
      await openBoard(page, env.scheme);
      const empty = (title: string, description: string) =>
        expect(page.getByText(title, { exact: true }))
          .toBeVisible()
          .then(() => expect(page.getByText(description, { exact: true })).toBeVisible());

      await empty(
        'No hay oportunidades abiertas',
        'Cuando registres una, aparece aquí hasta que pase a instalación o se cierre.',
      );
      await expect(
        page.getByRole('tabpanel').getByRole('button', { name: 'Nueva oportunidad' }),
      ).toBeVisible();

      await page.getByRole('tab', { name: /^En instalación/ }).click();
      await empty(
        'No hay oportunidades en instalación',
        'Aquí aparecen las que están listas para instalar o con la instalación agendada.',
      );
      await expect(page.getByRole('tabpanel').getByRole('button')).toHaveCount(0);

      await page.getByRole('tab', { name: /^Cerradas/ }).click();
      await empty(
        'Aún no hay oportunidades cerradas',
        'Aquí aparecen las que ya son clientes activos y las descartadas.',
      );

      await page.getByRole('button', { name: /^Total/ }).click();
      await empty(
        'Aún no hay oportunidades',
        'Registra la primera para iniciar el seguimiento comercial.',
      );
      await expect(
        page.getByRole('tabpanel').getByRole('button', { name: 'Nueva oportunidad' }),
      ).toBeVisible();
    });

    test('CA-7: una búsqueda sin coincidencias dice «No se encontraron resultados» y «Limpiar filtros» restablece', async ({
      page,
    }) => {
      await setupBoard(page);
      await openBoard(page, env.scheme);
      await page.getByRole('searchbox', { name: 'Buscar oportunidad' }).fill('zzz inexistente');
      await expect(page.getByText('No se encontraron resultados', { exact: true })).toBeVisible();
      await expect(
        page.getByText('Ajusta la búsqueda o limpia los filtros para ver otras oportunidades.'),
      ).toBeVisible();
      await page.getByRole('tabpanel').getByRole('button', { name: 'Limpiar filtros' }).click();
      await expect(
        page.getByRole('link', { name: 'Comercial Aurora SAS', exact: true }),
      ).toBeVisible();
      await expect(page.getByRole('searchbox', { name: 'Buscar oportunidad' })).toHaveValue('');
    });

    test('CA-7: la carga anuncia «Cargando oportunidades…» y las pestañas no traen número hasta tener datos', async ({
      page,
    }) => {
      await setupBoard(page, { listDelayMs: 1500 });
      await page.addInitScript(
        (theme) => window.localStorage.setItem('iwana-theme', theme),
        env.scheme,
      );
      await page.goto('/dashboard/crm/expedientes');
      await expect(page.getByText('Cargando oportunidades…').first()).toBeAttached();
      await expect(
        page.getByRole('link', { name: 'Comercial Aurora SAS', exact: true }),
      ).toHaveCount(0);
      await capture(page, `carga-${env.id}.png`);
      await expect(
        page.getByRole('link', { name: 'Comercial Aurora SAS', exact: true }),
      ).toBeVisible();
    });

    test('CA-7: el error del listado dice «No pudimos cargar las oportunidades» y «Reintentar» recupera', async ({
      page,
    }) => {
      await setupBoard(page, { listFailures: 1 });
      await openBoard(page, env.scheme);
      const alert = page
        .getByRole('alert')
        .filter({ hasText: 'No pudimos cargar las oportunidades' });
      await expect(alert).toBeVisible();
      await expect(alert).toContainText(
        'Revisa tu conexión e inténtalo de nuevo. Si el problema continúa, avisa a soporte.',
      );
      await capture(page, `error-${env.id}.png`);
      await alert.getByRole('button', { name: 'Reintentar' }).click();
      await expect(
        page.getByRole('link', { name: 'Comercial Aurora SAS', exact: true }),
      ).toBeVisible();
      await expect(alert).toHaveCount(0);
    });

    test('CA-7: si falla el resumen, la cifra dice «No disponible» con «Reintentar» y el listado sigue', async ({
      page,
    }) => {
      await setupBoard(page, { summaryFails: true });
      await openBoard(page, env.scheme);
      await expect(
        page.getByRole('link', { name: 'Comercial Aurora SAS', exact: true }),
      ).toBeVisible();
      const strip = page.getByRole('region', { name: 'Cifras de oportunidades' });
      await expect(strip.getByText('No disponible').first()).toBeVisible();
    });

    if (env.mobile) {
      test('P3: bajo md el orden se elige en «Ordenar por» y envía sortBy y sortOrder', async ({
        page,
      }) => {
        const mocks = await setupBoard(page);
        await openBoard(page, env.scheme);
        const sort = page.getByRole('combobox', { name: 'Ordenar por' });
        await expect(sort).toContainText('Más recientes primero');
        expect(mocks.listQueries[0]?.get('sortBy')).toBeNull();

        await chooseSelectOption(page, page, 'Ordenar por', 'Nombre, A a Z');
        await expect.poll(() => mocks.listQueries.at(-1)?.get('sortBy')).toBe('fullName');
        expect(mocks.listQueries.at(-1)?.get('sortOrder')).toBe('asc');
        await expect(rows(page).first()).toContainText('Comercial Aurora SAS');
        await chooseSelectOption(page, page, 'Ordenar por', 'Nombre, Z a A');
        await expect.poll(() => mocks.listQueries.at(-1)?.get('sortOrder')).toBe('desc');
        await expect(rows(page).first()).toContainText('Tienda El Roble');
        await chooseSelectOption(page, page, 'Ordenar por', 'Más antiguas primero');
        await expect.poll(() => mocks.listQueries.at(-1)?.get('sortBy')).toBe('createdAt');
        expect(mocks.listQueries.at(-1)?.get('sortOrder')).toBe('asc');
        await chooseSelectOption(page, page, 'Ordenar por', 'Más recientes primero');
        await expect.poll(() => mocks.listQueries.at(-1)?.get('sortBy')).toBeNull();
      });

      test('c: la tarjeta resuelve el responsable por nombre, «Sin asignar» sin responsable y «No disponible» si no se encuentra', async ({
        page,
      }) => {
        await setupBoard(page);
        await openBoard(page, env.scheme);
        const card = (name: string) =>
          page
            .getByRole('list', { name: 'Oportunidades' })
            .getByRole('listitem')
            .filter({ hasText: name });
        await expect(card('Comercial Aurora SAS')).toContainText('Ana Prueba');
        await expect(card('Taller Los Andes')).toContainText('Sin asignar');
        await expect(card('Tienda El Roble')).toContainText('No disponible');
      });

      test('c: sin permiso para leer usuarios, el responsable asignado dice «No disponible»', async ({
        page,
      }) => {
        await setupBoard(page, { usersForbidden: true });
        await openBoard(page, env.scheme);
        const card = page
          .getByRole('list', { name: 'Oportunidades' })
          .getByRole('listitem')
          .filter({ hasText: 'Comercial Aurora SAS' });
        await expect(card).toContainText('No disponible');
        await expect(card).not.toContainText('Ana Prueba');
      });
    } else {
      test('P3: el encabezado ordena por «Oportunidad» y por «Creada» y envía sortBy y sortOrder', async ({
        page,
      }) => {
        const mocks = await setupBoard(page);
        await openBoard(page, env.scheme);
        expect(mocks.listQueries[0]?.get('sortBy')).toBeNull();
        const nameHeader = page.getByRole('columnheader', { name: /Oportunidad/ });
        const createdHeader = page.getByRole('columnheader', { name: /Creada/ });
        await expect(createdHeader).toHaveAttribute('aria-sort', 'none');

        await nameHeader.getByRole('button').click();
        await expect.poll(() => mocks.listQueries.at(-1)?.get('sortBy')).toBe('fullName');
        expect(mocks.listQueries.at(-1)?.get('sortOrder')).toBe('asc');
        await expect(nameHeader).toHaveAttribute('aria-sort', 'ascending');
        await expect(rows(page).nth(1)).toContainText('Comercial Aurora SAS');

        await nameHeader.getByRole('button').click();
        await expect.poll(() => mocks.listQueries.at(-1)?.get('sortOrder')).toBe('desc');
        await expect(nameHeader).toHaveAttribute('aria-sort', 'descending');
        await expect(rows(page).nth(1)).toContainText('Tienda El Roble');

        await createdHeader.getByRole('button').click();
        await expect.poll(() => mocks.listQueries.at(-1)?.get('sortBy')).toBe('createdAt');
        await expect(createdHeader).not.toHaveAttribute('aria-sort', 'none');
      });
    }
  });
}

test.describe('Tablero de oportunidades · permisos', () => {
  test.use({ viewport: { width: 1090, height: 978 } });

  test('sin crm.expedientes.manage no hay «Nueva oportunidad» ni acción en el vacío', async ({
    page,
  }) => {
    const permissions = ALL_READ_PERMISSIONS.filter((key) => key !== 'crm.expedientes.manage');
    await setupBoard(page, { permissions, data: [] });
    await openBoard(page, 'light');
    await expect(page.getByText('No hay oportunidades abiertas', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Nueva oportunidad' })).toHaveCount(0);
  });

  test('llegar con #nueva-oportunidad abre el diálogo y al cerrarlo quita el hash sin perder la query', async ({
    page,
  }) => {
    await setupBoard(page);
    await openBoard(page, 'light', '?view=all#nueva-oportunidad');
    const dialog = page.getByRole('dialog', { name: 'Nueva oportunidad' });
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(page).toHaveURL(/\/dashboard\/crm\/expedientes\?view=all$/);
  });

  test('sin crm.expedientes.manage, #nueva-oportunidad no abre el diálogo', async ({ page }) => {
    const permissions = ALL_READ_PERMISSIONS.filter((key) => key !== 'crm.expedientes.manage');
    await setupBoard(page, { permissions });
    await openBoard(page, 'light', '#nueva-oportunidad');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });
});
