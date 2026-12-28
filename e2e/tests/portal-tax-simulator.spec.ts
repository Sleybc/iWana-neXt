import { expect, test, type Page } from '@playwright/test';
import {
  COMMERCIAL_TAX_ADMIN_PERMISSIONS,
  mockEffectivePermissions,
} from './helpers/effective-permissions';
import { expectDataListSingleCopy } from './helpers/datalist-r3';
import { seedPortalSession } from './helpers/portal-session';

const MOCK_TENANT_SLUG = 'isp-demo';

/**
 * Aserción de cabecera de tenant, portada de
 * portal-settings-federated-shell.spec.ts:105-114: el cliente siempre
 * transporta el slug resuelto en X-Tenant-Slug.
 */
async function assertTenantHeader(route: import('@playwright/test').Route) {
  const headers = await route.request().allHeaders();
  expect(headers['x-tenant-slug']).toBe(MOCK_TENANT_SLUG);
}
const MOCK_ACCESS_TOKEN =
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
  '.fakesig';

async function setAuthSession(page: Page) {
  await seedPortalSession(page, { token: MOCK_ACCESS_TOKEN, tenantSlug: MOCK_TENANT_SLUG });
  await mockEffectivePermissions(page, {
    userId: 'user-uuid-admin-test',
    role: 'ADMIN',
    effectivePermissions: COMMERCIAL_TAX_ADMIN_PERMISSIONS,
  });
}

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

const OFFER_TIMESTAMPS = {
  validFrom: '2026-11-01T00:00:00.000Z',
  createdAt: '2026-11-01T00:00:00.000Z',
  updatedAt: '2026-11-01T00:00:00.000Z',
};

/** Fixtures de los listados de ofertas y compatibilidad (R3 de `DataList`, ola 5). Sin PII. */
const BUNDLE_R3 = {
  id: 'bundle-r3',
  tenantId: 'tenant-uuid-test',
  name: 'Combo Hogar R3',
  description: 'Internet y router',
  discountType: 'PERCENTAGE',
  discountValue: '10.00',
  validTo: null,
  isActive: true,
  itemCount: 2,
  ...OFFER_TIMESTAMPS,
};

const PROMOTION_R3 = {
  id: 'promo-r3',
  tenantId: 'tenant-uuid-test',
  name: 'Promoción Verano R3',
  code: 'VERANO-R3',
  description: null,
  discountType: 'PERCENTAGE',
  discountValue: '15.00',
  appliesTo: 'ALL',
  targetItemId: null,
  targetBundleId: null,
  targetSegments: null,
  maxUses: null,
  currentUses: 0,
  validTo: '2027-01-31T00:00:00.000Z',
  isActive: true,
  createdBy: 'user-uuid-admin-test',
  ...OFFER_TIMESTAMPS,
};

const COMPATIBILITY_RULE_R3 = {
  id: 'compat-r3',
  tenantId: 'tenant-uuid-test',
  ruleType: 'REPLACES',
  sourceItemId: 'item-origen-r3',
  targetItemId: 'item-destino-r3',
  isActive: true,
  effectiveFrom: null,
  note: 'Regla de reemplazo R3',
  createdAt: '2026-11-01T00:00:00.000Z',
  updatedAt: '2026-11-01T00:00:00.000Z',
  sourceItem: { id: 'item-origen-r3', name: 'Router origen R3' },
  targetItem: { id: 'item-destino-r3', name: 'Router destino R3' },
};

