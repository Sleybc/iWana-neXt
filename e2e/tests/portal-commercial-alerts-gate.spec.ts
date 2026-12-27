/**
 * Gate navegador — Comercial, ola 3 de «adopción de flujos» (CA 2, 5, 10, 14 y 15 del encargo).
 * El tablero es la entrada de `/dashboard/commercial` sin `tab`; la región «Alertas operativas»
 * desapareció y sus motivos viven en la cola «Requiere atención». Red simulada (`page.route`); sin PII.
 */
import { expect, test, type Locator, type Page, type Route } from '@playwright/test';
import { COMPANY_TIME_ZONE, companyInstantAt, mockCompanyZone } from './helpers/company-time';
import {
  COMMERCIAL_TAX_ADMIN_PERMISSIONS,
  mockEffectivePermissions,
} from './helpers/effective-permissions';
import { seedPortalSession } from './helpers/portal-session';

const MOCK_TENANT_SLUG = 'isp-demo';

/**
 * Aserción de cabecera de tenant, portada de
 * portal-settings-federated-shell.spec.ts:105-114: el cliente siempre
 * transporta el slug resuelto en X-Tenant-Slug.
 */
async function assertTenantHeader(route: Route) {
  const headers = await route.request().allHeaders();
  expect(headers['x-tenant-slug']).toBe(MOCK_TENANT_SLUG);
}
const MOCK_ACCESS_TOKEN =
  'eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.' +
  btoa(
    JSON.stringify({
      sub: 'user-uuid-admin-gate',
      email: 'hash-admin-gate',
      role: 'ADMIN',
      tenantId: 'tenant-uuid-gate',
      schemaName: 'tenant_test_isp',
      jti: 'jti-gate-1',
      type: 'tenant',
      exp: Math.floor(Date.now() / 1000) + 900,
    }),
  ) +
  '.fakesig';

/** Con `commercial.offers.read` ausente (CA 14): el resto de claves del tablero se conserva. */
const PERMISSIONS_WITHOUT_OFFERS = [
  'commercial.catalog.read',
  'commercial.catalog.manage',
  'commercial.pricing.manage',
  'commercial.prices.read',
  'taxation.read',
] as const;

/**
 * Resumen con pendientes de todos los tipos. Una fila de la cola por tipo (planes, productos,
 * servicios, combos y promociones); los totales suman sus partes.
 */
const summaryWithAttention = {
  plansCount: 4,
  activePlansCount: 3,
  productsCount: 6,
  activeProductsCount: 5,
  servicesCount: 2,
  activeServicesCount: 2,
  bundlesCount: 4,
  activeBundlesCount: 3,
  promotionsCount: 5,
  activePromotionsCount: 4,
  compatibilityRulesCount: 4,
  activeCompatibilityRulesCount: 3,
  taxRulesCount: 5,
  activeTaxRulesCount: 4,
  offersExpiringSoonCount: 5,
  bundlesExpiringSoonCount: 2,
  promotionsExpiringSoonCount: 3,
  offersNearUseLimitCount: 1,
  offersAtRiskCount: 6,
  catalogActiveCount: 10,
  catalogSellableActiveCount: 8,
  catalogIncompleteActiveCount: 2,
  missingCurrentPriceCount: 7,
  missingPricePlansCount: 2,
  missingPriceProductsCount: 3,
  missingPriceServicesCount: 2,
  activeBundlesWithInactiveItemsCount: 1,
  taxRulesCoverageGapCount: 2,
  rulesGapCount: 3,
  activeOffersCount: 7,
  attentionItems: [
    {
      id: 'p1',
      name: 'Promo A',
      entityType: 'promotion',
      reason: 'expiring_soon',
      destinoTab: 'promotions',
      validTo: null,
      usesRemaining: null,
    },
  ],
  recentChanges: [],
};

async function setAuthSession(
  page: Page,
  permissions: readonly string[] = COMMERCIAL_TAX_ADMIN_PERMISSIONS,
) {
  await seedPortalSession(page, { token: MOCK_ACCESS_TOKEN, tenantSlug: MOCK_TENANT_SLUG });
  await mockEffectivePermissions(page, {
    userId: 'user-uuid-admin-gate',
    role: 'ADMIN',
    effectivePermissions: permissions,
  });
}

/** Registra la API simulada y devuelve la bitácora de peticiones (`MÉTODO ruta?consulta`). */
async function setupGateMocks(page: Page): Promise<{ seen: string[] }> {
  const seen: string[] = [];
  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const method = request.method();
    const url = new URL(request.url());
    const pathname = url.pathname;
    seen.push(`${method} ${pathname}${url.search}`);

    const json = async (body: unknown, status = 200) =>
      route.fulfill({
        status,
        contentType: 'application/json',
        body: JSON.stringify(body),
      });

    if (pathname.endsWith('/tenants/public-branding') && method === 'GET') {
      const slug = url.searchParams.get('slug');
      await json(
        slug === MOCK_TENANT_SLUG
          ? {
              data: {
                displayName: 'ISP Gate Comercial',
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
            }
          : { code: 'TENANT_NOT_FOUND', message: 'Tenant no encontrado' },
        slug === MOCK_TENANT_SLUG ? 200 : 404,
      );
      return;
    }

    if (pathname.endsWith('/auth/me') && method === 'GET') {
      await json({
        data: {
          sub: 'user-uuid-admin-gate',
          email: 'hash-admin-gate',
          role: 'ADMIN',
          tenantId: 'tenant-uuid-gate',
          schemaName: 'tenant_test_isp',
          jti: 'jti-gate-1',
          type: 'tenant',
        },
      });
      return;
    }

    if (pathname.match(/\/users\/[^/]+$/) && method === 'GET') {
      await assertTenantHeader(route);
      await json({
        data: {
          id: 'user-uuid-admin-gate',
          email: 'admin@isp-demo.co',
          role: 'ADMIN',
          status: 'ACTIVE',
          firstName: 'Ana',
          lastName: 'Gate',
          mfaEnabled: true,
          emailVerified: true,
        },
      });
      return;
    }

    if (pathname.endsWith('/tenants/me') && method === 'GET') {
      await json({
        data: {
          id: 'tenant-uuid-gate',
          name: 'ISP Gate Comercial',
          slug: MOCK_TENANT_SLUG,
          showTenantName: true,
        },
      });
      return;
    }

    if (pathname.endsWith('/audit-logs') && method === 'GET') {
      await json({ data: [] });
      return;
    }

    if (pathname.endsWith('/commercial/dashboard/summary') && method === 'GET') {
      await assertTenantHeader(route);
      // API responde el DTO en raíz; el cliente usa returnFullResponse: true.
      await json(summaryWithAttention);
      return;
    }

    // Listados vacíos para las secciones de trabajo (el resumen ya se atendió arriba).
    if (
      method === 'GET' &&
      (pathname.includes('/commercial/') || pathname.includes('/taxation/'))
    ) {
      await json({ data: [], meta: { nextCursor: null, total: 0 } });
      return;
    }

    await route.fulfill({
      status: 404,
      contentType: 'application/json',
      body: JSON.stringify({ code: 'E2E_UNMOCKED', message: route.request().url() }),
    });
  });
  return { seen };
}

