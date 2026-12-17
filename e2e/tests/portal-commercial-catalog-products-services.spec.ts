import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  COMMERCIAL_TAX_ADMIN_PERMISSIONS,
  mockEffectivePermissions,
} from './helpers/effective-permissions';
import { COMPANY_TIME_ZONE, companyInstantAt, mockCompanyZone } from './helpers/company-time';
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
          missingPricePlansCount: 0,
          missingPriceProductsCount: 0,
          missingPriceServicesCount: 0,
          bundlesExpiringSoonCount: 0,
          promotionsExpiringSoonCount: 0,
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

    // `/dashboard/commercial` sin `tab` abre el tablero: Planes es `?tab=plans` explícito.
    await page.goto('/dashboard/commercial?tab=plans');
    await page.waitForLoadState('networkidle');

    // Un solo h1 «Catálogo comercial» (antes «Comercial») en todas las secciones.
    await expect(page.getByRole('heading', { level: 1, name: 'Catálogo comercial' })).toBeVisible();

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

    // Crear usa el mismo panel lateral que editar: su envío se llama «Crear servicio» (antes «Guardar»).
    const dialog = page.getByRole('dialog', { name: 'Crear servicio' });
    await dialog.getByLabel('Nombre').fill('Visita tecnica prioritaria');
    await dialog.getByRole('combobox', { name: 'Tipo de cobro' }).click();
    await page.getByRole('option', { name: 'Bajo demanda' }).click();
    await dialog.getByRole('combobox', { name: 'Concepto de cobro' }).click();
    await page
      .getByRole('option', { name: /Servicio independiente \(mantenimiento, soporte o IP fija\)/ })
      .click();
    await dialog.getByLabel('Precio base (COP)').fill('45000');
    await dialog.getByLabel('Cargo de instalación (COP)').fill('5000');
    // CA 8: las opciones de IVA no escriben ninguna tarifa.
    await dialog.getByRole('combobox', { name: 'IVA del servicio' }).click();
    await expect(page.getByRole('option', { name: 'General', exact: true })).toBeVisible();
    await expect(page.getByRole('option', { name: 'Exento', exact: true })).toBeVisible();
    await expect(page.getByRole('option', { name: 'Excluido', exact: true })).toBeVisible();
    await expect(page.getByRole('option', { name: /%/ })).toHaveCount(0);
    await page.getByRole('option', { name: 'General', exact: true }).click();
    await dialog.getByRole('button', { name: 'Crear servicio', exact: true }).click();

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

// —— Planes: desactivar, activar, cambiar el precio e historial (CA 1, 3, 4, 13 y 15) ————————

const PLAN_ID = 'plan-fibra-500';
const PLAN_NAME = 'Plan Fibra 500';

/** Texto con espacios (también el no separable de «$ 119.900») como `\s`, para `toContainText`. */
function asText(text: string): RegExp {
  return new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s'));
}

const CONTRACTS_LEAD = 'Quedará inactivo y no se podrá elegir en contratos nuevos.';
const REACTIVATE = 'Puedes volver a activarlo cuando quieras.';
const NEW_PRICE_TAIL = 'aplica a contratos nuevos desde hoy.';

/**
 * Cuerpos exactos del contrato §3.40 «Ola 3» por conteo de contratos activos (`null`: la lectura
 * falló). Precio nuevo fijo: $ 119.900.
 */
const CONTRACT_CASES = [
  {
    label: '12 contratos activos',
    contracts: 12,
    deactivate: `${CONTRACTS_LEAD} Hoy 12 contratos activos lo tienen y seguirán facturando igual. ${REACTIVATE}`,
    price: `12 contratos activos tienen este plan y conservan el precio pactado. El precio nuevo, $ 119.900, ${NEW_PRICE_TAIL} El precio de un contrato activo solo cambia con un cambio de plan.`,
  },
  {
    label: '1 contrato activo',
    contracts: 1,
    deactivate: `${CONTRACTS_LEAD} Hoy 1 contrato activo lo tiene y seguirá facturando igual. ${REACTIVATE}`,
    price: `1 contrato activo tiene este plan y conserva el precio pactado. El precio nuevo, $ 119.900, ${NEW_PRICE_TAIL} El precio de ese contrato solo cambia con un cambio de plan.`,
  },
  {
    label: 'ningún contrato activo',
    contracts: 0,
    deactivate: `${CONTRACTS_LEAD} Hoy ningún contrato activo lo tiene. ${REACTIVATE}`,
    price: null,
  },
  {
    label: 'conteo no disponible',
    contracts: null,
    deactivate: `${CONTRACTS_LEAD} No pudimos contar los contratos activos que lo tienen; seguirán facturando igual. ${REACTIVATE}`,
    price: `No pudimos contar los contratos activos de este plan. Los contratos activos conservan el precio pactado. El precio nuevo, $ 119.900, ${NEW_PRICE_TAIL}`,
  },
] as const;

