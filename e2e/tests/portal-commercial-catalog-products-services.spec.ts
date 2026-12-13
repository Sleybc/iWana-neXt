import { expect, test } from '@playwright/test';
import {
  COMMERCIAL_TAX_ADMIN_PERMISSIONS,
  mockEffectivePermissions,
} from './helpers/effective-permissions';
import { expectDataListSingleCopy, expectTouchTargets } from './helpers/datalist-r3';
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

type CatalogItem = {
  id: string;
  type: 'PRODUCT' | 'SERVICE';
  name: string;
  description: string | null;
  taxClassificationId: string | null;
  retentionApplicable: boolean;
  isActive: boolean;
  category?: string;
  isLoan?: boolean;
  requiresInventory?: boolean;
  chargeType?: 'ONE_TIME' | 'ON_DEMAND' | 'RECURRING';
  currentPrice?: string;
  installationFee?: string;
};

async function setAuthSession(page: import('@playwright/test').Page) {
  await seedPortalSession(page, { token: MOCK_ACCESS_TOKEN, tenantSlug: MOCK_TENANT_SLUG });
  await mockEffectivePermissions(page, {
    userId: 'user-uuid-admin-test',
    role: 'ADMIN',
    effectivePermissions: COMMERCIAL_TAX_ADMIN_PERMISSIONS,
  });
}

async function setupCommercialMocks(page: import('@playwright/test').Page) {
  const products: CatalogItem[] = [
    {
      id: 'prod-router',
      type: 'PRODUCT',
      name: 'Router WiFi 6',
      description: 'Router principal para hogar',
      taxClassificationId: null,
      retentionApplicable: false,
      isActive: true,
      category: 'CPE',
      isLoan: true,
      requiresInventory: true,
    },
  ];

  const services: CatalogItem[] = [
    {
      id: 'srv-ip-publica',
      type: 'SERVICE',
      name: 'IP publica fija',
      description: 'Direccion IPv4 publica dedicada',
      taxClassificationId: null,
      retentionApplicable: false,
      isActive: true,
      chargeType: 'RECURRING',
      currentPrice: '25000.00',
      installationFee: '10000.00',
    },
  ];

  const capturedPriceUpdates: string[] = [];
  const capturedCatalogTypes: string[] = [];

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

    if (pathname.endsWith('/auth/login') && method === 'POST') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: { accessToken: MOCK_ACCESS_TOKEN } }),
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

    if (pathname.endsWith('/commercial/dashboard/summary') && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          plansCount: 1,
          activePlansCount: 1,
          productsCount: 1,
          activeProductsCount: 1,
          servicesCount: 1,
          activeServicesCount: 1,
          bundlesCount: 0,
          activeBundlesCount: 0,
          promotionsCount: 0,
          activePromotionsCount: 0,
          compatibilityRulesCount: 0,
          activeCompatibilityRulesCount: 0,
          taxRulesCount: 0,
          activeTaxRulesCount: 0,
          attentionItems: [],
          recentChanges: [],
        }),
      });
      return;
    }

    if (pathname.endsWith('/commercial/catalog') && method === 'GET') {
      await assertTenantHeader(route);
      expect(method).toBe('GET');
      const type = url.searchParams.get('type');
      capturedCatalogTypes.push(type ?? 'UNKNOWN');

      if (type === 'PLAN') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: [
              {
                id: 'plan-fibra-500',
                type: 'PLAN',
                name: 'Plan Fibra 500',
                description: 'Plan residencial de referencia',
                taxClassificationId: null,
                retentionApplicable: false,
                isActive: true,
                technology: 'FTTH',
                installationRule: 'ON_DEMAND',
                downloadSpeedMbps: 500,
                uploadSpeedMbps: 500,
                currentPrice: '109900.00',
                installationFee: '0.00',
              },
            ],
            meta: { total: 1 },
          }),
        });
        return;
      }

      if (type === 'PRODUCT') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: products, meta: { total: products.length } }),
        });
        return;
      }

      if (type === 'SERVICE') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: services, meta: { total: services.length } }),
        });
        return;
      }
    }

    if (pathname.endsWith('/commercial/catalog/services') && method === 'POST') {
      await assertTenantHeader(route);
      expect(method).toBe('POST');
      const body = JSON.parse(route.request().postData() ?? '{}') as {
        name: string;
        description?: string;
        chargeType: 'ONE_TIME' | 'ON_DEMAND' | 'RECURRING';
      };
      expect(body).toHaveProperty('name');
      expect(body).toHaveProperty('chargeType');

      const createdId = 'srv-prioritario';

      services.push({
        id: createdId,
        type: 'SERVICE',
        name: body.name,
        description: body.description ?? null,
        taxClassificationId: null,
        retentionApplicable: false,
        isActive: true,
        chargeType: body.chargeType,
        currentPrice: '0.00',
        installationFee: '0.00',
      });

      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({ data: { id: createdId } }),
      });
      return;
    }

    if (pathname.match(/\/commercial\/catalog\/[^/]+\/prices$/) && method === 'POST') {
      const serviceId = pathname.split('/').at(-2);
      const body = JSON.parse(route.request().postData() ?? '{}') as {
        basePrice: string;
        installationFee: string;
      };

      const target = services.find((service) => service.id === serviceId);
      if (target) {
        target.currentPrice = body.basePrice;
        target.installationFee = body.installationFee;
      }

      capturedPriceUpdates.push(serviceId ?? 'unknown');

      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({ data: { ok: true } }),
      });
      return;
    }

    await route.fulfill({
      status: 404,
      contentType: 'application/json',
      body: JSON.stringify({ code: 'E2E_UNMOCKED', message: route.request().url() }),
    });
  });

  return {
    getCapturedPriceUpdates: () => capturedPriceUpdates,
    getCapturedCatalogTypes: () => capturedCatalogTypes,
  };
}