/** Sin desborde horizontal: el documento no es más ancho que la ventana. */
async function expectNoHorizontalOverflow(page: Page, where: string) {
  const { scroll, client } = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    client: document.documentElement.clientWidth,
  }));
  expect(scroll, `${where}: scrollWidth ${scroll} > clientWidth ${client}`).toBeLessThanOrEqual(
    client,
  );
}

const summaryRequests = (seen: string[]) =>
  seen.filter(
    (entry) => entry.startsWith('GET ') && entry.includes('/commercial/dashboard/summary'),
  );

test.describe('Gate navegador — tablero comercial y navegación por secciones', () => {
  test('sin `tab` abre el tablero: cuatro tarjetas, la cola con un motivo por tipo y un solo h1', async ({
    page,
  }) => {
    const { seen } = await setupGateMocks(page);
    await setAuthSession(page);
    await page.setViewportSize({ width: 1440, height: 900 });

    await page.goto('/dashboard/commercial');
    await expect(page.getByRole('heading', { level: 1, name: 'Catálogo comercial' })).toBeVisible();
    // Un solo h1 en todo el módulo y ninguna región de alertas aparte (CA 5).
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
    await expect(page).not.toHaveURL(/[?&]tab=/);
    await expect(page.getByRole('region', { name: 'Alertas operativas' })).toHaveCount(0);
    await expect(page.getByText('Alertas operativas')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Tablero', exact: true })).toHaveAttribute(
      'aria-current',
      'page',
    );

    const metrics = page.getByRole('group', { name: 'Indicadores del catálogo comercial' });
    // «Planes activos» es un enlace; las otras tres, tarjetas que solo informan.
    await expect(metrics.locator(':scope > *')).toHaveCount(4);
    const card = (label: string) => metrics.locator(':scope > *').filter({ hasText: label });
    await expect(card('Planes activos')).toContainText('3');
    await expect(card('Planes activos')).toContainText('De 4 del catálogo');
    await expect(card('Planes activos')).toHaveAttribute(
      'href',
      '/dashboard/commercial?tab=plans&status=ACTIVE',
    );
    await expect(card('Productos y servicios')).toContainText('7');
    await expect(card('Ofertas en riesgo')).toContainText('6');
    await expect(card('Sin precio vigente')).toContainText('7');

    await expect(page.getByRole('heading', { level: 2, name: 'Requiere atención' })).toBeVisible();
    // La cola sale de los conteos del resumen, no de la muestra `attentionItems`.
    await expect(page.getByText('Promo A')).toHaveCount(0);
    const queueLink = (title: RegExp) => page.getByRole('link', { name: title });
    await expect(queueLink(/2 planes sin precio vigente/)).toBeVisible();
    await expect(queueLink(/3 productos sin precio vigente/)).toBeVisible();
    // Tope visible de cuatro filas: el resto se abre con «Ver N más».
    await page.getByRole('button', { name: /^Ver \d+ más$/ }).click();
    await expect(queueLink(/2 servicios sin precio vigente/)).toBeVisible();
    await expect(queueLink(/2 combos por vencer/)).toBeVisible();
    await expect(queueLink(/3 promociones por vencer/)).toBeVisible();
    await expect(queueLink(/1 combo activo con ítems inactivos/)).toBeVisible();
    await expect(queueLink(/Faltan reglas de aplicación de impuestos/)).toBeVisible();
    await expect(queueLink(/1 promoción cerca del límite de usos/)).toBeVisible();
    await expect(page.locator('main').getByRole('alert')).toHaveCount(0);

    expect(summaryRequests(seen).length).toBeGreaterThan(0);
  });

  test('cada fila de la cola lleva a la pestaña de su tipo y «En riesgo» escribe status=expiring', async ({
    page,
  }) => {
    await setupGateMocks(page);
    await setAuthSession(page);
    await page.setViewportSize({ width: 1440, height: 900 });

    await page.goto('/dashboard/commercial');
    await page.getByRole('link', { name: /3 productos sin precio vigente/ }).click();
    await expect(page).toHaveURL(/tab=products/);
    await expect(page.getByRole('button', { name: 'Productos', exact: true })).toHaveAttribute(
      'aria-current',
      'page',
    );

    await page.getByRole('button', { name: 'Tablero', exact: true }).click();
    await expect(page).not.toHaveURL(/[?&]tab=/);
    await page.getByRole('button', { name: /^Ver \d+ más$/ }).click();
    await page.getByRole('link', { name: /2 combos por vencer/ }).click();
    await expect(page).toHaveURL(/tab=bundles/);

    await page.getByRole('button', { name: 'Tablero', exact: true }).click();
    await page.getByRole('button', { name: /^Ver \d+ más$/ }).click();
    const expiringRequest = page.waitForRequest(
      (req) =>
        req.url().includes('/commercial/promotions') && req.url().includes('offerStatus=expiring'),
    );
    await page.getByRole('link', { name: /3 promociones por vencer/ }).click();
    await expiringRequest;
    // «En riesgo» escribe `status=expiring` en la URL (el `offerStatus` anterior ya no se escribe).
    await expect(page).toHaveURL(/tab=promotions/);
    await expect(page).toHaveURL(/status=expiring/);
    await expect(page).not.toHaveURL(/offerStatus=/);
    const atRisk = page
      .getByRole('group', { name: 'Filtrar por riesgo' })
      .getByRole('button', { name: 'En riesgo' });
    await expect(atRisk).toHaveAttribute('aria-pressed', 'true');
    await expect(
      page.getByText('Ninguna promoción está por vencer ni cerca de su límite de usos.'),
    ).toBeVisible();

    await atRisk.click();
    await expect(atRisk).toHaveAttribute('aria-pressed', 'false');
    await expect(page).not.toHaveURL(/status=expiring/);
  });

  test('el subnav recorre las secciones con un solo h1 y el resumen se pide solo en el tablero', async ({
    page,
  }) => {
    const { seen } = await setupGateMocks(page);
    await setAuthSession(page);
    await page.setViewportSize({ width: 1440, height: 900 });

    await page.goto('/dashboard/commercial');
    await expect(
      page.getByRole('group', { name: 'Indicadores del catálogo comercial' }),
    ).toBeVisible();
    const afterDashboard = summaryRequests(seen).length;

    const sections = [
      ['Planes', 'plans'],
      ['Productos', 'products'],
      ['Servicios', 'services'],
      ['Combos', 'bundles'],
      ['Promociones', 'promotions'],
    ] as const;
    for (const [label, tab] of sections) {
      await page.getByRole('button', { name: label, exact: true }).click();
      await expect(page).toHaveURL(new RegExp(`tab=${tab}`));
      await expect(page.getByRole('button', { name: label, exact: true })).toHaveAttribute(
        'aria-current',
        'page',
      );
      await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
      await expect(
        page.getByRole('heading', { level: 1, name: 'Catálogo comercial' }),
      ).toBeVisible();
      await expect(page.getByRole('region', { name: 'Alertas operativas' })).toHaveCount(0);
      await expect(page.getByText('Resumen no disponible')).toHaveCount(0);
    }
    expect(summaryRequests(seen)).toHaveLength(afterDashboard);

    // Elegir «Tablero» quita `tab`; `?tab=plans` explícito sigue siendo Planes.
    await page.getByRole('button', { name: 'Tablero', exact: true }).click();
    await expect(page).not.toHaveURL(/[?&]tab=/);
    await page.goto('/dashboard/commercial?tab=plans');
    await expect(page.getByRole('button', { name: 'Planes', exact: true })).toHaveAttribute(
      'aria-current',
      'page',
    );
  });

  test('sin `commercial.offers.read` el tablero no nombra ninguna oferta y la tercera tarjeta es «Inactivos»', async ({
    page,
  }) => {
    const { seen } = await setupGateMocks(page);
    await setAuthSession(page, PERMISSIONS_WITHOUT_OFFERS);
    await page.setViewportSize({ width: 1440, height: 900 });

    await page.goto('/dashboard/commercial');
    const metrics = page.getByRole('group', { name: 'Indicadores del catálogo comercial' });
    await expect(metrics.locator(':scope > *')).toHaveCount(4);
    await expect(
      metrics.locator(':scope > article').filter({ hasText: 'Inactivos' }),
    ).toContainText('2');
    await expect(metrics.getByText('Ofertas en riesgo')).toHaveCount(0);

    // La cola conserva los motivos del catálogo y de las reglas; ninguno nombra combos ni promociones.
    await expect(page.getByRole('link', { name: /3 productos sin precio vigente/ })).toBeVisible();
    await expect(
      page.getByRole('link', { name: /Faltan reglas de aplicación de impuestos/ }),
    ).toBeVisible();
    await expect(
      page.locator('main').getByRole('link', { name: /oferta|combo|promoci/i }),
    ).toHaveCount(0);
    await expect(
      page.locator('main').getByText(/combos? (activos? )?(con|por)|promociones? (por|cerca)/i),
    ).toHaveCount(0);
    await expect(page.getByText('Promo A')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Combos', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Promociones', exact: true })).toHaveCount(0);

    // Sin la clave tampoco se piden ofertas, ni al abrir el tablero ni con un enlace profundo.
    await page.goto('/dashboard/commercial?tab=bundles');
    await expect(page.getByRole('heading', { level: 2, name: 'Planes' })).toBeVisible();
    expect(seen.filter((entry) => /\/commercial\/(bundles|promotions)/.test(entry))).toEqual([]);
  });

  test('sin `taxation.read` la fila de reglas informa sin botón y las demás conservan el suyo', async ({
    page,
  }) => {
    await setupGateMocks(page);
    await setAuthSession(
      page,
      PERMISSIONS_WITHOUT_OFFERS.filter((key) => key !== 'taxation.read'),
    );
    await page.setViewportSize({ width: 1440, height: 900 });

    await page.goto('/dashboard/commercial');
    const queue = page
      .getByRole('list')
      .filter({ hasText: 'Faltan reglas de aplicación de impuestos' });
    const taxRow = queue
      .getByRole('listitem')
      .filter({ hasText: 'Faltan reglas de aplicación de impuestos' });
    await expect(taxRow).toBeVisible();
    await expect(taxRow.getByRole('link')).toHaveCount(0);
    await expect(taxRow.getByRole('button')).toHaveCount(0);
    // La fila que sí puede abrirse conserva su botón.
    await expect(page.getByRole('link', { name: /3 productos sin precio vigente/ })).toBeVisible();
  });

  test('a 390 px el tablero no desborda y el selector de sección queda en la primera pantalla', async ({
    page,
  }) => {
    await setupGateMocks(page);
    await setAuthSession(page);
    await page.setViewportSize({ width: 390, height: 844 });

    await page.goto('/dashboard/commercial');
    const sectionTrigger = page.getByRole('button', { name: /Sección: Tablero/ });
    await expect(sectionTrigger).toBeVisible();
    await expect(page.getByRole('link', { name: /3 productos sin precio vigente/ })).toBeVisible();
    const box = await sectionTrigger.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.y).toBeLessThan(844);
    await expectNoHorizontalOverflow(page, 'tablero a 390 px');

    // Cambiar de sección por el diálogo y devolver el foco al disparador.
    await sectionTrigger.click();
    await page
      .getByRole('dialog', { name: 'Elegir sección' })
      .getByRole('button', { name: 'Planes' })
      .click();
    await expect(page).toHaveURL(/tab=plans/);
    await expect(page.getByRole('button', { name: /Sección: Planes/ })).toBeFocused();
    await expectNoHorizontalOverflow(page, 'planes a 390 px');
  });
});