/**
 * Plan con estado en memoria sobre el doble genérico: listado, relectura con
 * `activeContractsCount`, PATCH de estado, POST de precio e historial por segmento. Con
 * `contracts: null` el listado lo trae nulo y la relectura falla (500): el aviso dice «sin conteo».
 * Se registra DESPUÉS de `setupCommercialMocks`: Playwright atiende primero la última ruta.
 */
async function setupPlanMocks(
  page: Page,
  options: { contracts: number | null; inactive?: boolean },
) {
  const state = { isActive: !options.inactive, price: 109900 };
  const patches: Array<Record<string, unknown>> = [];
  const priceWrites: Array<Record<string, unknown>> = [];
  const reads = { detail: 0, history: 0 };
  const history = [
    {
      id: 'price-2',
      itemId: PLAN_ID,
      customerSegment: 'RESIDENTIAL',
      basePrice: '99900.00',
      installationFee: '50000.00',
      validFrom: companyInstantAt(-200, 0, 0),
      validTo: companyInstantAt(-20, 0, 0),
      isCurrent: false,
    },
    {
      id: 'price-1',
      itemId: PLAN_ID,
      customerSegment: 'RESIDENTIAL',
      basePrice: '109900.00',
      installationFee: '0.00',
      validFrom: companyInstantAt(-20, 0, 0),
      validTo: null,
      isCurrent: true,
    },
    // Otro segmento: el portal no lo maneja y el historial no debe mostrarlo.
    {
      id: 'price-corp',
      itemId: PLAN_ID,
      customerSegment: 'CORPORATE',
      basePrice: '250000.00',
      installationFee: '0.00',
      validFrom: companyInstantAt(-20, 0, 0),
      validTo: null,
      isCurrent: true,
    },
  ];
  const plan = () => ({
    id: PLAN_ID,
    type: 'PLAN',
    name: PLAN_NAME,
    description: 'Plan residencial de referencia',
    taxClassificationId: null,
    retentionApplicable: false,
    isActive: state.isActive,
    technology: 'GPON',
    installationRule: 'ON_DEMAND',
    downloadSpeedMbps: 500,
    uploadSpeedMbps: 500,
    currentPrice: state.price.toFixed(2),
    installationFee: '0.00',
    activeContractsCount: options.contracts,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  });
  const json = (body: unknown, status = 200) => ({
    status,
    contentType: 'application/json',
    body: JSON.stringify(body),
  });

  await page.route('**/api/v1/commercial/catalog**', async (route) => {
    const request = route.request();
    const method = request.method();
    const url = new URL(request.url());
    const pathname = url.pathname;

    if (
      method === 'GET' &&
      pathname.endsWith('/commercial/catalog') &&
      url.searchParams.get('type') === 'PLAN'
    ) {
      return route.fulfill(json({ data: [plan()], meta: { total: 1 } }));
    }
    if (pathname.endsWith(`/commercial/catalog/${PLAN_ID}/prices`)) {
      if (method === 'GET') {
        reads.history += 1;
        return route.fulfill(json({ data: history }));
      }
      if (method === 'POST') {
        const body = request.postDataJSON() as Record<string, string>;
        priceWrites.push(body);
        state.price = Number(body['basePrice']);
        const current = history.find(
          (entry) => entry.customerSegment === 'RESIDENTIAL' && entry.isCurrent,
        );
        if (current) {
          current.isCurrent = false;
          current.validTo = companyInstantAt(0, 0, 0);
        }
        history.push({
          id: 'price-3',
          itemId: PLAN_ID,
          customerSegment: 'RESIDENTIAL',
          basePrice: body['basePrice']!,
          installationFee: body['installationFee']!,
          validFrom: companyInstantAt(0, 0, 0),
          validTo: null,
          isCurrent: true,
        });
        return route.fulfill(json({ data: { ok: true } }, 201));
      }
    }
    if (pathname.endsWith(`/commercial/catalog/${PLAN_ID}`)) {
      if (method === 'GET') {
        reads.detail += 1;
        return options.contracts === null
          ? route.fulfill(json({ code: 'E2E_DETAIL_FAILS', message: 'sin conteo' }, 500))
          : route.fulfill(json({ data: plan() }));
      }
      if (method === 'PATCH') {
        const body = request.postDataJSON() as Record<string, unknown>;
        patches.push(body);
        if (typeof body['isActive'] === 'boolean') state.isActive = body['isActive'];
        return route.fulfill(json({ data: plan() }));
      }
    }
    return route.fallback();
  });

  return { patches, priceWrites, reads };
}