async function setupTaxMocks(page: Page) {
  await page.route('**/api/v1/**', async (route) => {
    const requestUrl = route.request().url();
    const method = route.request().method();
    const url = new URL(requestUrl);
    const pathname = url.pathname;

    if (pathname.endsWith('/tenants/public-branding') && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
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
        }),
      });
      return;
    }

    if (pathname.endsWith('/auth/me') && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            sub: 'user-uuid-admin-test',
            email: 'hash-admin-test',
            role: 'ADMIN',
            tenantId: 'tenant-uuid-test',
            schemaName: 'tenant_test_isp',
            jti: 'jti-test-1',
            type: 'tenant',
          },
        }),
      });
      return;
    }

    if (pathname.match(/\/users\/[^/]+$/) && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            id: 'user-uuid-admin-test',
            email: 'admin@test-isp.co',
            role: 'ADMIN',
            status: 'ACTIVE',
            firstName: 'Ana',
            lastName: 'Prueba',
            mfaEnabled: true,
            emailVerified: true,
          },
        }),
      });
      return;
    }

    if (pathname.endsWith('/tenants/me') && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            id: 'tenant-uuid-test',
            name: 'ISP Prueba Colombia',
            slug: MOCK_TENANT_SLUG,
            showTenantName: true,
            sealLightUrl: null,
            sealDarkUrl: null,
          },
        }),
      });
      return;
    }

    if (pathname.endsWith('/tenants/me/summary') && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            tenant: {
              id: 'tenant-uuid-test',
              name: 'ISP Prueba Colombia',
              slug: MOCK_TENANT_SLUG,
              status: 'ACTIVE',
              contactEmail: 'contacto@test-isp.co',
              legalName: null,
              nit: null,
              city: 'Medellin',
              department: 'Antioquia',
              countryCode: 'CO',
              phone: null,
              website: null,
              createdAt: '2026-01-15T00:00:00.000Z',
            },
            settings: {
              timezone: 'America/Bogota',
              currency: 'COP',
              language: 'es-CO',
              country: 'CO',
              features: { billing: false, mfa_required_all: false },
            },
            metrics: {
              configuredUsers: 5,
              mfaCoverage: null,
              pendingAlerts: 0,
              auditEventsLast7d: 4,
            },
            alerts: [],
          },
        }),
      });
      return;
    }

    if (pathname.endsWith('/audit-logs') && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [] }),
      });
      return;
    }

    if (pathname.endsWith('/commercial/bundles') && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [BUNDLE_R3], meta: LIST_META }),
      });
      return;
    }

    if (pathname.endsWith('/commercial/promotions') && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [PROMOTION_R3], meta: LIST_META }),
      });
      return;
    }

    if (pathname.endsWith('/commercial/compatibility-rules') && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [COMPATIBILITY_RULE_R3], meta: LIST_META }),
      });
      return;
    }

    if (pathname.endsWith('/commercial/dashboard/summary') && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          plansCount: 0,
          activePlansCount: 0,
          productsCount: 0,
          activeProductsCount: 0,
          servicesCount: 0,
          activeServicesCount: 0,
          bundlesCount: 1,
          activeBundlesCount: 1,
          promotionsCount: 1,
          activePromotionsCount: 1,
          compatibilityRulesCount: 1,
          activeCompatibilityRulesCount: 1,
          taxRulesCount: 1,
          activeTaxRulesCount: 1,
          missingPricePlansCount: 0,
          missingPriceProductsCount: 0,
          missingPriceServicesCount: 0,
          bundlesExpiringSoonCount: 0,
          promotionsExpiringSoonCount: 0,
        }),
      });
      return;
    }

    if (pathname.endsWith('/commercial/catalog') && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [], meta: { total: 0 } }),
      });
      return;
    }

    if (pathname.endsWith('/taxation/definitions') && method === 'GET') {
      await assertTenantHeader(route);
      expect(method).toBe('GET');
      expect(route.request().url()).toContain('/taxation/definitions');
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: [
            {
              id: 'tax-def-iva-19',
              code: 'IVA_19',
              name: 'IVA general',
              category: 'VAT',
              jurisdictionLevel: 'NATIONAL',
              baseRate: 19,
              treatment: 'STANDARD',
              context: 'BOTH',
              isActive: true,
              isSystemPreset: true,
              notes: null,
            },
          ],
        }),
      });
      return;
    }

    if (pathname.endsWith('/taxation/tax-rules') && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: [
            {
              id: 'tax-rule-1',
              taxType: 'IVA',
              ratePercentage: 19,
              customerSegment: 'RESIDENTIAL',
              stratumFrom: 1,
              stratumTo: 6,
            },
          ],
        }),
      });
      return;
    }

    if (pathname.endsWith('/taxation/tax-rule-applications') && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: [
            {
              id: 'tax-app-1',
              taxRuleId: 'tax-rule-1',
              taxDefinitionId: 'tax-def-iva-19',
              treatment: 'STANDARD',
              rateOverride: null,
              priority: 10,
              isActive: true,
            },
          ],
        }),
      });
      return;
    }

    if (pathname.endsWith('/taxation/tax/simulate') && method === 'POST') {
      await assertTenantHeader(route);
      expect(method).toBe('POST');
      expect(route.request().url()).toContain('/taxation/tax/simulate');
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            applications: [
              {
                taxDefinitionId: 'tax-def-iva-19',
                treatment: 'STANDARD',
                effectiveRate: 19,
                ruleId: 'tax-rule-1',
                priorityMatched: 10,
              },
            ],
          },
        }),
      });
      return;
    }

    await route.fulfill({
      status: 404,
      contentType: 'application/json',
      body: JSON.stringify({ code: 'E2E_UNMOCKED', message: route.request().url() }),
    });
  });
}

/** Las pantallas de reglas se recorren por las pestañas del marco de Configuración (spec §16.1). */
const frameTabs = (page: Page) =>
  page.getByRole('navigation', { name: 'Secciones de Facturación e impuestos', exact: true });

async function openRulesTab(
  page: Page,
  tab: 'tax-catalog' | 'tax-rules-app' | 'tax-simulator' = 'tax-catalog',
) {
  const query = tab === 'tax-catalog' ? '' : `?tab=${tab}`;
  await page.goto(`/dashboard/settings/rules${query}`);
  await page.waitForLoadState('networkidle');
}