// —— Ofertas: estados derivados, «En riesgo» y Desactivar/Activar (CA 1, 2 y 10) ——————————

interface PromotionFixture {
  id: string;
  name: string;
  code: string;
  isActive: boolean;
  validFrom: string;
  validTo: string | null;
  maxUses: number | null;
  currentUses: number;
}

function promotion(fixture: PromotionFixture) {
  return {
    ...fixture,
    tenantId: 'tenant-uuid-gate',
    description: null,
    discountType: 'PERCENTAGE',
    discountValue: '10.00',
    appliesTo: 'ALL',
    targetItemId: null,
    targetBundleId: null,
    targetSegments: null,
    createdBy: 'user-uuid-admin-gate',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

/** Fechas relativas al «hoy» de la empresa: ningún caso depende del día en que corra la prueba. */
function buildPromotions(): PromotionFixture[] {
  const from = companyInstantAt(-30, 0, 0);
  return [
    {
      id: 'promo-vigente',
      name: 'Promoción vigente E2E',
      code: 'VIGENTE-E2E',
      isActive: true,
      validFrom: from,
      validTo: companyInstantAt(60, 23, 59),
      maxUses: 100,
      currentUses: 90,
    },
    {
      id: 'promo-por-vencer',
      name: 'Promoción por vencer E2E',
      code: 'VENCER-E2E',
      isActive: true,
      validFrom: from,
      validTo: companyInstantAt(3, 23, 59),
      maxUses: null,
      currentUses: 4,
    },
    {
      id: 'promo-programada',
      name: 'Promoción programada E2E',
      code: 'PROGRAMADA-E2E',
      isActive: true,
      validFrom: companyInstantAt(10, 0, 0),
      validTo: companyInstantAt(40, 23, 59),
      maxUses: null,
      currentUses: 0,
    },
    {
      id: 'promo-vencida',
      name: 'Promoción vencida E2E',
      code: 'VENCIDA-E2E',
      isActive: true,
      validFrom: companyInstantAt(-60, 0, 0),
      validTo: companyInstantAt(-5, 23, 59),
      maxUses: null,
      currentUses: 12,
    },
    {
      id: 'promo-agotada',
      name: 'Promoción agotada E2E',
      code: 'AGOTADA-E2E',
      isActive: false,
      validFrom: from,
      validTo: companyInstantAt(60, 23, 59),
      maxUses: 10,
      currentUses: 10,
    },
    {
      id: 'promo-inactiva',
      name: 'Promoción inactiva E2E',
      code: 'INACTIVA-E2E',
      isActive: false,
      validFrom: from,
      validTo: companyInstantAt(60, 23, 59),
      maxUses: null,
      currentUses: 0,
    },
  ];
}

/**
 * Listado y PATCH de promociones con estado en memoria. Sin `status` el listado trae solo las
 * activas (como la API de hoy); `offerStatus=expiring` deja las que vencen en 7 días o están cerca
 * de su límite de usos (80 % o 2 usos).
 */
async function mockPromotions(page: Page) {
  const promotions = buildPromotions();
  const lists: string[] = [];
  const patches: Array<{ id: string; body: Record<string, unknown> }> = [];
  const windowEnd = Date.now() + 7 * 24 * 60 * 60 * 1000;
  const isExpiring = (item: PromotionFixture) =>
    item.isActive &&
    new Date(item.validFrom).getTime() <= Date.now() &&
    ((item.validTo !== null &&
      new Date(item.validTo).getTime() >= Date.now() &&
      new Date(item.validTo).getTime() <= windowEnd) ||
      (item.maxUses !== null &&
        item.currentUses < item.maxUses &&
        (item.currentUses / item.maxUses >= 0.8 || item.maxUses - item.currentUses <= 2)));

  await page.route('**/api/v1/commercial/promotions**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const patchId = url.pathname.match(/\/promotions\/([^/]+)$/)?.[1];
    if (request.method() === 'PATCH' && patchId) {
      const body = request.postDataJSON() as Record<string, unknown>;
      patches.push({ id: patchId, body });
      // Una promoción sin usos disponibles no se puede activar (el servidor responde 409).
      if (patchId === 'promo-agotada' && body['isActive'] === true) {
        return route.fulfill({
          status: 409,
          contentType: 'application/json',
          body: JSON.stringify({
            statusCode: 409,
            code: 'PROMOTION_USES_EXHAUSTED',
            message: 'Promotion uses exhausted',
          }),
        });
      }
      const target = promotions.find((item) => item.id === patchId);
      if (target && typeof body['isActive'] === 'boolean') target.isActive = body['isActive'];
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: promotion(target!) }),
      });
    }
    if (request.method() !== 'GET' || !url.pathname.endsWith('/commercial/promotions')) {
      return route.fallback();
    }
    lists.push(url.search);
    const status = url.searchParams.get('status');
    let rows = promotions.filter((item) =>
      status === 'inactive' ? !item.isActive : status === 'all' ? true : item.isActive,
    );
    if (url.searchParams.get('offerStatus') === 'expiring') rows = rows.filter(isExpiring);
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: rows.map(promotion),
        meta: { nextCursor: null, total: rows.length },
      }),
    });
  });
  return { lists, patches };
}