async function openPlanPeek(page: Page, linkName = `Abrir el plan ${PLAN_NAME}`) {
  const link = page.getByRole('button', { name: linkName });
  await expect(link).toBeVisible();
  await link.click();
  const peek = page.getByRole('dialog', { name: PLAN_NAME });
  await expect(peek).toBeVisible();
  return { link, peek };
}

async function startPlanSession(
  page: Page,
  options: { contracts: number | null; permissions?: readonly string[]; inactive?: boolean },
) {
  await setupCommercialMocks(page);
  await setAuthSession(page);
  if (options.permissions) {
    await mockEffectivePermissions(page, {
      userId: 'user-uuid-admin-test',
      role: 'ADMIN',
      effectivePermissions: options.permissions,
    });
  }
  const mocks = await setupPlanMocks(page, {
    contracts: options.contracts,
    ...(options.inactive ? { inactive: true } : {}),
  });
  await mockCompanyZone(page, COMPANY_TIME_ZONE);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/dashboard/commercial?tab=plans');
  return mocks;
}

test.describe('Planes: estado, precio e historial desde el panel', () => {
  test('desactivar pide confirmar con el conteo del servidor, activar no, y los focos vuelven a su disparador', async ({
    page,
  }) => {
    const { patches, reads } = await startPlanSession(page, { contracts: 12 });

    // El listado trae la columna «Contratos activos» y ningún «Eliminar»; sin insignia «N activos».
    const row = page.getByRole('row', { name: new RegExp(PLAN_NAME) });
    await expect(row).toContainText('12');
    await expect(row).toContainText('Activo');
    await expect(page.getByText(/^\d+ activos?$/)).toHaveCount(0);
    await expect(page.getByText(/eliminar|irreversible/i)).toHaveCount(0);

    const { link, peek } = await openPlanPeek(page);
    const toggle = peek.getByRole('button', { name: 'Desactivar', exact: true });
    await toggle.click();

    // La pantalla relee el plan antes de avisar y el cuerpo usa el conteo recibido.
    const confirm = page.getByRole('alertdialog', { name: `¿Desactivar el plan «${PLAN_NAME}»?` });
    await expect(confirm).toBeVisible();
    expect(reads.detail).toBeGreaterThan(0);
    await expect(confirm).toContainText(asText(CONTRACT_CASES[0].deactivate));
    await expect(confirm.getByRole('button', { name: 'Cancelar' })).toBeFocused();

    // Cancelar con Escape: no se envía nada y el foco vuelve al botón de estado.
    await page.keyboard.press('Escape');
    await expect(confirm).toHaveCount(0);
    await expect(toggle).toBeFocused();
    expect(patches).toEqual([]);

    // Confirmar: PATCH `isActive:false`; el mismo botón de estado queda con el foco como «Activar».
    await toggle.click();
    await confirm.getByRole('button', { name: 'Desactivar plan' }).click();
    await expect(confirm).toHaveCount(0);
    expect(patches).toEqual([{ isActive: false }]);
    await expect(
      page.getByText(`Plan desactivado: ${PLAN_NAME}. Se puede volver a activar.`),
    ).toBeVisible();
    const activate = peek.getByRole('button', { name: 'Activar', exact: true });
    await expect(activate).toBeVisible();
    await expect(activate).toBeFocused();

    // Activar es inmediato, sin confirmación.
    await activate.click();
    await expect(page.getByRole('alertdialog')).toHaveCount(0);
    await expect.poll(() => patches.length).toBe(2);
    expect(patches[1]).toEqual({ isActive: true });
    await expect(page.getByText(`Plan activado: ${PLAN_NAME}.`)).toBeVisible();
    await expect(peek.getByRole('button', { name: 'Desactivar', exact: true })).toBeVisible();

    // Cerrar el panel devuelve el foco al nombre de la fila que lo abrió.
    await peek.getByRole('button', { name: 'Cerrar', exact: true }).click();
    await expect(peek).toHaveCount(0);
    await expect(link).toBeFocused();
  });

  for (const scenario of CONTRACT_CASES) {
    test(`el aviso de «Desactivar plan» con ${scenario.label} dice lo del contrato y no bloquea`, async ({
      page,
    }) => {
      const { patches } = await startPlanSession(page, { contracts: scenario.contracts });
      if (scenario.contracts === null) {
        // Nunca un cero inventado: el listado y el panel dicen «Sin dato».
        await expect(page.getByRole('row', { name: new RegExp(PLAN_NAME) })).toContainText(
          'Sin dato',
        );
      }

      const { peek } = await openPlanPeek(page);
      await peek.getByRole('button', { name: 'Desactivar', exact: true }).click();
      const confirm = page.getByRole('alertdialog', {
        name: `¿Desactivar el plan «${PLAN_NAME}»?`,
      });
      await expect(confirm).toContainText(asText(scenario.deactivate));
      await confirm.getByRole('button', { name: 'Cancelar' }).click();
      expect(patches).toEqual([]);
    });
  }

  for (const scenario of CONTRACT_CASES) {
    test(`cambiar el precio con ${scenario.label}: ${scenario.price ? 'aviso del servidor' : 'se guarda directo'}`, async ({
      page,
    }) => {
      const { priceWrites, reads } = await startPlanSession(page, {
        contracts: scenario.contracts,
      });
      const { peek } = await openPlanPeek(page);
      const changePrice = peek.getByRole('button', { name: 'Cambiar precio' });
      await changePrice.click();

      const dialog = page.getByRole('dialog', { name: 'Cambiar el precio del plan' });
      await expect(dialog).toContainText(asText('Precio vigente: $ 109.900'));
      const field = dialog.getByLabel('Precio nuevo en pesos colombianos');
      await expect(field).toBeFocused();
      const save = dialog.getByRole('button', { name: 'Guardar precio' });

      // Un precio igual al vigente se rechaza en el campo y no llega a la red.
      await field.fill('109900');
      await save.click();
      await expect(dialog).toContainText('El precio nuevo debe ser distinto del vigente.');
      expect(priceWrites).toEqual([]);

      await field.fill('119900');
      await save.click();

      if (scenario.price) {
        const notice = page.getByRole('alertdialog', {
          name: `¿Aplicar el precio nuevo del plan «${PLAN_NAME}»?`,
        });
        await expect(notice).toBeVisible();
        expect(reads.detail).toBeGreaterThan(0);
        await expect(notice).toContainText(asText(scenario.price));
        await expect(notice.getByRole('button', { name: 'Volver' })).toBeFocused();
        expect(priceWrites).toEqual([]);

        // «Volver» no guarda y devuelve el foco a «Guardar precio».
        await notice.getByRole('button', { name: 'Volver' }).click();
        await expect(notice).toHaveCount(0);
        await expect(save).toBeFocused();
        expect(priceWrites).toEqual([]);

        await save.click();
        await notice.getByRole('button', { name: 'Aplicar el precio nuevo' }).click();
      }

      await expect(dialog).toHaveCount(0);
      expect(priceWrites).toEqual([
        { customerSegment: 'RESIDENTIAL', basePrice: '119900.00', installationFee: '0.00' },
      ]);
      await expect(
        page.getByText(asText(`Precio actualizado: ${PLAN_NAME} cuesta $ 119.900 desde hoy.`)),
      ).toBeVisible();
      await expect(peek).toContainText(asText('$ 119.900'));
      await expect(changePrice).toBeFocused();
    });
  }

  test('con `commercial.prices.read` el historial muestra solo el segmento residencial y un único «Vigente»', async ({
    page,
  }) => {
    const { reads } = await startPlanSession(page, { contracts: 12 });
    const { peek } = await openPlanPeek(page);

    await expect(peek.getByRole('heading', { name: 'Historial de precios' })).toBeVisible();
    await expect(peek.getByText('Precios del segmento residencial.')).toBeVisible();
    const history = peek.getByRole('table', { name: `Historial de precios de ${PLAN_NAME}` });
    await expect(history).toBeVisible();
    // Solo los planes llevan «Instalación»; el segmento corporativo no se muestra.
    await expect(history.getByRole('columnheader', { name: 'Instalación' })).toBeVisible();
    await expect(history.getByRole('row')).toHaveCount(3);
    await expect(history).not.toContainText(asText('$ 250.000'));
    await expect(history.getByRole('cell', { name: 'Vigente', exact: true })).toHaveCount(1);
    await expect(history).toContainText('Sin cargo');
    // Las fechas de precio salen como «26 nov 2026» (`d mmm aaaa`), no como 26/11/2026.
    await expect(peek).toContainText(/Vigente desde el \d{1,2} [a-z]{3} \d{4}/);
    await expect(
      history.getByRole('cell').filter({ hasText: /^\d{1,2} [a-z]{3} \d{4}$/ }),
    ).toHaveCount(3);
    await expect(history).not.toContainText(/\d{1,2}\/\d{1,2}\/\d{4}/);
    expect(reads.history).toBeGreaterThan(0);
  });

  test('sin `commercial.prices.read` el historial no se pinta ni se pide', async ({ page }) => {
    const { reads } = await startPlanSession(page, {
      contracts: 12,
      permissions: [
        'commercial.catalog.read',
        'commercial.catalog.manage',
        'commercial.pricing.manage',
      ],
    });
    const { peek } = await openPlanPeek(page);

    await expect(peek.getByRole('button', { name: 'Cambiar precio' })).toBeVisible();
    await expect(peek.getByRole('heading', { name: 'Historial de precios' })).toHaveCount(0);
    await page.waitForLoadState('networkidle');
    expect(reads.history).toBe(0);
  });

  test('con solo `commercial.prices.read` el panel es de solo lectura y conserva el historial', async ({
    page,
  }) => {
    const { reads, patches, priceWrites } = await startPlanSession(page, {
      contracts: 12,
      permissions: ['commercial.catalog.read', 'commercial.prices.read'],
    });
    const { link, peek } = await openPlanPeek(page, `Ver el plan ${PLAN_NAME}`);

    await expect(peek.getByText('Solo lectura')).toBeVisible();
    await expect(peek.getByText('Contratos activos')).toBeVisible();
    await expect(peek).toContainText('12');
    await expect(peek.getByRole('textbox')).toHaveCount(0);
    for (const name of ['Guardar cambios', 'Desactivar', 'Activar', 'Cambiar precio']) {
      await expect(peek.getByRole('button', { name, exact: true })).toHaveCount(0);
    }
    const close = peek.getByRole('button', { name: 'Cerrar', exact: true });
    await expect(close).toBeFocused();
    await expect(
      peek.getByRole('table', { name: `Historial de precios de ${PLAN_NAME}` }),
    ).toBeVisible();
    expect(reads.history).toBeGreaterThan(0);

    await close.click();
    await expect(peek).toHaveCount(0);
    await expect(link).toBeFocused();
    expect(patches).toEqual([]);
    expect(priceWrites).toEqual([]);
  });

  test('sin ninguna clave de gestión ni de precios el nombre del plan es texto, no un enlace', async ({
    page,
  }) => {
    await startPlanSession(page, { contracts: 12, permissions: ['commercial.catalog.read'] });

    await expect(page.getByText(PLAN_NAME).filter({ visible: true })).toBeVisible();
    await expect(
      page.getByRole('button', { name: new RegExp(`el plan ${PLAN_NAME}`) }),
    ).toHaveCount(0);
  });

  test('a 390 px el panel del plan y sus diálogos no desbordan y el listado son tarjetas', async ({
    page,
  }) => {
    await startPlanSession(page, { contracts: 12 });
    await page.setViewportSize({ width: 390, height: 844 });

    const list = page.getByRole('list', { name: 'Planes del catálogo' });
    await expect(list).toBeVisible();
    await expect(list.getByText('12', { exact: true })).toBeVisible();
    const overflow = () =>
      page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
    expect(await overflow()).toBeLessThanOrEqual(0);

    const { peek } = await openPlanPeek(page);
    await peek.getByRole('button', { name: 'Cambiar precio' }).click();
    const dialog = page.getByRole('dialog', { name: 'Cambiar el precio del plan' });
    await expect(dialog).toBeVisible();
    const box = await dialog.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(390);
    expect(await overflow()).toBeLessThanOrEqual(0);
  });
});