test.describe('Portal tributario — simulador', () => {
  test.beforeEach(async ({ page }) => {
    await setupTaxMocks(page);
    await setAuthSession(page);
  });

  test('simulador tributario muestra resultado para segmento RESIDENTIAL', async ({ page }) => {
    await openRulesTab(page, 'tax-simulator');

    await expect(page.getByRole('heading', { level: 1, name: 'Simulador' })).toBeVisible();
    await page.getByLabel('Estrato').fill('2');
    await page.getByRole('button', { name: 'Simular' }).click();

    await expect(page.getByText(/Resultado —/i)).toBeVisible();
    await expect(page.getByText('Regla ganadora', { exact: true })).toBeVisible();
    await expect(page.getByText(/IVA general \(IVA_19\)/i)).toBeVisible();
  });

  test('catálogo de impuestos muestra presets SYSTEM', async ({ page }) => {
    await openRulesTab(page);

    await expect(frameTabs(page).locator('[aria-current="page"]')).toHaveAccessibleName(
      'Impuestos',
    );
    await expect(page.getByRole('tablist')).toHaveCount(0);
    // DataList del DS (§3.15): tabla y tarjetas conviven en el DOM; se cuenta la copia visible.
    await expect(page.getByText('IVA general').filter({ visible: true })).toBeVisible();
    await expect(page.getByText('19,00%', { exact: true }).filter({ visible: true })).toBeVisible();
  });

  test('reglas de aplicación carga sin error', async ({ page }) => {
    await openRulesTab(page);
    await frameTabs(page)
      .getByRole('link', { name: 'Aplicación de impuestos', exact: true })
      .click();

    await expect(page).toHaveURL(/\/dashboard\/settings\/rules\?tab=tax-rules-app$/);
    await expect(frameTabs(page).locator('[aria-current="page"]')).toHaveAccessibleName(
      'Aplicación de impuestos',
    );
    await expect(
      page.getByText('IVA · 19,00% · Estratos 1–6 · Residencial').filter({ visible: true }),
    ).toBeVisible();
    await expect(
      page.getByText('IVA general', { exact: true }).filter({ visible: true }),
    ).toBeVisible();
  });

  // R3 de `DataList` (§3.15, ola 5, M5): una sola vista expuesta a 1280 y a 390 px, sin nombres duplicados.
  test('impuestos: tabla o tarjetas según el ancho de la columna, sin duplicados', async ({
    page,
  }) => {
    await openRulesTab(page);
    await expect(page.getByText('IVA general').filter({ visible: true })).toBeVisible();
    await expectDataListSingleCopy(page, {
      table: 'Definiciones tributarias',
      list: 'Definiciones tributarias',
      sample: 'IVA general',
      views: [
        { width: 1680, table: true },
        { width: 1280, table: true },
        { width: 1024, table: false },
        { width: 390, table: false },
      ],
    });
  });

  test('aplicación de impuestos: tabla o tarjetas según el ancho de la columna, sin duplicados', async ({
    page,
  }) => {
    await openRulesTab(page, 'tax-rules-app');
    await expect(
      page.getByText('IVA · 19,00% · Estratos 1–6 · Residencial').filter({ visible: true }),
    ).toBeVisible();
    await expectDataListSingleCopy(page, {
      table: 'Vinculaciones de impuestos',
      list: 'Vinculaciones de impuestos',
      sample: 'Residencial',
      views: [
        { width: 1440, table: true },
        { width: 1280, table: true },
        { width: 1024, table: false },
        { width: 390, table: false },
      ],
    });
  });

  test('compatibilidad: tabla o tarjetas según el ancho de la columna, sin duplicados', async ({
    page,
  }) => {
    await page.goto('/dashboard/settings/rules?tab=compatibility');
    await expect(page.getByText('Router origen R3').filter({ visible: true })).toBeVisible();
    await expectDataListSingleCopy(page, {
      table: 'Reglas de reemplazo',
      list: 'Reglas de reemplazo',
      sample: 'Router origen R3',
      views: [
        { width: 1440, table: true },
        { width: 1280, table: true },
        { width: 1024, table: false },
        { width: 390, table: false },
      ],
    });
  });

  test('combos: la tabla a 1280 px y las tarjetas a 390 px, sin duplicados', async ({ page }) => {
    await page.goto('/dashboard/commercial?tab=bundles');
    await expect(page.getByText('Combo Hogar R3').filter({ visible: true })).toBeVisible();
    await expectDataListSingleCopy(page, {
      table: 'Combos del catálogo',
      list: 'Combos del catálogo',
      sample: 'Combo Hogar R3',
    });
  });

  test('promociones: la tabla a 1280 px y las tarjetas a 390 px, sin duplicados', async ({
    page,
  }) => {
    await page.goto('/dashboard/commercial?tab=promotions');
    await expect(page.getByText('Promoción Verano R3').filter({ visible: true })).toBeVisible();
    await expectDataListSingleCopy(page, {
      table: 'Promociones del catálogo',
      list: 'Promociones del catálogo',
      sample: 'Promoción Verano R3',
    });
  });
});