/** Combos de ejemplo (nombres de longitud normal) con una vigencia por vencer y un inactivo. */
async function mockBundles(page: Page) {
  const bundle = (id: string, name: string, validTo: string | null, isActive = true) => ({
    id,
    tenantId: 'tenant-uuid-gate',
    name,
    description: null,
    discountType: 'PERCENTAGE',
    discountValue: '15.00',
    validFrom: companyInstantAt(-30, 0, 0),
    validTo,
    isActive,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    itemCount: 3,
  });
  const rows = [
    bundle('b1', 'Combo hogar E2E', companyInstantAt(90, 23, 59)),
    bundle('b2', 'Combo por vencer E2E', companyInstantAt(2, 23, 59)),
    bundle('b3', 'Combo inactivo E2E', null, false),
  ];
  await page.route('**/api/v1/commercial/bundles**', async (route) => {
    const url = new URL(route.request().url());
    if (route.request().method() !== 'GET' || !url.pathname.endsWith('/commercial/bundles')) {
      return route.fallback();
    }
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: rows, meta: { nextCursor: null, total: rows.length } }),
    });
  });
}

/**
 * Medidas del control, en px: su caja respecto de la ventana y del contenedor con desplazamiento
 * horizontal más cercano (si lo hay). «Visible» = dentro de ambos y sin barra de desplazamiento.
 */