// —— Pie del panel (§3.40): los tres botones en una fila bajo `sm`, sin icono ahí y con 44 px ——————

/** Mide el pie del panel: una fila, sin recortes, sin solapes, dentro de la ventana y con el alto mínimo. */
async function measurePeekFooter(peek: Locator, stateLabel: 'Desactivar' | 'Activar') {
  const names = [stateLabel, 'Cerrar', 'Guardar cambios'] as const;
  const out: Array<{
    name: string;
    x: number;
    y: number;
    width: number;
    height: number;
    clipped: boolean;
    icons: number;
    text: string;
  }> = [];
  for (const name of names) {
    const button = peek.getByRole('button', { name, exact: true });
    await expect(button, `botón «${name}» del pie`).toBeVisible();
    const box = await button.boundingBox();
    expect(box, `caja de «${name}»`).not.toBeNull();
    const extra = await button.evaluate((element) => ({
      clipped: element.scrollWidth > element.clientWidth + 1,
      icons: Array.from(element.querySelectorAll('svg')).filter(
        (svg) => svg.getClientRects().length > 0 && getComputedStyle(svg).display !== 'none',
      ).length,
      text: (element.textContent ?? '').trim(),
    }));
    out.push({ name, ...box!, ...extra });
  }
  return out;
}

