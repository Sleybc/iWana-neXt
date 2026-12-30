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
 * Textos: spec CRM 2026-05-11 §9. Tarjetas y etapas que filtran: contrato DS 2026-12-08 §3.24 y
 * §3.33 (v2.61). Sin pestañas: la vista se elige en las tarjetas y la etapa en su fila de reparto.
 * API simulada con datos ficticios; sin PII.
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
  /** Cuántas lecturas del resumen fallan con 500 antes de responder bien. */
  summaryFailures?: number;
  /** A partir de cuántas lecturas buenas el resumen empieza a fallar. */
  summaryFailsAfter?: number;
  usersForbidden?: boolean;
  createFails?: boolean;
  /** Milisegundos que tarda el listado según lo pedido (respuestas atrasadas). */
  listDelayFor?: (params: URLSearchParams) => number;
  /** El resumen responde 500 en la lectura número `call` (desde 1) si devuelve `true`. */
  summaryFailsWhen?: (call: number) => boolean;
  /** El listado responde 500 para esta petición. */
  listFailsFor?: (params: URLSearchParams) => boolean;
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
  // Copia: el alta añade a ella y las cifras siguientes la cuentan.
  const data = [...(options.data ?? DATASET)];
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
      const failing =
        options.summaryFails ||
        options.summaryFailsWhen?.(summaryCalls) ||
        summaryCalls <= (options.summaryFailures ?? 0) ||
        summaryCalls > (options.summaryFailsAfter ?? Infinity);
      if (failing) return json(route, 500, { message: 'summary down' });
      const counts: Record<string, number> = {};
      for (const item of data) counts[item.status] = (counts[item.status] ?? 0) + 1;
      return json(route, 200, { data: counts, total: data.length });
    }

    if (path.endsWith('/crm/expedientes') && method === 'GET') {
      mocks.listQueries.push(url.searchParams);
      const delay = options.listDelayFor?.(url.searchParams) ?? options.listDelayMs;
      if (delay) await new Promise((r) => setTimeout(r, delay));
      if (options.listFailsFor?.(url.searchParams)) {
        return json(route, 500, { message: 'list down' });
      }
      if (listFailures > 0) {
        listFailures -= 1;
        return json(route, 500, { message: 'list down' });
      }
      const view = url.searchParams.get('view') ?? 'open';
      const status = url.searchParams.get('status');
      let rows = data.filter(
        (item) =>
          (view === 'all' || GROUP_OF[item.status] === view) && (!status || item.status === status),
      );
      const sortBy = url.searchParams.get('sortBy') ?? 'createdAt';
      const dir = url.searchParams.get('sortOrder') === 'asc' ? 1 : -1;
      rows = [...rows].sort((a, b) =>
        sortBy === 'fullName'
          ? a.fullName.localeCompare(b.fullName) * dir
          : a.createdAt.localeCompare(b.createdAt) * dir,
      );
      const limit = Number(url.searchParams.get('limit') ?? 20);
      const pageNumber = Number(url.searchParams.get('page') ?? 1);
      const totalPages = Math.ceil(rows.length / limit);
      return json(route, 200, {
        data: rows.slice((pageNumber - 1) * limit, pageNumber * limit),
        total: rows.length,
        meta: {
          nextCursor: null,
          total: rows.length,
          totalIsEstimate: false,
          page: pageNumber,
          limit,
          totalPages,
          hasMore: pageNumber < totalPages,
          mode: 'page',
          capabilities: { randomAccess: true, sortableFields: [] },
          sort: null,
        },
      });
    }

    if (path.endsWith('/crm/expedientes') && method === 'POST') {
      mocks.created.push(request.postDataJSON() as Record<string, unknown>);
      if (options.createFails) return json(route, 500, { message: 'create down' });
      const body = request.postDataJSON() as { fullName: string };
      const created = {
        ...opp(0, body.fullName, 'NUEVO_POTENCIAL'),
        id: '00000000-0000-4000-8000-0000000000aa',
      };
      data.push(created);
      return json(route, 201, { data: created });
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

const cardsGroup = (page: Page) => page.getByRole('group', { name: 'Cifras de oportunidades' });
const cardButton = (page: Page, label: string) =>
  cardsGroup(page).getByRole('button', { name: new RegExp(`^${label}`) });
/** Fila de reparto de la tarjeta elegida: un chip por etapa, resultado o grupo. */
const chipRow = (page: Page, card: string) =>
  page.getByRole('group', { name: `Reparto de ${card}` });
const chip = (page: Page, card: string, label: string) =>
  chipRow(page, card).getByRole('button', { name: new RegExp(`^${label}, `) });
const listRegion = (page: Page, name: string) =>
  page.getByRole('region', { name: `Oportunidades: ${name}`, exact: true });
const plural = (count: number) => `${count} ${count === 1 ? 'oportunidad' : 'oportunidades'}`;

const SUMMARY_MISSING = 'No se pudieron cargar las cifras';
const SUMMARY_STALE = 'No se pudieron actualizar las cifras';

/**
 * La región, las filas (tabla o tarjetas) y el anuncio dicen el mismo grupo y la misma cuenta; con
 * el resumen caído, el anuncio añade su aviso (WCAG 4.1.3).
 */
async function expectList(
  page: Page,
  name: string,
  count: number,
  mobile = false,
  summaryFailure?: string,
) {
  const region = listRegion(page, name);
  await expect(region).toBeVisible();
  if (mobile) await expect(region.getByRole('listitem')).toHaveCount(count);
  else await expect(region.getByRole('row')).toHaveCount(count + 1);
  const announcement = [`${plural(count)} en ${name}`, summaryFailure].filter(Boolean).join('. ');
  await expect(page.getByText(announcement, { exact: true })).toBeAttached();
}

const queryOf = (page: Page) => {
  const params = new URL(page.url()).searchParams;
  return { view: params.get('view'), status: params.get('status') };
};

const CARD_LABELS = ['Abiertas', 'En instalación', 'Cerradas', 'Total'] as const;

/** Lo que dice cada tarjeta con `DATASET`, escrito a mano (§3.33): el total suma su reparto. */
const CARDS = [
  {
    label: 'Abiertas',
    figure: 4,
    description: 'Sin instalar ni cerrar',
    chart: 'Reparto por etapa',
    parts: [
      ['Nuevo', 1],
      ['Precalificado', 1],
      ['Validando cobertura', 1],
      ['En cotización', 1],
    ],
  },
  {
    label: 'En instalación',
    figure: 2,
    description: 'Listas o con fecha',
    chart: 'Reparto por etapa',
    parts: [
      ['Listas', 1],
      ['Agendadas', 1],
    ],
  },
  {
    label: 'Cerradas',
    figure: 2,
    description: 'Terminaron el proceso',
    chart: 'Reparto por resultado',
    parts: [
      ['Activo', 1],
      ['Descartado', 1],
    ],
  },
  {
    label: 'Total',
    figure: 8,
    description: 'Todas las etapas',
    chart: 'Reparto por grupo',
    parts: [
      ['Abiertas', 4],
      ['En instalación', 2],
      ['Cerradas', 2],
    ],
  },
] as const;

/** Cifras distintas por etapa y por grupo: un reparto cruzado o un total ajeno no coinciden. */
const SPREAD_COUNTS: Record<Stage, number> = {
  NUEVO_POTENCIAL: 4,
  PRECALIFICADO: 3,
  VALIDANDO_COBERTURA: 2,
  EN_COTIZACION: 1,
  LISTO_PARA_INSTALACION: 1,
  INSTALACION_AGENDADA: 2,
  CLIENTE_ACTIVO: 3,
  DESCARTADO: 1,
};
const SPREAD: Opportunity[] = Object.entries(SPREAD_COUNTS)
  .flatMap(([status, count]) => Array.from({ length: count }, () => status))
  .map((status, index) => opp(index + 1, `Organización Prueba ${index + 1}`, status));

/** Alto, ancho y fila de las cuatro tarjetas, y lo que se salga de ellas. */
async function cardBoxes(page: Page) {
  return cardsGroup(page).evaluate((group) =>
    Array.from(group.children).map((card) => {
      const box = card.getBoundingClientRect();
      const outside = Array.from(card.querySelectorAll('*')).filter((element) => {
        if (element.closest('.sr-only')) return false;
        const r = element.getBoundingClientRect();
        return (
          r.width > 0 &&
          (r.right > box.right + 0.5 || r.left < box.left - 0.5 || r.bottom > box.bottom + 0.5)
        );
      }).length;
      return {
        width: Math.round(box.width),
        height: Math.round(box.height),
        top: Math.round(box.top),
        outside,
      };
    }),
  );
}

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

    test('ajuste: tarjetas y etapas caben sin deslizar, con objetivo de 24 px o más y el conteo en el nombre; no hay pestañas', async ({
      page,
    }) => {
      await setupBoard(page);
      await openBoard(page, env.scheme);
      await expect(page.getByRole('tablist')).toHaveCount(0);
      await expect(page.getByRole('tab')).toHaveCount(0);
      await expect(page.getByRole('tabpanel')).toHaveCount(0);
      for (const width of env.mobile ? [env.width, 375, 320] : [env.width]) {
        await page.setViewportSize({ width, height: env.height });
        for (const { label, parts } of CARDS) {
          await cardButton(page, label).click();
          const chips = chipRow(page, label).getByRole('button');
          await expect(chips).toHaveCount(parts.length);
          for (const [index, [name, value]] of parts.entries()) {
            await expect(chips.nth(index)).toHaveAccessibleName(`${name}, ${plural(value)}`);
          }
          for (const control of [cardButton(page, label), ...(await chips.all())]) {
            const box = (await control.boundingBox())!;
            expect(box.x, `${width} px: dentro`).toBeGreaterThanOrEqual(0);
            expect(box.x + box.width, `${width} px: entero`).toBeLessThanOrEqual(width + 1);
            expect(box.height, `${width} px: objetivo`).toBeGreaterThanOrEqual(24);
          }
        }
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
        ).toBe(true);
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
      await cardButton(page, 'Total').click();
      await expect(listRegion(page, 'Total')).toBeVisible();
      await expectNoSeriousAxe(page, `contraste con total ${env.label}`, {
        only: ['color-contrast'],
      });
      await cardButton(page, 'Abiertas').click();
      await chip(page, 'Abiertas', 'Precalificado').click();
      await expect(listRegion(page, 'Abiertas, Precalificado')).toBeVisible();
      await expectNoSeriousAxe(page, `contraste con etapa ${env.label}`, {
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

    test('a11y (WCAG 2.2 AA): con «Total» elegida, tarjetas y grupos se alcanzan por teclado y pasan axe', async ({
      page,
    }) => {
      await setupBoard(page);
      await openBoard(page, env.scheme, '?view=all');
      await expect(listRegion(page, 'Total')).toBeVisible();
      const reachable = await page
        .locator('[aria-label="Cifras de oportunidades"], [aria-label="Reparto de Total"]')
        .locator('button')
        .evaluateAll((buttons) => buttons.filter((b) => (b as HTMLElement).tabIndex >= 0).length);
      expect(reachable, 'cuatro tarjetas y tres grupos').toBe(7);
      await expectNoSeriousAxe(page, `tablero con total ${env.label}`, {
        skip: ['color-contrast'],
      });
    });

    test('CA-3 y CA-4: cada tarjeta filtra con aria-pressed, sus etapas suman la cifra, la lista cuenta lo mismo y «Listo para instalación» cuenta en «En instalación»', async ({
      page,
    }) => {
      const mocks = await setupBoard(page);
      await openBoard(page, env.scheme);

      await expect(cardsGroup(page).getByRole('button')).toHaveCount(4);
      // Estado inicial: «Abiertas» elegida, por forma (icono) además de aria-pressed.
      await expect(cardButton(page, 'Abiertas')).toHaveAttribute('aria-pressed', 'true');
      await expect(cardButton(page, 'Abiertas').locator('svg[aria-hidden="true"]')).toHaveCount(1);
      for (const label of CARD_LABELS.slice(1)) {
        await expect(cardButton(page, label)).toHaveAttribute('aria-pressed', 'false');
        await expect(cardButton(page, label).locator('svg')).toHaveCount(0);
      }

      // Abiertas 4, En instalación 2 (Listo 1 + Agendada 1), Cerradas 2, Total 8.
      for (const { label, figure, parts } of [...CARDS.slice(1), CARDS[0]]) {
        await cardButton(page, label).click();
        for (const other of CARD_LABELS) {
          await expect(cardButton(page, other)).toHaveAttribute(
            'aria-pressed',
            String(other === label),
          );
        }
        await expect(cardButton(page, label)).toHaveAccessibleName(
          new RegExp(`^${label}\\s*${figure}\\s`),
        );
        await expect(chipRow(page, label).getByRole('button')).toHaveCount(parts.length);
        expect(
          parts.reduce((sum, [, value]) => sum + value, 0),
          `reparto ${label}`,
        ).toBe(figure);
        await expectList(page, label, figure, env.mobile);
      }

      // CA-4: «En instalación» muestra «Listo para instalación» e «Instalación agendada».
      await cardButton(page, 'En instalación').click();
      await expect(page).toHaveURL(/view=converted/);
      const region = listRegion(page, 'En instalación');
      await expect(stageBadgeIn(region, 'Listo para instalación')).toBeVisible();
      await expect(stageBadgeIn(region, 'Instalación agendada')).toBeVisible();
      expect(mocks.listQueries.at(-1)?.get('view')).toBe('converted');

      await cardButton(page, 'Cerradas').click();
      await expect(page).toHaveURL(/view=archive/);
      await expect(stageBadgeIn(listRegion(page, 'Cerradas'), 'Activo')).toBeVisible();
      await cardButton(page, 'Total').click();
      await expect.poll(() => mocks.listQueries.at(-1)?.get('view')).toBe('all');
    });

    test('§3.33: el nombre de cada tarjeta dice rótulo, cifra, línea y reparto, sin aria-label ni leyenda dentro; la unidad la da el grupo', async ({
      page,
    }) => {
      await setupBoard(page);
      await openBoard(page, env.scheme);
      for (const { label, figure, description, chart, parts } of CARDS) {
        const button = cardButton(page, label);
        const split = `${chart}: ${parts.map(([name, value]) => `${name} ${value}`).join(', ')}`;
        // Nombre completo y anclado: nada se lee dos veces.
        await expect(button).toHaveAccessibleName(
          new RegExp(`^${label}\\s*${figure}\\s*${description}\\s*${split}$`),
        );
        expect(await button.getAttribute('aria-label'), `${label} sin aria-label`).toBeNull();
        await expect(button.getByRole('img')).toHaveAccessibleName(split);
        // La cifra y la línea se ven; los nombres de las partes, fuera de la tarjeta.
        await expect(button.getByText(String(figure), { exact: true })).toBeVisible();
        await expect(button.getByText(description, { exact: true })).toBeVisible();
        for (const [name] of parts) {
          await expect(button.getByText(name, { exact: true })).toHaveCount(0);
        }
      }
    });

    test('CA-4: con el total, la fila «Listo para instalación» dice que está en «En instalación»', async ({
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
    });

    test('CA-3: sin crm.expedientes.read no hay cifras ni lectura del resumen; una fila de grupos sin conteos sigue filtrando', async ({
      page,
    }) => {
      const permissions = ALL_READ_PERMISSIONS.filter((key) => key !== 'crm.expedientes.read');
      const mocks = await setupBoard(page, { permissions });
      await openBoard(page, env.scheme);
      const groups = page.getByRole('group', { name: 'Grupos de oportunidades' });
      // Nombre exacto: sin cifra.
      await expect(groups.getByRole('button')).toHaveText([...CARD_LABELS]);
      await expect(groups.getByRole('button', { name: 'Abiertas', exact: true })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      await expect(cardsGroup(page)).toHaveCount(0);
      await expect(page.getByRole('group', { name: /^Reparto de/ })).toHaveCount(0);
      expect(mocks.summaryCalls()).toBe(0);

      await groups.getByRole('button', { name: 'En instalación', exact: true }).click();
      await expect(page).toHaveURL(/view=converted/);
      await expect(
        groups.getByRole('button', { name: 'En instalación', exact: true }),
      ).toHaveAttribute('aria-pressed', 'true');
      await expect(groups.locator('[aria-pressed="true"]')).toHaveCount(1);
      await expect(
        page.getByText('Colegio San Martin').locator('visible=true').first(),
      ).toBeVisible();
      await expectList(page, 'En instalación', 2, env.mobile);
      expect(mocks.listQueries.at(-1)?.get('view')).toBe('converted');
      // Con el listado ya pintado siguen sin aparecer.
      await expect(cardsGroup(page)).toHaveCount(0);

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
      await openBoard(page, env.scheme, '?view=archive&status=DESCARTADO');
      await expect(chip(page, 'Cerradas', 'Descartado')).toHaveAttribute('aria-pressed', 'true');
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
        page.getByText('«Empresa Demo SAS» quedó en «Nuevo», en Abiertas.'),
      ).toBeVisible();
      // Vuelve a «Abiertas», sin etapa, y la cifra ya cuenta la nueva.
      await expect(cardButton(page, 'Abiertas')).toHaveAttribute('aria-pressed', 'true');
      await expect(cardButton(page, 'Abiertas')).toHaveAccessibleName(/^Abiertas\s*5\s/);
      await expect(
        page.locator('[aria-label="Reparto de Abiertas"] [aria-pressed="true"]'),
      ).toHaveCount(0);
      await expect.poll(() => queryOf(page)).toEqual({ view: null, status: null });
      await expectList(page, 'Abiertas', 5, env.mobile);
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

    test('CA-7: estados vacíos de primera vez por tarjeta y por etapa, con su acción', async ({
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
      const card = (name: string) => listRegion(page, name);
      await expect(
        card('Abiertas').getByRole('button', { name: 'Nueva oportunidad' }),
      ).toBeVisible();

      // Vacío con etapa: dice cuál y cómo volver; sin acción de alta.
      await chip(page, 'Abiertas', 'Nuevo').click();
      await empty(
        'No hay oportunidades en «Nuevo»',
        'Pulsa «Abiertas» para ver todas sus oportunidades.',
      );
      await expect(card('Abiertas, Nuevo').getByRole('button')).toHaveCount(0);

      await cardButton(page, 'En instalación').click();
      await empty(
        'No hay oportunidades en instalación',
        'Aquí aparecen las que están listas para instalar o con la instalación agendada.',
      );
      await expect(card('En instalación').getByRole('button')).toHaveCount(0);

      await cardButton(page, 'Cerradas').click();
      await empty(
        'Aún no hay oportunidades cerradas',
        'Aquí aparecen las que ya son clientes activos y las descartadas.',
      );

      await cardButton(page, 'Total').click();
      await empty(
        'Aún no hay oportunidades',
        'Registra la primera para iniciar el seguimiento comercial.',
      );
      await expect(card('Total').getByRole('button', { name: 'Nueva oportunidad' })).toBeVisible();
    });

    test('CA-7: la carga anuncia «Cargando oportunidades…» y no hay cifras ni etapas hasta tener datos', async ({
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
      await expect(cardsGroup(page).locator('article[aria-busy="true"]')).toHaveCount(4);
      await expect(cardsGroup(page).getByRole('button')).toHaveCount(0);
      await expect(page.getByRole('group', { name: /^Reparto de/ })).toHaveCount(0);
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

    test('CA-7: si falla el resumen, las cuatro dicen «Sin dato» y siguen filtrando, con un solo «Volver a cargar» bajo ellas', async ({
      page,
    }) => {
      await setupBoard(page, { summaryFails: true });
      await openBoard(page, env.scheme);
      await expect(
        page.getByRole('link', { name: 'Comercial Aurora SAS', exact: true }),
      ).toBeVisible();
      const group = cardsGroup(page);
      await expect(group.getByText('Sin dato', { exact: true })).toHaveCount(4);
      await expect(group.getByText('No se pudo cargar', { exact: true })).toHaveCount(4);
      await expect(group.getByRole('img')).toHaveCount(0);
      await expect(group.getByRole('button')).toHaveCount(4);
      await expect(group.getByRole('button', { name: /Volver a cargar/ })).toHaveCount(0);
      await expect(page.getByText(SUMMARY_MISSING, { exact: true })).toBeVisible();
      await expect(page.getByRole('group', { name: /^Reparto de/ })).toHaveCount(0);
      await expect(page.getByRole('button', { name: /Reintentar|Volver a cargar/ })).toHaveCount(1);

      await cardButton(page, 'En instalación').click();
      await expect(page).toHaveURL(/view=converted/);
      await expect(cardButton(page, 'En instalación')).toHaveAttribute('aria-pressed', 'true');
      await expectList(page, 'En instalación', 2, env.mobile, SUMMARY_MISSING);
      await expectNoSeriousAxe(page, `resumen caído ${env.label}`);
    });

    for (const state of ['con datos', 'cargando', 'con error', 'en cero'] as const) {
      test(`§3.33: tarjetas de 122 px, del mismo ancho y sin desborde ${state}`, async ({
        page,
      }) => {
        await setupBoard(page, {
          ...(state === 'cargando' ? { listDelayMs: 4000 } : {}),
          ...(state === 'con error' ? { summaryFails: true } : {}),
          ...(state === 'en cero' ? { data: [] } : {}),
        });
        await openBoard(page, env.scheme);
        const group = cardsGroup(page);
        if (state === 'cargando') {
          await expect(group.locator('article[aria-busy="true"]')).toHaveCount(4);
          await expect(group.getByRole('button')).toHaveCount(0);
        } else if (state === 'con error') {
          await expect(group.getByText('No se pudo cargar')).toHaveCount(4);
        } else {
          await expect(group.getByRole('img')).toHaveCount(4);
        }

        // 122 px en todos los estados; en fila de cuatro desde 640 px de contenedor.
        const boxes = await cardBoxes(page);
        expect(boxes.map((box) => box.height)).toEqual([122, 122, 122, 122]);
        expect(new Set(boxes.map((box) => box.width)).size, 'mismo ancho').toBe(1);
        expect(new Set(boxes.map((box) => box.top)).size, 'filas').toBe(env.mobile ? 2 : 1);
        expect(boxes.map((box) => box.outside)).toEqual([0, 0, 0, 0]);
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
        ).toBe(true);

        if (state === 'en cero') {
          for (const { label, parts } of CARDS) {
            const button = cardButton(page, label);
            await expect(button).toHaveAccessibleName(
              new RegExp(`^${label}\\s*0\\s.*${parts.map(([name]) => `${name} 0`).join(', ')}$`),
            );
            await expect(button.locator('[data-series]')).toHaveCount(0);
          }
          await cardButton(page, 'Cerradas').click();
          await expect(page).toHaveURL(/view=archive/);
          await expect(cardButton(page, 'Cerradas')).toHaveAttribute('aria-pressed', 'true');
          await expectNoSeriousAxe(page, `tablero en cero ${env.label}`);
        }
      });
    }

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

test.describe('Tablero de oportunidades · tarjetas y etapas que filtran (§3.24 y §3.33)', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  /** Etapas de cada tarjeta, escritas a mano: chip, `status` y conteo con `SPREAD`. */
  const STAGES = [
    {
      card: 'Abiertas',
      view: null,
      total: 10,
      parts: [
        ['Nuevo', 'NUEVO_POTENCIAL', 4],
        ['Precalificado', 'PRECALIFICADO', 3],
        ['Validando cobertura', 'VALIDANDO_COBERTURA', 2],
        ['En cotización', 'EN_COTIZACION', 1],
      ],
    },
    {
      card: 'En instalación',
      view: 'converted',
      total: 3,
      parts: [
        ['Listas', 'LISTO_PARA_INSTALACION', 1],
        ['Agendadas', 'INSTALACION_AGENDADA', 2],
      ],
    },
    {
      card: 'Cerradas',
      view: 'archive',
      total: 4,
      parts: [
        ['Activo', 'CLIENTE_ACTIVO', 3],
        ['Descartado', 'DESCARTADO', 1],
      ],
    },
  ] as const;
  const pressedChips = (page: Page) =>
    page.locator('[aria-label^="Reparto de"] [aria-pressed="true"]');

  test('cada tarjeta y cada etapa filtran; la lista cuenta lo mismo que la cifra y que el chip', async ({
    page,
  }) => {
    const mocks = await setupBoard(page, { data: SPREAD });
    await openBoard(page, 'light');
    await expect(cardsGroup(page).getByRole('img')).toHaveCount(4);

    for (const { card, view, total, parts } of [...STAGES.slice(1), STAGES[0]]) {
      await cardButton(page, card).click();
      await expect.poll(() => queryOf(page)).toEqual({ view, status: null });
      await expect(cardButton(page, card)).toHaveAccessibleName(
        new RegExp(`^${card}\\s*${total}\\s`),
      );
      await expectList(page, card, total);

      for (const [label, status, count] of parts) {
        await chip(page, card, label).click();
        await expect.poll(() => queryOf(page)).toEqual({ view, status });
        await expect(chip(page, card, label)).toHaveAccessibleName(`${label}, ${plural(count)}`);
        await expect(chip(page, card, label)).toHaveAttribute('aria-pressed', 'true');
        await expect(chip(page, card, label)).toBeFocused();
        await expect(pressedChips(page)).toHaveCount(1);
        await expectList(page, `${card}, ${label}`, count);
        expect(mocks.listQueries.at(-1)?.get('view')).toBe(view ?? 'open');
        expect(mocks.listQueries.at(-1)?.get('status')).toBe(status);
        // La etapa no cambia la tarjeta elegida ni su cifra.
        await expect(cardButton(page, card)).toHaveAttribute('aria-pressed', 'true');
        await expect(cardButton(page, card)).toHaveAccessibleName(
          new RegExp(`^${card}\\s*${total}\\s`),
        );
      }
    }
  });

  test('la etapa se quita al volver a pulsarla, al pulsar su tarjeta o al cambiar de tarjeta', async ({
    page,
  }) => {
    const mocks = await setupBoard(page, { data: SPREAD });
    await openBoard(page, 'light');
    const stage = chip(page, 'Abiertas', 'Precalificado');
    const applied = async () => {
      await stage.click();
      await expectList(page, 'Abiertas, Precalificado', 3);
    };
    const removed = async () => {
      await expect.poll(() => queryOf(page)).toEqual({ view: null, status: null });
      await expectList(page, 'Abiertas', 10);
      await expect(pressedChips(page)).toHaveCount(0);
      expect(mocks.listQueries.at(-1)?.get('status')).toBeNull();
    };

    await applied();
    await stage.click();
    await removed();
    await expect(stage).toBeFocused();

    await applied();
    await cardButton(page, 'Abiertas').click();
    await removed();
    // La tarjeta elegida no se desmarca.
    await expect(cardButton(page, 'Abiertas')).toHaveAttribute('aria-pressed', 'true');

    await applied();
    await cardButton(page, 'Cerradas').click();
    await expect.poll(() => queryOf(page)).toEqual({ view: 'archive', status: null });
    await expectList(page, 'Cerradas', 4);
    await expect(pressedChips(page)).toHaveCount(0);
  });

  test('en «Total» cada chip elige la tarjeta de su grupo y el foco pasa a ella', async ({
    page,
  }) => {
    await setupBoard(page, { data: SPREAD });
    await openBoard(page, 'light');
    for (const { card, view, total } of STAGES) {
      await cardButton(page, 'Total').click();
      await expectList(page, 'Total', 17);
      await expect(chip(page, 'Total', card)).toHaveAccessibleName(`${card}, ${plural(total)}`);
      await chip(page, 'Total', card).click();
      await expect.poll(() => queryOf(page)).toEqual({ view, status: null });
      await expect(cardButton(page, card)).toHaveAttribute('aria-pressed', 'true');
      await expect(cardButton(page, card)).toBeFocused();
      await expectList(page, card, total);
    }
  });

  for (const [search, card, stage, count] of [
    ['?view=converted&status=INSTALACION_AGENDADA', 'En instalación', 'Agendadas', 2],
    ['?view=archive&status=CLIENTE_ACTIVO', 'Cerradas', 'Activo', 3],
    ['?status=EN_COTIZACION', 'Abiertas', 'En cotización', 1],
  ] as const) {
    test(`enlace directo ${search}: tarjeta, etapa y lista`, async ({ page }) => {
      const mocks = await setupBoard(page, { data: SPREAD });
      await openBoard(page, 'light', search);
      await expect(cardButton(page, card)).toHaveAttribute('aria-pressed', 'true');
      await expect(chip(page, card, stage)).toHaveAttribute('aria-pressed', 'true');
      await expectList(page, `${card}, ${stage}`, count);
      const expected = new URLSearchParams(search);
      for (const query of mocks.listQueries) {
        expect(query.get('status')).toBe(expected.get('status'));
        expect(query.get('view')).toBe(expected.get('view') ?? 'open');
      }
    });
  }

  for (const [search, card, total] of [
    ['?view=converted&status=NUEVO_POTENCIAL', 'En instalación', 3],
    ['?view=archive&status=PRECALIFICADO', 'Cerradas', 4],
    ['?view=all&status=DESCARTADO', 'Total', 17],
    ['?status=CLIENTE_ACTIVO', 'Abiertas', 10],
    ['?view=open&status=NO_EXISTE', 'Abiertas', 10],
    ['?view=inventada', 'Abiertas', 10],
  ] as const) {
    test(`enlace directo ${search}: el valor ajeno se ignora y se ve «${card}» entera`, async ({
      page,
    }) => {
      const mocks = await setupBoard(page, { data: SPREAD });
      await openBoard(page, 'light', search);
      await expect(cardButton(page, card)).toHaveAttribute('aria-pressed', 'true');
      await expectList(page, card, total);
      await expect(pressedChips(page)).toHaveCount(0);
      for (const query of mocks.listQueries) expect(query.get('status')).toBeNull();
    });
  }

  test('atrás y adelante del navegador recuperan tarjeta, etapa y página', async ({ page }) => {
    const many = Array.from({ length: 25 }, (_, index) =>
      opp(index + 1, `Organización Prueba ${index + 1}`, 'NUEVO_POTENCIAL'),
    );
    await setupBoard(page, { data: many });
    await openBoard(page, 'light');
    await chip(page, 'Abiertas', 'Nuevo').click();
    await expect(page).toHaveURL(/status=NUEVO_POTENCIAL/);
    const rows = listRegion(page, 'Abiertas, Nuevo').getByRole('row');
    await expect(rows).toHaveCount(21);

    const pageParam = () => new URL(page.url()).searchParams.get('page');
    const expectPage = async (number: number, count: number) => {
      await expect.poll(pageParam).toBe(number === 1 ? null : String(number));
      await expect(chip(page, 'Abiertas', 'Nuevo')).toHaveAttribute('aria-pressed', 'true');
      await expect(cardButton(page, 'Abiertas')).toHaveAttribute('aria-pressed', 'true');
      await expect(rows).toHaveCount(count + 1);
    };
    await page.getByRole('button', { name: 'Página siguiente' }).click();
    await expectPage(2, 5);
    await rows.nth(1).getByRole('link').click();
    await expect(page).toHaveURL(/\/dashboard\/crm\/expedientes\/00000000-/);

    await page.goBack();
    await expectPage(2, 5);
    await page.goBack();
    await expectPage(1, 20);
    await page.goForward();
    await expectPage(2, 5);
    await page.goForward();
    await expect(page).toHaveURL(/\/dashboard\/crm\/expedientes\/00000000-/);
  });

  for (const scheme of ['light', 'dark'] as const) {
    test(`teclado (${scheme}): tarjetas y etapas se recorren en orden, activan con Enter y Espacio y el foco se ve`, async ({
      page,
    }) => {
      await setupBoard(page);
      await openBoard(page, scheme);
      await expect(cardsGroup(page).getByRole('img')).toHaveCount(4);
      const ring = (control: Locator) =>
        control.evaluate((element) => {
          const style = getComputedStyle(element);
          return `${style.outlineStyle} ${style.outlineWidth} | ${style.boxShadow}`;
        });
      const controls = [
        ...CARD_LABELS.map((label) => cardButton(page, label)),
        ...CARDS[0].parts.map(([name]) => chip(page, 'Abiertas', name)),
      ];
      const resting: string[] = [];
      for (const control of controls) resting.push(await ring(control));

      await page.getByRole('button', { name: 'Nueva oportunidad' }).focus();
      for (const [index, control] of controls.entries()) {
        await page.keyboard.press('Tab');
        await expect(control).toBeFocused();
        await expect.poll(() => ring(control), `foco visible en ${index}`).not.toBe(resting[index]);
        expect(await control.evaluate((element) => element.matches(':focus-visible'))).toBe(true);
      }

      await page.keyboard.press(' ');
      await expect(page).toHaveURL(/status=EN_COTIZACION/);
      await expect(chip(page, 'Abiertas', 'En cotización')).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(page).not.toHaveURL(/status=/);
      await expect(chip(page, 'Abiertas', 'En cotización')).toBeFocused();

      await cardButton(page, 'Total').focus();
      await page.keyboard.press('Enter');
      await expect(page).toHaveURL(/view=all/);
      await expect(cardButton(page, 'Total')).toBeFocused();
      // Del total, el chip de grupo lleva a su tarjeta.
      await chip(page, 'Total', 'Cerradas').focus();
      await page.keyboard.press(' ');
      await expect(page).toHaveURL(/view=archive/);
      await expect(cardButton(page, 'Cerradas')).toBeFocused();
    });
  }

  test('«Volver a cargar» por teclado recupera las cifras y lleva el foco a la tarjeta elegida', async ({
    page,
  }) => {
    const mocks = await setupBoard(page, { summaryFailures: 1, listDelayMs: 400 });
    await openBoard(page, 'light', '?view=archive');
    const retry = page.getByRole('button', { name: 'Volver a cargar', exact: true });
    await expect(retry).toBeVisible();
    // Va justo después de las cuatro tarjetas.
    await cardButton(page, 'Total').focus();
    await page.keyboard.press('Tab');
    await expect(retry).toBeFocused();
    await page.keyboard.press('Enter');

    await expect(cardsGroup(page).getByRole('img')).toHaveCount(4);
    await expect(cardButton(page, 'Cerradas')).toBeFocused();
    await expect(cardButton(page, 'Cerradas')).toHaveAccessibleName(/^Cerradas\s*2\s/);
    await expect(chipRow(page, 'Cerradas').getByRole('button')).toHaveCount(2);
    await expect(page.getByText(SUMMARY_MISSING, { exact: true })).toHaveCount(0);
    expect(mocks.summaryCalls()).toBe(2);
  });

  test('si el reintento vuelve a fallar, el foco se queda en «Volver a cargar»', async ({
    page,
  }) => {
    const mocks = await setupBoard(page, { summaryFails: true, listDelayMs: 400 });
    await openBoard(page, 'light');
    const retry = page.getByRole('button', { name: 'Volver a cargar', exact: true });
    await retry.focus();
    await page.keyboard.press('Enter');
    await expect.poll(() => mocks.summaryCalls()).toBe(2);
    await expect(retry).not.toHaveAttribute('aria-busy', 'true');
    await expect(retry).toBeFocused();
  });

  test('si fallan el resumen y el listado, solo reintenta el aviso del listado y recupera los dos', async ({
    page,
  }) => {
    await setupBoard(page, { summaryFailures: 1, listFailures: 1 });
    await openBoard(page, 'light');
    await expect(cardsGroup(page).getByText('No se pudo cargar')).toHaveCount(4);
    await expect(page.getByText(SUMMARY_MISSING, { exact: true })).toBeVisible();
    const retries = page.getByRole('button', { name: /Reintentar|Volver a cargar/ });
    await expect(retries).toHaveCount(1);
    await expect(retries).toHaveText('Reintentar');
    await retries.click();
    await expect(cardsGroup(page).getByRole('img')).toHaveCount(4);
    await expectList(page, 'Abiertas', 4);
    await expect(page.getByText('No pudimos cargar las oportunidades')).toHaveCount(0);
  });

  test('si una relectura del resumen falla, las cifras y las etapas ya cargadas se conservan', async ({
    page,
  }) => {
    const mocks = await setupBoard(page, { summaryFailsAfter: 1 });
    await openBoard(page, 'light');
    await expect(cardsGroup(page).getByRole('img')).toHaveCount(4);
    await cardButton(page, 'Cerradas').click();
    await expect.poll(() => mocks.summaryCalls()).toBe(2);
    await expectList(page, 'Cerradas', 2, false, SUMMARY_STALE);
    await expect(cardButton(page, 'Total')).toHaveAccessibleName(/^Total\s*8\s/);
    await expect(chipRow(page, 'Cerradas').getByRole('button')).toHaveCount(2);
    await expect(page.getByText(SUMMARY_MISSING, { exact: true })).toHaveCount(0);
    await expect(page.getByText(SUMMARY_STALE, { exact: true })).toBeVisible();
    await expect(cardsGroup(page).getByText('Sin dato')).toHaveCount(0);
  });

  test('con 1.000 o más, tarjetas, chips, nombres, anuncio y pie de la lista llevan separador de miles', async ({
    page,
  }) => {
    const many = Array.from({ length: 10_348 }, (_, index) =>
      opp(index + 1, `Organización Prueba ${index + 1}`, 'NUEVO_POTENCIAL'),
    );
    await setupBoard(page, { data: many });
    await openBoard(page, 'light');
    for (const label of ['Abiertas', 'Total']) {
      const card = cardButton(page, label);
      await expect(card.getByText('10.348', { exact: true })).toBeVisible();
      await expect(card).toHaveAccessibleName(new RegExp(`^${label}\\s*10\\.348\\s`));
    }
    await expect(cardButton(page, 'Abiertas').getByRole('img')).toHaveAccessibleName(
      'Reparto por etapa: Nuevo 10.348, Precalificado 0, Validando cobertura 0, En cotización 0',
    );
    const stage = chip(page, 'Abiertas', 'Nuevo');
    await expect(stage).toHaveText('Nuevo10.348');
    await expect(stage).toHaveAccessibleName('Nuevo, 10.348 oportunidades');
    await expect(
      page.getByText('10.348 oportunidades en Abiertas', { exact: true }),
    ).toBeAttached();
    await expect(
      page.getByText('Mostrando 1–20 de 10.348 oportunidades', { exact: true }),
    ).toBeVisible();
    // Ningún conteo de cuatro cifras o más sin separar, ni visible ni en un nombre.
    const raw = await page.locator('main').evaluate((main) =>
      [
        (main as HTMLElement).innerText,
        ...[...main.querySelectorAll('[aria-label], [title]')].map(
          (element) =>
            `${element.getAttribute('aria-label') ?? ''} ${element.getAttribute('title') ?? ''}`,
        ),
      ]
        .join('\n')
        .split('\n')
        .filter((line) => /(^|[^\d.])(10348|\d{5,})([^\d]|$)/.test(line)),
    );
    expect(raw).toEqual([]);
  });

  for (const [title, slow, fails] of [
    ['una respuesta atrasada no pisa la tarjeta elegida después', 'converted', false],
    ['un fallo atrasado no muestra error sobre la tarjeta elegida después', 'converted', true],
  ] as const) {
    test(`cambio rápido: ${title}`, async ({ page }) => {
      const isSlow = (params: URLSearchParams) => params.get('view') === slow;
      await setupBoard(page, {
        data: SPREAD,
        listDelayFor: (params) => (isSlow(params) ? 1200 : 0),
        listFailsFor: fails ? isSlow : undefined,
      });
      await openBoard(page, 'light');
      await expectList(page, 'Abiertas', 10);
      const late = page.waitForResponse((response) => response.url().includes(`view=${slow}`));
      await cardButton(page, 'En instalación').click();
      await expect(page).toHaveURL(/view=converted/);
      await cardButton(page, 'Cerradas').click();
      await expectList(page, 'Cerradas', 4);
      await late;
      // Margen para que la respuesta atrasada llegue a la pantalla si no se descartara.
      await page.waitForTimeout(300);
      await expectList(page, 'Cerradas', 4);
      await expect(cardButton(page, 'Cerradas')).toHaveAttribute('aria-pressed', 'true');
      await expect(page.getByText('No pudimos cargar las oportunidades')).toHaveCount(0);
      await expect(page.getByText('Actualizando…', { exact: true })).toHaveCount(0);
    });
  }

  test('cambio rápido de etapa: queda la última pulsada', async ({ page }) => {
    await setupBoard(page, {
      data: SPREAD,
      listDelayFor: (params) => (params.get('status') === 'PRECALIFICADO' ? 1200 : 0),
    });
    await openBoard(page, 'light');
    await expectList(page, 'Abiertas', 10);
    const late = page.waitForResponse((response) => response.url().includes('PRECALIFICADO'));
    await chip(page, 'Abiertas', 'Precalificado').click();
    await expect(page).toHaveURL(/status=PRECALIFICADO/);
    await chip(page, 'Abiertas', 'Nuevo').click();
    await expectList(page, 'Abiertas, Nuevo', 4);
    await late;
    await page.waitForTimeout(300);
    await expectList(page, 'Abiertas, Nuevo', 4);
    await expect(chip(page, 'Abiertas', 'Nuevo')).toHaveAttribute('aria-pressed', 'true');
  });

  test('crear desde una etapa vuelve a «Abiertas» sin etapa y suma la nueva en cifra, chip y lista', async ({
    page,
  }) => {
    const mocks = await setupBoard(page, { data: SPREAD });
    await openBoard(page, 'light', '?view=converted&status=INSTALACION_AGENDADA');
    await expectList(page, 'En instalación, Agendadas', 2);
    await page.getByRole('button', { name: 'Nueva oportunidad' }).click();
    const dialog = page.getByRole('dialog', { name: 'Nueva oportunidad' });
    await dialog.getByLabel('Nombre completo (obligatorio)').fill('Empresa Demo SAS');
    await chooseSelectOption(page, dialog, 'Tipo de cliente (obligatorio)', 'PyME');
    await chooseSelectOption(page, dialog, 'Origen (obligatorio)', 'WhatsApp');
    await dialog.getByRole('button', { name: 'Crear oportunidad' }).click();

    await expect(page.getByText('«Empresa Demo SAS» quedó en «Nuevo», en Abiertas.')).toBeVisible();
    expect(mocks.created).toHaveLength(1);
    await expect.poll(() => queryOf(page)).toEqual({ view: null, status: null });
    await expect(cardButton(page, 'Abiertas')).toHaveAttribute('aria-pressed', 'true');
    await expect(cardButton(page, 'Abiertas')).toHaveAccessibleName(/^Abiertas\s*11\s/);
    await expect(cardButton(page, 'Total')).toHaveAccessibleName(/^Total\s*18\s/);
    await expect(chip(page, 'Abiertas', 'Nuevo')).toHaveAccessibleName('Nuevo, 5 oportunidades');
    await expect(pressedChips(page)).toHaveCount(0);
    await expectList(page, 'Abiertas', 11);
    await expect(page.getByRole('link', { name: 'Empresa Demo SAS', exact: true })).toBeVisible();
  });

  test('cuatro en fila desde 640 px de contenedor y dos por debajo, con 122 px en cada ancho', async ({
    page,
  }) => {
    await setupBoard(page);
    await openBoard(page, 'light');
    await expect(cardsGroup(page).getByRole('img')).toHaveCount(4);
    for (const [width, rowsOfCards] of [
      [1440, 1],
      [1280, 1],
      [1090, 1],
      [1024, 1],
      [768, 1],
      [375, 2],
      [320, 2],
    ] as const) {
      await page.setViewportSize({ width, height: 900 });
      await expect
        .poll(async () => (await cardBoxes(page)).map((box) => box.height), `alto a ${width} px`)
        .toEqual([122, 122, 122, 122]);
      const boxes = await cardBoxes(page);
      expect(new Set(boxes.map((box) => box.width)).size, `ancho a ${width} px`).toBe(1);
      expect(new Set(boxes.map((box) => box.top)).size, `filas a ${width} px`).toBe(rowsOfCards);
      expect(
        boxes.map((box) => box.outside),
        `desborde a ${width} px`,
      ).toEqual([0, 0, 0, 0]);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      ).toBe(true);
    }
  });
});

/** Contrato §3.33 (v2.61): etapa activa sin fila de reparto y relectura fallida. */
const STATE_ENVIRONMENTS = [
  { width: 1090, height: 978, scheme: 'light' },
  { width: 1090, height: 978, scheme: 'dark' },
  { width: 375, height: 812, scheme: 'light' },
  { width: 375, height: 812, scheme: 'dark' },
] as const;

/** Sin desplazamiento lateral, tarjetas (si las hay) de 122 px y axe en toda la página. */
async function expectStateLayout(page: Page, context: string, withCards: boolean) {
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    `${context}: sin desplazamiento lateral`,
  ).toBe(true);
  if (withCards) {
    expect(
      (await cardBoxes(page)).map((box) => [box.height, box.outside]),
      `${context}: alto y desborde`,
    ).toEqual(Array.from({ length: 4 }, () => [122, 0]));
  }
  await expectNoSeriousAxe(page, context);
}

for (const env of STATE_ENVIRONMENTS) {
  const label = `${env.width} px ${env.scheme === 'light' ? 'claro' : 'oscuro'}`;
  const mobile = env.width < 768;

  test.describe(`Tablero de oportunidades · estados del filtro · ${label}`, () => {
    test.use({ viewport: { width: env.width, height: env.height }, colorScheme: env.scheme });

    const removeStage = (page: Page, stage: string) =>
      page.getByRole('button', { name: `Quitar filtro: ${stage}`, exact: true });

    test('sin permiso para el resumen, la etapa del enlace se ve en un chip que la quita y el foco va al chip del grupo', async ({
      page,
    }) => {
      const permissions = ALL_READ_PERMISSIONS.filter((key) => key !== 'crm.expedientes.read');
      const mocks = await setupBoard(page, { permissions, data: SPREAD });
      await openBoard(page, env.scheme, '?view=converted&status=INSTALACION_AGENDADA');
      const groups = page.getByRole('group', { name: 'Grupos de oportunidades' });
      const card = groups.getByRole('button', { name: 'En instalación', exact: true });

      await expect(card).toHaveAttribute('aria-pressed', 'true');
      await expect(removeStage(page, 'Agendadas')).toBeVisible();
      // La etapa no es un grupo más.
      await expect(groups.getByRole('button')).toHaveText([...CARD_LABELS]);
      await expect(cardsGroup(page)).toHaveCount(0);
      await expectList(page, 'En instalación, Agendadas', 2, mobile);
      await expectStateLayout(page, `sin permiso ${label}`, false);
      await capture(
        page,
        `final-sin-permiso-${env.width}-${env.scheme === 'light' ? 'claro' : 'oscuro'}.png`,
      );

      await removeStage(page, 'Agendadas').focus();
      await page.keyboard.press('Enter');
      await expect.poll(() => queryOf(page)).toEqual({ view: 'converted', status: null });
      await expect(removeStage(page, 'Agendadas')).toHaveCount(0);
      await expect(card).toBeFocused();
      await expectList(page, 'En instalación', 3, mobile);
      expect(mocks.listQueries.at(-1)?.get('status')).toBeNull();
      expect(mocks.summaryCalls()).toBe(0);
    });

    test('con el resumen fallido, la etapa del enlace se quita desde su chip y el foco va a la tarjeta del grupo', async ({
      page,
    }) => {
      const mocks = await setupBoard(page, { summaryFails: true, data: SPREAD });
      await openBoard(page, env.scheme, '?view=converted&status=INSTALACION_AGENDADA');

      await expect(page.getByText(SUMMARY_MISSING, { exact: true })).toBeVisible();
      await expect(removeStage(page, 'Agendadas')).toBeVisible();
      await expect(
        page.getByRole('button', { name: 'Volver a cargar', exact: true }),
      ).toBeVisible();
      await expect(page.getByRole('group', { name: /^Reparto de/ })).toHaveCount(0);
      await expectList(page, 'En instalación, Agendadas', 2, mobile, SUMMARY_MISSING);
      await expectStateLayout(page, `resumen fallido ${label}`, true);
      await capture(
        page,
        `final-resumen-fallido-${env.width}-${env.scheme === 'light' ? 'claro' : 'oscuro'}.png`,
      );

      await removeStage(page, 'Agendadas').focus();
      await page.keyboard.press('Enter');
      await expect.poll(() => queryOf(page)).toEqual({ view: 'converted', status: null });
      await expect(removeStage(page, 'Agendadas')).toHaveCount(0);
      await expect(cardButton(page, 'En instalación')).toBeFocused();
      await expect(cardButton(page, 'En instalación')).toHaveAttribute('aria-pressed', 'true');
      await expectList(page, 'En instalación', 3, mobile, SUMMARY_MISSING);
      expect(mocks.listQueries.at(-1)?.get('status')).toBeNull();
      // El aviso y su único reintento siguen: las cifras no han llegado.
      await expect(page.getByText(SUMMARY_MISSING, { exact: true })).toBeVisible();
      await expect(page.getByRole('button', { name: /Reintentar|Volver a cargar/ })).toHaveCount(1);
    });

    test('relectura fallida: conserva cifras y chips, avisa bajo ellos con un solo reintento y se recupera', async ({
      page,
    }) => {
      // Lecturas 2 y 3 caídas: el cambio de tarjeta y el primer reintento.
      const mocks = await setupBoard(page, {
        summaryFailsWhen: (call) => call === 2 || call === 3,
        data: SPREAD,
        listDelayMs: 200,
      });
      await openBoard(page, env.scheme);
      await expect(cardsGroup(page).getByRole('img')).toHaveCount(4);
      await cardButton(page, 'Cerradas').click();

      const notice = page.getByText(SUMMARY_STALE, { exact: true });
      const retry = page.getByRole('button', { name: 'Volver a cargar', exact: true });
      await expect(notice).toBeVisible();
      await expect(page.getByRole('button', { name: /Reintentar|Volver a cargar/ })).toHaveCount(1);
      await expect(cardsGroup(page).getByText('Sin dato')).toHaveCount(0);
      await expect(cardButton(page, 'Cerradas')).toHaveAccessibleName(/^Cerradas\s*4\s/);
      await expect(cardButton(page, 'Total')).toHaveAccessibleName(/^Total\s*17\s/);
      await expect(chip(page, 'Cerradas', 'Activo')).toHaveAccessibleName(
        'Activo, 3 oportunidades',
      );
      await expectList(page, 'Cerradas', 4, mobile, SUMMARY_STALE);
      const chipsBox = (await chipRow(page, 'Cerradas').boundingBox())!;
      expect((await notice.boundingBox())!.y, 'aviso bajo los chips').toBeGreaterThanOrEqual(
        chipsBox.y + chipsBox.height,
      );
      await expectStateLayout(page, `relectura fallida ${label}`, true);
      await capture(
        page,
        `final-relectura-fallida-${env.width}-${env.scheme === 'light' ? 'claro' : 'oscuro'}.png`,
      );

      await retry.focus();
      await page.keyboard.press('Enter');
      await expect.poll(() => mocks.summaryCalls()).toBe(3);
      await expect(retry).not.toHaveAttribute('aria-busy', 'true');
      await expect(retry).toBeFocused();
      await expect(notice).toBeVisible();

      await page.keyboard.press('Enter');
      await expect(notice).toHaveCount(0);
      await expect(retry).toHaveCount(0);
      await expect(cardButton(page, 'Cerradas')).toBeFocused();
      expect(mocks.summaryCalls()).toBe(4);
      await expectList(page, 'Cerradas', 4, mobile);
    });

    test('relectura fallida junto a un listado caído: el aviso de cifras no ofrece un segundo reintento', async ({
      page,
    }) => {
      await setupBoard(page, {
        summaryFailsWhen: (call) => call === 2,
        listFailsFor: (params) => params.get('view') === 'archive',
      });
      await openBoard(page, env.scheme);
      await expect(cardsGroup(page).getByRole('img')).toHaveCount(4);
      await cardButton(page, 'Cerradas').click();
      await expect(page.getByText(SUMMARY_STALE, { exact: true })).toBeVisible();
      await expect(page.getByText('No pudimos cargar las oportunidades')).toBeVisible();
      const retries = page.getByRole('button', { name: /Reintentar|Volver a cargar/ });
      await expect(retries).toHaveCount(1);
      await expect(retries).toHaveText('Reintentar');
    });
  });
}