async function measureWithinContainer(control: Locator) {
  return control.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    let scroller: HTMLElement | null = element.parentElement;
    while (scroller && !['auto', 'scroll'].includes(getComputedStyle(scroller).overflowX)) {
      scroller = scroller.parentElement;
    }
    const box = scroller?.getBoundingClientRect();
    return {
      left: Math.round(rect.left),
      right: Math.round(rect.right),
      viewport: document.documentElement.clientWidth,
      containerLeft: box ? Math.round(box.left) : 0,
      containerRight: box ? Math.round(box.right) : document.documentElement.clientWidth,
      scrollWidth: scroller?.scrollWidth ?? 0,
      clientWidth: scroller?.clientWidth ?? 0,
    };
  });
}

/** Alguna caja del nombre o de sus ancestros (hasta la tarjeta) recorta texto: puntos suspensivos o desborde. */
async function measureNameClipping(name: Locator) {
  return name.evaluate((element) => {
    const card = element.closest('li');
    const clipped: string[] = [];
    for (let node: HTMLElement | null = element; node && node !== card; node = node.parentElement) {
      const style = getComputedStyle(node);
      const clips = style.textOverflow === 'ellipsis' || style.overflowX !== 'visible';
      if (clips && node.scrollWidth > node.clientWidth + 1) {
        clipped.push(`${node.tagName.toLowerCase()} ${node.scrollWidth}>${node.clientWidth}`);
      }
    }
    return clipped;
  });
}

const intersects = (a: Box, b: Box) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

type Box = { x: number; y: number; width: number; height: number };

async function boxOf(locator: Locator): Promise<Box> {
  const box = await locator.boundingBox();
  expect(box, 'el elemento medido debe estar visible').not.toBeNull();
  return box!;
}