function expectFooterInOneRow(
  measures: Awaited<ReturnType<typeof measurePeekFooter>>,
  viewportWidth: number,
  where: string,
  minHeight: number,
) {
  const report = JSON.stringify(
    measures.map(({ name, x, y, width, height }) => ({
      name,
      x: Math.round(x),
      y: Math.round(y),
      width: Math.round(width),
      height: Math.round(height),
    })),
  );
  const tops = measures.map((m) => m.y);
  expect(
    Math.max(...tops) - Math.min(...tops),
    `${where}: los tres en una fila — ${report}`,
  ).toBeLessThanOrEqual(2);
  for (const m of measures) {
    expect(
      m.height,
      `${where}: «${m.name}» mide al menos ${minHeight} px de alto — ${report}`,
    ).toBeGreaterThanOrEqual(minHeight);
    expect(m.clipped, `${where}: texto cortado en «${m.name}» — ${report}`).toBe(false);
    expect(m.text, `${where}: texto de «${m.name}»`).toBe(m.name);
    expect(m.x, `${where}: «${m.name}» dentro de la ventana (izq.)`).toBeGreaterThanOrEqual(0);
    expect(
      m.x + m.width,
      `${where}: «${m.name}» dentro de la ventana (der.) — ${report}`,
    ).toBeLessThanOrEqual(viewportWidth);
    expect(m.icons, `${where}: sin icono bajo sm`).toBe(0);
  }
  const ordered = [...measures].sort((a, b) => a.x - b.x);
  for (let index = 1; index < ordered.length; index += 1) {
    const previous = ordered[index - 1]!;
    expect(
      ordered[index]!.x,
      `${where}: «${ordered[index]!.name}» no pisa a «${previous.name}» — ${report}`,
    ).toBeGreaterThanOrEqual(previous.x + previous.width - 0.5);
  }
}