test.describe('Portal Comercial - Catalogo de productos y servicios', () => {
  test('permite navegar productos/servicios y crear servicio con precio vigente', async ({
    page,
  }) => {
    const mocks = await setupCommercialMocks(page);
    await setAuthSession(page);

    await page.goto('/dashboard/commercial');
    await page.waitForLoadState('networkidle');

    await expect(
      page.getByRole('heading', { name: 'Comercial', exact: true }).first(),
    ).toBeVisible();

    await page.getByRole('button', { name: 'Productos', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Productos', exact: true })).toHaveAttribute(
      'aria-current',
      'page',
    );
    // DataList (§3.15): la copia móvil queda en `display:none` pero `getByText` la cuenta; se pide la visible.
    await expect(page.getByText('Router WiFi 6').filter({ visible: true })).toBeVisible();

    await page.getByRole('button', { name: 'Servicios', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Servicios', exact: true })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect.poll(() => mocks.getCapturedCatalogTypes()).toContain('SERVICE');
    await expect(page.getByText('IP publica fija').filter({ visible: true })).toBeVisible();
    await expect(page.getByText(/25\.000/).filter({ visible: true })).toBeVisible();

    await page.getByRole('button', { name: 'Agregar servicio' }).click();

    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Nombre').fill('Visita tecnica prioritaria');
    await dialog.getByRole('combobox', { name: 'Tipo de cobro' }).click();
    await page.getByRole('option', { name: 'Bajo demanda' }).click();
    await dialog.getByRole('combobox', { name: 'Concepto de cobro' }).click();
    await page
      .getByRole('option', { name: /Servicio independiente \(mantenimiento, soporte o IP fija\)/ })
      .click();
    await dialog.getByLabel('Precio base (COP)').fill('45000');
    await dialog.getByLabel('Cargo de instalación (COP)').fill('5000');
    await dialog.getByRole('button', { name: 'Guardar' }).click();

    await expect(
      page.getByText('Visita tecnica prioritaria').filter({ visible: true }),
    ).toBeVisible();
    await expect(page.getByText(/45\.000/).filter({ visible: true })).toBeVisible();
    expect(mocks.getCapturedPriceUpdates()).toContain('srv-prioritario');
  });

  test('el buscador de productos conserva foco y texto al escribir con pausas', async ({
    page,
  }) => {
    await setupCommercialMocks(page);
    await setAuthSession(page);
    // La búsqueda tarda: el bloque de filtros no debe desmontarse mientras la lista recarga.
    await page.route(/\/commercial\/catalog\?(?=.*type=PRODUCT)(?=.*name=)/, async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 600));
      await route.fallback();
    });

    await page.goto('/dashboard/commercial?tab=products');
    const search = page.getByLabel('Buscar producto');
    await expect(search).toBeVisible();

    const searchRequest = page.waitForRequest(/name=ant/);
    await search.pressSequentially('ant');
    // El debounce dispara la recarga, que la ruta demora: aquí la lista está cargando.
    await searchRequest;
    await expect(page).toHaveURL(/q=ant/);
    await expect(search).toBeFocused();
    await expect(search).toHaveValue('ant');

    await page.keyboard.type('ena');
    await expect(search).toHaveValue('antena');
    await expect(search).toBeFocused();
  });

  test('si la búsqueda de productos falla, los filtros siguen montados y Reintentar recupera la lista', async ({
    page,
  }) => {
    await setupCommercialMocks(page);
    await setAuthSession(page);
    // La ruta se registra después de los mocks, así que tiene prioridad: falla solo la búsqueda.
    let failSearch = true;
    await page.route(/\/commercial\/catalog\?(?=.*type=PRODUCT)(?=.*name=)/, async (route) => {
      if (!failSearch) return route.fallback();
      await route.fulfill({ status: 500, contentType: 'application/json', body: '{}' });
    });

    await page.goto('/dashboard/commercial?tab=products');
    const search = page.getByLabel('Buscar producto');
    await expect(search).toBeVisible();

    await search.pressSequentially('ant');
    const alert = page.getByText('No fue posible cargar productos adicionales');
    await expect(alert).toBeVisible();
    await expect(search).toBeFocused();
    await expect(search).toHaveValue('ant');

    failSearch = false;
    const retryRequest = page.waitForRequest(/name=ant/);
    await page.getByRole('button', { name: 'Reintentar' }).click();
    await retryRequest;
    await expect(alert).toBeHidden();
    await expect(search).toHaveValue('ant');
  });

  // `ListToolbar` confirma la búsqueda al perder el foco y ya no la emite al desmontarse: un `replace`
  // tardío con la ruta vieja revertía la navegación (probado en jsdom con un router simulado). Estas dos
  // pruebas lo comprueban con Next real. El reloj de la página se congela para que el clic ocurra
  // siempre antes de los 200 ms del debounce, sin depender de la velocidad de la máquina.
  test('buscar y cambiar de pestaña antes de 200 ms deja la pestaña de destino en la URL', async ({
    page,
  }) => {
    await setupCommercialMocks(page);
    await setAuthSession(page);
    await page.clock.install();

    await page.goto('/dashboard/commercial?tab=products');
    const search = page.getByLabel('Buscar producto');
    await expect(search).toBeVisible();

    await page.clock.pauseAt(new Date(Date.now() + 60_000));
    await search.pressSequentially('ant');
    await expect(search).toHaveValue('ant');
    await page.getByRole('button', { name: 'Servicios', exact: true }).click();

    await expect(page).toHaveURL(/tab=services/);
    // Se deja correr la ventana del debounce: un `replace` tardío con la ruta vieja habría vuelto a Productos.
    await page.clock.runFor(1_000);
    await expect(page).toHaveURL(/tab=services/);
    await expect(page).not.toHaveURL(/tab=products/);
    await expect(page.getByRole('button', { name: 'Servicios', exact: true })).toHaveAttribute(
      'aria-current',
      'page',
    );
  });

  test('buscar y entrar a otra ruta del menú lateral antes de 200 ms deja la ruta de destino', async ({
    page,
  }) => {
    await setupCommercialMocks(page);
    await setAuthSession(page);
    await page.clock.install();

    await page.goto('/dashboard/commercial?tab=products');
    const search = page.getByLabel('Buscar producto');
    await expect(search).toBeVisible();

    await page.clock.pauseAt(new Date(Date.now() + 60_000));
    await search.pressSequentially('ant');
    await expect(search).toHaveValue('ant');
    await page.locator('#sidebar').getByRole('link', { name: 'Inicio', exact: true }).click();

    await expect(page).toHaveURL(/\/dashboard$/);
    await page.clock.runFor(1_000);
    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(page).not.toHaveURL(/commercial/);
  });

  // R3 de `DataList` (§3.15, ola 5): una sola vista expuesta a 1280 y a 390 px, sin nombres duplicados.
  test('productos y servicios: la tabla a 1280 px y las tarjetas a 390 px, sin duplicados', async ({
    page,
  }) => {
    await setupCommercialMocks(page);
    await setAuthSession(page);

    await page.goto('/dashboard/commercial?tab=products');
    await expect(page.getByLabel('Buscar producto')).toBeVisible();
    await expectDataListSingleCopy(page, {
      table: 'Productos del catálogo',
      list: 'Productos del catálogo',
      sample: 'Router WiFi 6',
    });

    await page.goto('/dashboard/commercial?tab=services');
    await expectDataListSingleCopy(page, {
      table: 'Servicios del catálogo',
      list: 'Servicios del catálogo',
      sample: 'IP publica fija',
    });
  });

  test.describe('puntero táctil', () => {
    test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

    test('productos: los controles de la lista miden al menos 44 px', async ({ page }) => {
      await setupCommercialMocks(page);
      await setAuthSession(page);

      await page.goto('/dashboard/commercial?tab=products');
      const list = page.getByRole('list', { name: 'Productos del catálogo' });
      await expect(list).toBeVisible();
      await expectTouchTargets(list);
    });
  });
});