test.describe('Gate navegador — ofertas con vigencia derivada', () => {
  test.beforeEach(async ({ page }) => {
    await setupGateMocks(page);
    await setAuthSession(page);
    await mockCompanyZone(page, COMPANY_TIME_ZONE);
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  test('promociones: chips de estado con género, vigencia derivada y «En riesgo» independiente', async ({
    page,
  }) => {
    const { lists } = await mockPromotions(page);
    await page.goto('/dashboard/commercial?tab=promotions');

    const states = page.getByRole('group', { name: 'Filtrar por estado' });
    await expect(states.getByRole('button', { name: 'Todas', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(states.getByRole('button', { name: 'Activas', exact: true })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    await expect(states.getByRole('button', { name: 'Inactivas', exact: true })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    // Sin conteos en los chips (los totales sin búsqueda no coincidirían con la lista).
    await expect(states.getByRole('button', { name: /\d/ })).toHaveCount(0);

    // Sin `state` en la URL son «todas»: el listado pide `status=all` y aparecen también las inactivas.
    expect(lists.some((search) => search.includes('status=all'))).toBe(true);
    const row = (name: string) => page.getByRole('row', { name: new RegExp(name) });
    await expect(row('Promoción vigente E2E')).toContainText('Vigente');
    await expect(row('Promoción vigente E2E')).toContainText('Hasta el');
    await expect(row('Promoción vigente E2E')).toContainText('Cerca del límite');
    await expect(row('Promoción por vencer E2E')).toContainText('Por vencer');
    await expect(row('Promoción por vencer E2E')).toContainText('Vence en 3 días');
    await expect(row('Promoción programada E2E')).toContainText('Programada');
    await expect(row('Promoción programada E2E')).toContainText(/Desde el \d{1,2} [a-z]{3} \d{4}/);
    await expect(row('Promoción vencida E2E')).toContainText('Vencida');
    await expect(row('Promoción vencida E2E')).toContainText(/Venció el \d{1,2} [a-z]{3} \d{4}/);
    await expect(row('Promoción inactiva E2E')).toContainText('Inactiva');

    await states.getByRole('button', { name: 'Inactivas', exact: true }).click();
    await expect(page).toHaveURL(/state=inactive/);
    await expect(row('Promoción inactiva E2E')).toBeVisible();
    await expect(row('Promoción vigente E2E')).toHaveCount(0);

    // «Inactivas» + «En riesgo»: vacío, sin cambiar el estado a escondidas.
    const atRisk = page
      .getByRole('group', { name: 'Filtrar por riesgo' })
      .getByRole('button', { name: 'En riesgo' });
    await atRisk.click();
    await expect(page).toHaveURL(/state=inactive/);
    await expect(page).toHaveURL(/status=expiring/);
    await expect(page.getByText('Sin resultados')).toBeVisible();
    await expect(states.getByRole('button', { name: 'Inactivas', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    // «Todas» + «En riesgo»: solo las que vencen pronto o están cerca de su límite.
    await states.getByRole('button', { name: 'Todas', exact: true }).click();
    await expect(page).not.toHaveURL(/state=/);
    await expect(row('Promoción por vencer E2E')).toBeVisible();
    await expect(row('Promoción vigente E2E')).toBeVisible();
    await expect(row('Promoción programada E2E')).toHaveCount(0);
    await expect(row('Promoción vencida E2E')).toHaveCount(0);
    await expect(row('Promoción inactiva E2E')).toHaveCount(0);
  });

  test('promoción: desactivar pide confirmar, activar no, y el foco vuelve al botón de estado de la fila', async ({
    page,
  }) => {
    const { patches } = await mockPromotions(page);
    await page.goto('/dashboard/commercial?tab=promotions');

    const name = 'Promoción por vencer E2E';
    const deactivate = page.getByRole('button', { name: `Desactivar promoción ${name}` });
    await expect(deactivate).toBeVisible();
    await expect(page.getByText(/eliminar|irreversible/i)).toHaveCount(0);

    // Cancelar con Escape: nada se envía y el foco vuelve al disparador.
    await deactivate.click();
    const dialog = page.getByRole('alertdialog', { name: `¿Desactivar la promoción «${name}»?` });
    await expect(dialog).toContainText('Dejará de aplicarse mientras esté inactiva.');
    await expect(dialog).toContainText('Puedes volver a activarlo cuando quieras.');
    await expect(dialog.getByRole('button', { name: 'Cancelar' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(deactivate).toBeFocused();
    expect(patches).toEqual([]);

    // Confirmar: PATCH con `isActive:false`, aviso de éxito, fila «Inactiva» y foco en «Activar».
    await deactivate.click();
    await dialog.getByRole('button', { name: 'Desactivar promoción' }).click();
    await expect(dialog).toHaveCount(0);
    expect(patches).toEqual([{ id: 'promo-por-vencer', body: { isActive: false } }]);
    await expect(
      page.getByText(`Promoción desactivada: ${name}. Se puede volver a activar.`),
    ).toBeVisible();
    await expect(page.getByRole('row', { name: new RegExp(name) })).toContainText('Inactiva');
    const activate = page.getByRole('button', { name: `Activar promoción ${name}` });
    await expect(activate).toBeFocused();

    // Activar no pide confirmación.
    await activate.click();
    await expect(page.getByRole('alertdialog')).toHaveCount(0);
    await expect.poll(() => patches.length).toBe(2);
    expect(patches[1]).toEqual({ id: 'promo-por-vencer', body: { isActive: true } });
    await expect(page.getByText(`Promoción activada: ${name}.`)).toBeVisible();
    await expect(page.getByRole('row', { name: new RegExp(name) })).toContainText('Por vencer');
    await expect(page.getByRole('button', { name: `Desactivar promoción ${name}` })).toBeFocused();
  });

  test('promoción agotada: activar responde 409 y el aviso dice por qué, sin éxito ni cambio de estado', async ({
    page,
  }) => {
    const { patches } = await mockPromotions(page);
    await page.goto('/dashboard/commercial?tab=promotions');

    const name = 'Promoción agotada E2E';
    const row = page.getByRole('row', { name: new RegExp(name) });
    await expect(row).toContainText('Inactiva');
    await page.getByRole('button', { name: `Activar promoción ${name}` }).click();

    await expect(
      page.getByText('Esta promoción agotó sus usos y no se puede activar.'),
    ).toBeVisible();
    // Nunca el mensaje crudo del servidor ni un éxito falso.
    await expect(page.getByText(/exhausted|Promotion uses/i)).toHaveCount(0);
    await expect(page.getByText(`Promoción activada: ${name}.`)).toHaveCount(0);
    expect(patches).toEqual([{ id: 'promo-agotada', body: { isActive: true } }]);
    await expect(row).toContainText('Inactiva');
    await expect(page.getByRole('button', { name: `Activar promoción ${name}` })).toBeVisible();
  });

  test('a 1280 px «Editar» y «Desactivar» de promociones y combos caben en el contenedor visible, sin desplazar', async ({
    page,
  }) => {
    await mockPromotions(page);
    await mockBundles(page);
    await page.setViewportSize({ width: 1280, height: 900 });

    const cases = [
      {
        tab: 'promotions',
        noun: 'promoción',
        names: ['Promoción vigente E2E', 'Promoción agotada E2E'],
      },
      { tab: 'bundles', noun: 'combo', names: ['Combo hogar E2E', 'Combo inactivo E2E'] },
    ] as const;
    for (const { tab, noun, names } of cases) {
      await page.goto(`/dashboard/commercial?tab=${tab}`);
      await expect(page.getByRole('table', { name: /del catálogo/ })).toBeVisible();
      for (const name of names) {
        const row = page.getByRole('row', { name: new RegExp(name) });
        const edit = row.getByRole('button', { name: `Editar ${noun} ${name}` });
        const state = row.getByRole('button', {
          name: new RegExp(`^(Desactivar|Activar) ${noun} ${name}$`),
        });
        for (const [label, control] of [
          ['Editar', edit],
          ['Desactivar/Activar', state],
        ] as const) {
          const m = await measureWithinContainer(control);
          const where = `${tab} · ${name} · ${label}: ${JSON.stringify(m)}`;
          expect(m.right, `dentro de la ventana — ${where}`).toBeLessThanOrEqual(m.viewport);
          expect(m.left, `dentro del contenedor (izq.) — ${where}`).toBeGreaterThanOrEqual(
            m.containerLeft,
          );
          expect(m.right, `dentro del contenedor (der.) — ${where}`).toBeLessThanOrEqual(
            m.containerRight,
          );
          expect(
            m.scrollWidth,
            `la tabla no se desplaza en horizontal — ${where}`,
          ).toBeLessThanOrEqual(m.clientWidth + 1);
        }
      }
    }
  });

  test('a 390 px el nombre de promociones y combos no se trunca y las acciones van bajo él', async ({
    page,
  }) => {
    await mockPromotions(page);
    await mockBundles(page);
    await page.setViewportSize({ width: 390, height: 844 });

    const cases = [
      {
        tab: 'promotions',
        noun: 'promoción',
        list: 'Promociones del catálogo',
        name: 'Promoción por vencer E2E',
      },
      { tab: 'bundles', noun: 'combo', list: 'Combos del catálogo', name: 'Combo por vencer E2E' },
    ] as const;
    for (const { tab, noun, list, name } of cases) {
      await page.goto(`/dashboard/commercial?tab=${tab}`);
      const card = page
        .getByRole('list', { name: list })
        .getByRole('listitem')
        .filter({ hasText: name });
      await expect(card).toBeVisible();
      const title = card.getByText(name, { exact: true });
      expect(await measureNameClipping(title), `${tab}: el nombre «${name}» se recorta`).toEqual(
        [],
      );
      // Una sola línea de texto por palabra no cortada: el nombre se lee completo.
      const nameBox = await boxOf(title);
      const edit = await boxOf(card.getByRole('button', { name: `Editar ${noun} ${name}` }));
      const state = await boxOf(
        card.getByRole('button', { name: new RegExp(`^(Desactivar|Activar) ${noun} ${name}$`) }),
      );
      expect(edit.y, `${tab}: «Editar» debajo del nombre`).toBeGreaterThanOrEqual(
        nameBox.y + nameBox.height - 1,
      );
      expect(state.y, `${tab}: «Desactivar» debajo del nombre`).toBeGreaterThanOrEqual(
        nameBox.y + nameBox.height - 1,
      );
      expect(
        state.x + state.width,
        `${tab}: «Desactivar» dentro de la ventana`,
      ).toBeLessThanOrEqual(390);
      expect(intersects(edit, state), `${tab}: «Editar» y «Desactivar» no se solapan`).toBe(false);
    }
  });

  test('a 390 px la barra de uso de una promoción no se solapa con la vigencia ni sale de su tarjeta', async ({
    page,
  }) => {
    await mockPromotions(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/dashboard/commercial?tab=promotions');

    const name = 'Promoción vigente E2E';
    const card = page
      .getByRole('list', { name: 'Promociones del catálogo' })
      .getByRole('listitem')
      .filter({ hasText: name });
    await expect(card).toBeVisible();
    const bar = await boxOf(card.getByRole('progressbar', { name: `Uso de la promoción ${name}` }));
    const cardBox = await boxOf(card);
    const validity = [
      card.getByText('Vigente', { exact: true }),
      card.getByText(/^Hasta el /),
      card.getByText('Cerca del límite'),
    ];
    for (const part of validity) {
      const box = await boxOf(part);
      expect(
        intersects(bar, box),
        `la barra (${JSON.stringify(bar)}) pisa ${JSON.stringify(box)}`,
      ).toBe(false);
    }
    expect(bar.x).toBeGreaterThanOrEqual(cardBox.x);
    expect(bar.x + bar.width).toBeLessThanOrEqual(cardBox.x + cardBox.width);
  });

  test('a 390 px las promociones se listan como tarjetas sin desborde horizontal', async ({
    page,
  }) => {
    await mockPromotions(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/dashboard/commercial?tab=promotions');

    const list = page.getByRole('list', { name: 'Promociones del catálogo' });
    await expect(list).toBeVisible();
    await expect(
      list.getByRole('listitem').filter({ hasText: 'Promoción vigente E2E' }),
    ).toHaveCount(1);
    await expect(page.getByRole('table', { name: 'Promociones del catálogo' })).toHaveCount(0);
    await expectNoHorizontalOverflow(page, 'promociones a 390 px');
  });
});

/** Tarjetas de cifra del tablero (contrato DS §3.33 v2.62). */
test.describe('Tablero comercial — las cuatro tarjetas y sus repartos', () => {
  const big = {
    ...summaryWithAttention,
    plansCount: 1500,
    activePlansCount: 1200,
    activeProductsCount: 1,
    activeServicesCount: 1000,
    offersAtRiskCount: 3,
    bundlesExpiringSoonCount: 2,
    missingCurrentPriceCount: 1006,
    missingPricePlansCount: 1,
    missingPriceProductsCount: 1000,
    missingPriceServicesCount: 5,
  };

  async function mockSummaryBody(page: Page, body: unknown) {
    const control = { body, fail: false };
    await page.route('**/api/v1/commercial/dashboard/summary', async (route) => {
      await route.fulfill({
        status: control.fail ? 500 : 200,
        contentType: 'application/json',
        body: JSON.stringify(control.fail ? { code: 'E2E_DOWN' } : control.body),
      });
    });
    return control;
  }

  const cardsOf = (page: Page) =>
    page.getByRole('group', { name: 'Indicadores del catálogo comercial' }).locator(':scope > *');

  async function expectCard(
    card: Locator,
    label: string,
    figure: string,
    line: string,
    strip: string,
  ) {
    await expect(card).toContainText(label);
    await expect(card.locator('.text-kpi')).toHaveText(figure);
    await expect(card.getByText(line, { exact: true })).toBeVisible();
    await expect(card.getByRole('img')).toHaveAccessibleName(strip);
    expect(Math.round((await card.boundingBox())!.height)).toBe(122);
  }

  test('cifras, líneas, repartos y el único enlace', async ({ page }) => {
    await setupGateMocks(page);
    await setAuthSession(page);
    await mockSummaryBody(page, big);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/dashboard/commercial');

    const cards = cardsOf(page);
    await expect(cards).toHaveCount(4);
    await expectCard(
      cards.nth(0),
      'Planes activos',
      '1.200',
      'De 1.500 del catálogo',
      'Planes del catálogo: Activos 1.200, Inactivos 300',
    );
    await expectCard(
      cards.nth(1),
      'Productos y servicios',
      '1.001',
      '1 producto activo',
      'Activos por tipo: Productos 1, Servicios 1.000',
    );
    await expectCard(
      cards.nth(2),
      'Ofertas en riesgo',
      '3',
      '1 promoción',
      'Ofertas en riesgo por tipo: Combos 2, Promociones 1',
    );
    await expectCard(
      cards.nth(3),
      'Sin precio vigente',
      '1.006',
      '1 plan',
      'Sin precio vigente por tipo: Planes 1, Productos 1.000, Servicios 5',
    );
    await expect(cards.nth(0)).toHaveAttribute(
      'href',
      '/dashboard/commercial?tab=plans&status=ACTIVE',
    );
    for (const index of [1, 2, 3]) {
      await expect(cards.nth(index)).not.toHaveAttribute('href', /./);
    }
  });

  for (const width of [375, 1024]) {
    test(`a ${width} px ningún rótulo ni línea se corta`, async ({ page }) => {
      await setupGateMocks(page);
      await setAuthSession(page);
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/dashboard/commercial');
      await expect(cardsOf(page).nth(0).locator('.text-kpi')).toBeVisible();
      await page.evaluate(() => document.fonts.ready);

      // `scrollWidth` redondea: se compara el ancho real del texto con el de su caja.
      const cut = await page
        .getByRole('group', { name: 'Indicadores del catálogo comercial' })
        .locator('.truncate')
        .evaluateAll((nodes) =>
          nodes
            .filter((node) => {
              const range = document.createRange();
              range.selectNodeContents(node);
              return (
                range.getBoundingClientRect().width > node.getBoundingClientRect().width + 0.05
              );
            })
            .map((node) => node.textContent),
        );
      expect(cut).toEqual([]);
    });
  }

  test('sin permiso de ofertas, «Inactivos» suma los tres tipos', async ({ page }) => {
    await setupGateMocks(page);
    await setAuthSession(page, PERMISSIONS_WITHOUT_OFFERS);
    await mockSummaryBody(page, {
      ...summaryWithAttention,
      plansCount: 4,
      activePlansCount: 3,
      productsCount: 1205,
      activeProductsCount: 5,
      servicesCount: 4,
      activeServicesCount: 2,
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/dashboard/commercial');

    await expectCard(
      cardsOf(page).nth(2),
      'Inactivos',
      '1.203',
      '1 plan',
      'Inactivos por tipo: Planes 1, Productos 1.200, Servicios 2',
    );
  });

  test('«Planes activos» abre la lista de activos con el mismo total', async ({ page }) => {
    await setupGateMocks(page);
    await setAuthSession(page);
    await mockSummaryBody(page, { ...summaryWithAttention, plansCount: 9, activePlansCount: 7 });
    const queries: URLSearchParams[] = [];
    await page.route(
      (url) =>
        url.pathname.endsWith('/commercial/catalog') && url.searchParams.get('type') === 'PLAN',
      async (route) => {
        const query = new URL(route.request().url()).searchParams;
        queries.push(query);
        const total = query.get('isActive') === 'true' ? 7 : 9;
        const limit = Number(query.get('limit') ?? '20');
        const data = Array.from({ length: total }, (_, index) => ({
          id: `plan-${index}`,
          type: 'PLAN',
          name: `Plan de prueba ${index + 1}`,
          description: null,
          taxClassificationId: null,
          retentionApplicable: false,
          isActive: index < 7,
          technology: 'GPON',
          installationRule: 'ON_DEMAND',
          downloadSpeedMbps: 300,
          uploadSpeedMbps: 300,
          currentPrice: '89900.00',
          installationFee: '0.00',
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        }));
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: {
              data,
              meta: {
                nextCursor: null,
                total,
                totalIsEstimate: false,
                page: 1,
                limit,
                totalPages: 1,
                hasMore: false,
                mode: 'page',
                capabilities: { randomAccess: true, sortableFields: [] },
                sort: null,
              },
            },
          }),
        });
      },
    );
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/dashboard/commercial');
    // El tablero vuelve a cargar cuando llega el nombre de la persona, y la tarjeta cambia de nodo.
    await expect(page.getByRole('button', { name: 'Menú de usuario' })).toContainText('Ana Gate');
    // En carga la tarjeta todavía no es enlace: Enter se perdería.
    const activePlans = cardsOf(page).nth(0);
    await expect(activePlans.locator('.text-kpi')).toHaveText('7');
    await expect(activePlans).toHaveAttribute('href', /status=ACTIVE/);
    await activePlans.press('Enter');

    await expect(page).toHaveURL(/tab=plans&status=ACTIVE/);
    await expect(
      page.getByRole('table', { name: 'Planes del catálogo' }).locator('tbody tr'),
    ).toHaveCount(7);
    await expect(page.getByText('7 planes', { exact: true })).toBeVisible();
    expect(queries.at(-1)!.get('isActive')).toBe('true');
  });

  test('si el resumen falla, «Sin dato» con reintento y sin ceros; al volver, las cifras', async ({
    page,
  }) => {
    await setupGateMocks(page);
    await setAuthSession(page);
    const summary = await mockSummaryBody(page, big);
    summary.fail = true;
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/dashboard/commercial');

    const cards = cardsOf(page);
    await expect(cards).toHaveCount(4);
    for (let index = 0; index < 4; index += 1) {
      await expect(cards.nth(index)).toContainText('Sin dato');
      await expect(cards.nth(index)).not.toContainText(/\d/);
      await expect(cards.nth(index)).not.toHaveAttribute('href', /./);
      expect(Math.round((await cards.nth(index).boundingBox())!.height)).toBe(122);
    }

    summary.fail = false;
    await cards
      .nth(1)
      .getByRole('button', { name: 'Volver a cargar Productos y servicios' })
      .press('Enter');
    await expect(cards.nth(1)).toContainText('1.001');
    await expect(cards.nth(1)).toBeFocused();
  });
});