const PRODUCT_NAME = 'Router WiFi 6';
const SERVICE_NAME = 'IP publica fija';

/** Producto y servicio con el estado pedido, sobre el doble genérico (la última ruta registrada gana). */
async function setItemActive(page: Page, isActive: boolean) {
  await page.route('**/api/v1/commercial/catalog**', async (route) => {
    const url = new URL(route.request().url());
    const type = url.searchParams.get('type');
    if (route.request().method() !== 'GET' || !url.pathname.endsWith('/commercial/catalog')) {
      return route.fallback();
    }
    if (type === 'PRODUCT') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: [
            {
              id: 'prod-router',
              type: 'PRODUCT',
              name: PRODUCT_NAME,
              description: 'Router principal para hogar',
              taxClassificationId: null,
              retentionApplicable: false,
              isActive,
              category: 'CPE',
              isLoan: true,
              requiresInventory: true,
              currentPrice: '150000.00',
            },
          ],
          meta: { total: 1 },
        }),
      });
    }
    if (type === 'SERVICE') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: [
            {
              id: 'srv-ip-publica',
              type: 'SERVICE',
              name: SERVICE_NAME,
              description: 'Direccion IPv4 publica dedicada',
              taxClassificationId: null,
              retentionApplicable: false,
              isActive,
              chargeType: 'RECURRING',
              currentPrice: '25000.00',
              installationFee: '10000.00',
            },
          ],
          meta: { total: 1 },
        }),
      });
    }
    return route.fallback();
  });
}

// El 44 px es del puntero grueso (`pointer-coarse`, contrato §3.40); con ratón el botón `md` mide 40 px.
for (const pointer of ['coarse', 'fine'] as const) {
  test.describe(`Pie del panel a 390 px con puntero ${pointer === 'coarse' ? 'grueso (44 px)' : 'fino (40 px)'}`, () => {
    test.use(
      pointer === 'coarse'
        ? { hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } }
        : { viewport: { width: 390, height: 844 } },
    );
    const minHeight = pointer === 'coarse' ? 44 : 40;
    for (const stateLabel of ['Desactivar', 'Activar'] as const) {
      const inactive = stateLabel === 'Activar';

      test(`plan (${stateLabel})`, async ({ page }) => {
        await startPlanSession(page, { contracts: 12, inactive });
        await page.setViewportSize({ width: 390, height: 844 });
        const { peek } = await openPlanPeek(page);
        expectFooterInOneRow(
          await measurePeekFooter(peek, stateLabel),
          390,
          `plan · ${stateLabel}`,
          minHeight,
        );
      });

      for (const kind of ['producto', 'servicio'] as const) {
        test(`${kind} (${stateLabel})`, async ({ page }) => {
          await setupCommercialMocks(page);
          await setAuthSession(page);
          await setItemActive(page, !inactive);
          await page.goto(
            `/dashboard/commercial?tab=${kind === 'producto' ? 'products' : 'services'}`,
          );
          const name = kind === 'producto' ? PRODUCT_NAME : SERVICE_NAME;
          await page.getByRole('button', { name: `Abrir el ${kind} ${name}` }).click();
          const peek = page.getByRole('dialog', { name });
          await expect(peek).toBeVisible();
          expectFooterInOneRow(
            await measurePeekFooter(peek, stateLabel),
            390,
            `${kind} · ${stateLabel}`,
            minHeight,
          );
        });
      }
    }
  });
}

test.describe('Pie del panel desde sm', () => {
  test('desde `sm` el estado conserva su icono y el pie se reparte a izquierda y derecha', async ({
    page,
  }) => {
    await startPlanSession(page, { contracts: 12 });
    await page.setViewportSize({ width: 800, height: 900 });
    const { peek } = await openPlanPeek(page);
    const [state, close, save] = await measurePeekFooter(peek, 'Desactivar');
    expect(state!.icons, 'icono de «Desactivar» desde sm').toBe(1);
    expect(state!.x, 'el estado va a la izquierda').toBeLessThan(close!.x);
    expect(
      close!.x + close!.width,
      '«Cerrar» y «Guardar cambios» a la derecha',
    ).toBeLessThanOrEqual(save!.x + 0.5);
    for (const m of [state!, close!, save!]) expect(m.clipped).toBe(false);
  });
});

// —— Historial de precios: tabla desde `md`, lista bajo `md` (conviven en el DOM; solo una se expone) ——

/** Mide la lista del historial: que nada se salga de su caja, se recorte ni obligue a desplazar el panel. */
async function measureHistoryList(list: Locator) {
  return list.evaluate((root) => {
    const clipped: string[] = [];
    const outside: string[] = [];
    const rootBox = root.getBoundingClientRect();
    const viewport = document.documentElement.clientWidth;
    for (const node of [root, ...Array.from(root.querySelectorAll<HTMLElement>('*'))]) {
      if (!(node as HTMLElement).getClientRects().length) continue;
      const box = node.getBoundingClientRect();
      if (node.scrollWidth > node.clientWidth + 1 && getComputedStyle(node).display !== 'inline') {
        clipped.push(`${node.tagName.toLowerCase()} ${node.scrollWidth}>${node.clientWidth}`);
      }
      if (box.right > rootBox.right + 1 || box.left < rootBox.left - 1 || box.right > viewport) {
        outside.push(
          `${node.tagName.toLowerCase()} ${Math.round(box.left)}-${Math.round(box.right)}`,
        );
      }
    }
    const scrollers: string[] = [];
    for (let node = root.parentElement; node; node = node.parentElement) {
      if (node.scrollWidth > node.clientWidth + 1) {
        scrollers.push(`${node.tagName.toLowerCase()} ${node.scrollWidth}>${node.clientWidth}`);
      }
    }
    // Una fecha o un precio parte en varias líneas si su caja pasa de ~1,6 líneas.
    const wrapped = Array.from(root.querySelectorAll<HTMLElement>('dd'))
      .filter((dd) => {
        const lineHeight = parseFloat(getComputedStyle(dd).lineHeight) || 20;
        return dd.getBoundingClientRect().height > lineHeight * 1.6;
      })
      .map((dd) => dd.textContent ?? '');
    return {
      clipped,
      outside,
      scrollers,
      wrapped,
      items: Array.from(root.querySelectorAll('li')).map((li) => (li as HTMLElement).innerText),
    };
  });
}

function priceHistoryEntries(itemId: string) {
  return [
    {
      id: `${itemId}-2`,
      itemId,
      customerSegment: 'RESIDENTIAL',
      basePrice: '99900.00',
      installationFee: '50000.00',
      validFrom: companyInstantAt(-200, 0, 0),
      validTo: companyInstantAt(-20, 0, 0),
      isCurrent: false,
    },
    {
      id: `${itemId}-1`,
      itemId,
      customerSegment: 'RESIDENTIAL',
      basePrice: '109900.00',
      installationFee: '0.00',
      validFrom: companyInstantAt(-20, 0, 0),
      validTo: null,
      isCurrent: true,
    },
  ];
}

test.describe('Historial de precios por ancho', () => {
  test('plan a 390 px: lista con precio, instalación, desde y hasta enteros; a 1280 px, la tabla', async ({
    page,
  }) => {
    await startPlanSession(page, { contracts: 12 });
    await page.setViewportSize({ width: 390, height: 844 });
    const { peek } = await openPlanPeek(page);
    const name = `Historial de precios de ${PLAN_NAME}`;

    const list = peek.getByRole('list', { name });
    await list.scrollIntoViewIfNeeded();
    await expect(list).toBeVisible();
    // Solo una copia expuesta: la tabla sigue en el DOM pero oculta.
    await expect(peek.getByRole('table', { name })).toHaveCount(0);
    await expect(peek.getByRole('listitem')).toHaveCount(2);
    const m = await measureHistoryList(list);
    expect(m.items).toHaveLength(2);
    const [current, previous] = m.items;
    expect(current).toMatch(/\$\s?109\.900/);
    expect(current).toContain('Instalación');
    expect(current).toContain('Sin cargo');
    expect(current).toMatch(/Desde\s+\d{1,2} [a-z]{3} \d{4}/);
    expect(current).toMatch(/Hasta\s+Vigente/);
    expect(previous).toMatch(/\$\s?99\.900/);
    expect(previous).toMatch(/\$\s?50\.000/);
    expect(previous).toMatch(/Desde\s+\d{1,2} [a-z]{3} \d{4}/);
    expect(previous).toMatch(/Hasta\s+\d{1,2} [a-z]{3} \d{4}/);
    expect(m.clipped, 'texto recortado').toEqual([]);
    expect(m.outside, 'elementos fuera de la lista o de la ventana').toEqual([]);
    expect(m.scrollers, 'sin desplazamiento horizontal en ningún contenedor').toEqual([]);
    expect(m.wrapped, 'fechas o precios partidos en varias líneas').toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );

    await page.setViewportSize({ width: 1280, height: 900 });
    await expect(peek.getByRole('table', { name })).toBeVisible();
    await expect(peek.getByRole('list', { name })).toHaveCount(0);
  });

  test('producto a 390 px: lista sin «Instalación», con desde y hasta enteros', async ({
    page,
  }) => {
    await setupCommercialMocks(page);
    await setAuthSession(page);
    await setItemActive(page, true);
    await page.route('**/api/v1/commercial/catalog/prod-router/prices', async (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: priceHistoryEntries('prod-router') }),
      });
    });
    await mockCompanyZone(page, COMPANY_TIME_ZONE);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/dashboard/commercial?tab=products');
    await page.getByRole('button', { name: `Abrir el producto ${PRODUCT_NAME}` }).click();
    const peek = page.getByRole('dialog', { name: PRODUCT_NAME });
    const name = `Historial de precios de ${PRODUCT_NAME}`;

    const list = peek.getByRole('list', { name });
    await list.scrollIntoViewIfNeeded();
    await expect(list).toBeVisible();
    await expect(peek.getByRole('table', { name })).toHaveCount(0);
    const m = await measureHistoryList(list);
    expect(m.items).toHaveLength(2);
    for (const item of m.items) {
      expect(item).not.toContain('Instalación');
      expect(item).toMatch(/Desde\s+\d{1,2} [a-z]{3} \d{4}/);
    }
    expect(m.items[0]).toMatch(/Hasta\s+Vigente/);
    expect(m.items[1]).toMatch(/Hasta\s+\d{1,2} [a-z]{3} \d{4}/);
    expect(m.clipped, 'texto recortado').toEqual([]);
    expect(m.outside, 'elementos fuera de la lista o de la ventana').toEqual([]);
    expect(m.scrollers, 'sin desplazamiento horizontal en ningún contenedor').toEqual([]);
    expect(m.wrapped, 'fechas o precios partidos en varias líneas').toEqual([]);
  });
});
