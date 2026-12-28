/**
 * E2E — Recuperación de sesión del portal (frente D1 del plan
 * docs/plans/2026-09-09-fix-sesion-expirada-proveedores.md).
 *
 * Dos escenarios sobre el flujo REAL del navegador (api-client, AuthProvider,
 * SessionRecoveryModal y drawer de proveedores reales; la red se intercepta al
 * estilo de la suite portal):
 *
 * (a) Sesión transparente: el access token emitido por el login vive 20s
 *     (equivalente a arrancar el API con JWT_ACCESS_EXPIRATION=20s). La
 *     renovación proactiva (frente B) debe renovar la sesión sin que el usuario
 *     vea «Tu sesión expiró» ni el modal de recuperación, y la operación
 *     posterior (alta de proveedor) tiene éxito.
 *
 * (b) Recuperación en sitio: el refresh se bloquea con 401 y el primer guardado
 *     del proveedor responde 401 → aparece el modal «Vuelve a iniciar sesión»
 *     → re-login dentro del modal → el modal cierra SIN recargar la página →
 *     «Reintentar» repite el guardado con éxito y con el drawer intacto.
 *
 * (c) Expiración en una ruta protegida distinta del inicio: con el refresh rechazado, un 401 real
 *     abre el modal dentro del `ShellLayout`; el modal sigue montado, el shell queda inerte (medido
 *     en Chromium) y el re-login vuelve a la misma ruta sin recargar. Si el re-login es de otra
 *     empresa, la pantalla anterior se descarta: carga completa del inicio.
 *
 * Ambiente aislado: la config de la suite levanta su propio Next en
 * 127.0.0.1:3002 y TODO el API se simula con page.route — este spec no toca el
 * API dev (puerto 3000) ni la base de datos real. La variante con API real y
 * TTL corto por configuración queda documentada en
 * docs/informes/INFORME-SESION-REFRESH-PORTAL-v1.0.md.
 */

import { expect, test, type Page } from '@playwright/test';

const TENANT_SLUG = 'tenant-inventory-demo';
const USER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const USER_EMAIL = 'admin@inventory.local';
/** Otra empresa del mismo navegador (INFO-5): identificadores sintéticos, sin PII. */
const OTHER_TENANT_SLUG = 'tenant-otra-demo';
const OTHER_USER_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
/** TTL largo de sesión (segundos): equivale al default 15m del API. */
const LONG_TTL_SECONDS = 900;
/** TTL corto del escenario (a): menor que el margen proactivo (90s) a propósito. */
const SHORT_TTL_SECONDS = 20;

interface SessionRecoveryMockState {
  /** TTL (segundos) del access token emitido por el login simulado. */
  loginTokenTtlSeconds: number;
  loginCount: number;
  refreshCount: number;
  /** Cuando true, POST /auth/refresh responde 401 (refresh irrecuperable). */
  refreshBlocked: boolean;
  /** Sesión muerta: toda petición autenticada responde 401 hasta un nuevo login. */
  sessionExpired: boolean;
  /** Guardados de proveedor que responderán 401 antes de tener éxito. */
  supplierCreateFailuresLeft: number;
  supplierCreateCount: number;
  suppliers: Array<Record<string, unknown>>;
  /** Empresa del último login: `/auth/me` responde con la persona de esa empresa. */
  activeTenantSlug: string;
}

function nowIso(offsetMinutes = 0): string {
  return new Date(Date.now() + offsetMinutes * 60_000).toISOString();
}

/**
 * JWT sintético con la forma del token de sesión del portal (misma estructura
 * que usan los demás specs portal; sin firma válida ni PII real).
 */
function buildSessionToken(state: SessionRecoveryMockState): string {
  const payload = {
    sub: USER_ID,
    email: 'hash-admin',
    role: 'ADMIN',
    tenantId: 'tenant-inventory-001',
    schemaName: 'tenant_inventory_001',
    jti: `jti-session-e2e-${state.loginCount}-${state.refreshCount}-${Date.now()}`,
    type: 'tenant',
    iat: Math.floor(Date.now() / 1000),
    exp: Math.floor(Date.now() / 1000) + state.loginTokenTtlSeconds,
  };

  return 'eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.' + btoa(JSON.stringify(payload)) + '.fakesig';
}

function buildSupplierProfile(
  state: SessionRecoveryMockState,
  overrides: Record<string, unknown> = {},
) {
  const supplierCode = `PROV-${String(state.suppliers.length + 1).padStart(3, '0')}`;
  const partyRefId = String(overrides.partyRefId ?? `party-new-${state.supplierCreateCount}`);

  return {
    id: `sp-${state.suppliers.length + 1}`,
    supplierCode,
    partyRefId,
    status: 'ACTIVE',
    paymentTermsDays: null,
    currency: 'COP',
    incoterm: null,
    defaultLeadTimeDays: null,
    purchasingContactName: null,
    purchasingContactEmail: null,
    purchasingContactPhone: null,
    notes: null,
    createdAt: nowIso(),
    updatedAt: nowIso(),
    party: {
      partyRefId,
      displayName: 'Proveedor nuevo',
      primaryContact: null,
      phone: null,
      email: null,
      city: 'Bogotá',
      status: 'ACTIVE',
    },
    ...overrides,
  };
}

function seedSupplierDemo(state: SessionRecoveryMockState): void {
  state.suppliers.push(
    buildSupplierProfile(state, {
      id: 'sp-001',
      supplierCode: 'PROV-001',
      partyRefId: 'party-001',
      paymentTermsDays: 30,
      defaultLeadTimeDays: 7,
      purchasingContactName: 'Compras Demo',
      purchasingContactEmail: 'compras@demo.test',
      purchasingContactPhone: '3001112233',
      createdAt: nowIso(-2000),
      updatedAt: nowIso(-2000),
      party: {
        partyRefId: 'party-001',
        displayName: 'Proveedor Demo',
        primaryContact: 'Contacto operativo',
        phone: '3001234567',
        email: 'proveedor@demo.test',
        city: 'Bogotá',
        status: 'ACTIVE',
      },
    }),
  );
}

/**
 * Intercepta todo `/api/v1/**` con el contrato mínimo que esta prueba necesita:
 * bootstrap de auth, pestaña de proveedores de Inventario y los endpoints de
 * sesión (login/refresh) con estado controlado por el test.
 */
async function setupSessionRecoveryMocks(
  page: Page,
  state: SessionRecoveryMockState,
): Promise<void> {
  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const pathname = url.pathname;
    const method = request.method();

    // --- Autenticación y bootstrap de sesión -------------------------------

    if (
      state.sessionExpired &&
      !/\/auth\/(login|refresh)$/.test(pathname) &&
      !pathname.endsWith('/tenants/public-branding')
    ) {
      await route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: JSON.stringify({ code: 'UNAUTHORIZED', message: 'No autenticado' }),
      });
      return;
    }

    if (pathname.endsWith('/tenants/public-branding') && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            displayName: 'ISP Sesion Demo',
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

    if (pathname.endsWith('/auth/login') && method === 'POST') {
      state.loginCount += 1;
      state.activeTenantSlug = request.headers()['x-tenant-slug'] ?? TENANT_SLUG;
      // Re-autenticación exitosa ⇒ hay sesión nueva: se recupera el refresh y
      // los guardados vuelven a funcionar (así lo modela el API real).
      state.refreshBlocked = false;
      state.sessionExpired = false;
      state.supplierCreateFailuresLeft = 0;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: { accessToken: buildSessionToken(state) } }),
      });
      return;
    }

    if (pathname.endsWith('/auth/refresh') && method === 'POST') {
      state.refreshCount += 1;
      if (state.refreshBlocked) {
        await route.fulfill({
          status: 401,
          contentType: 'application/json',
          body: JSON.stringify({
            code: 'UNAUTHORIZED',
            message: 'Refresh token invalido.',
          }),
        });
        return;
      }

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: { accessToken: buildSessionToken(state) } }),
      });
      return;
    }

    if (pathname.endsWith('/auth/me') && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            ...(state.activeTenantSlug === OTHER_TENANT_SLUG
              ? { sub: OTHER_USER_ID, tenantId: 'tenant-otra-001', schemaName: 'tenant_otra_001' }
              : {
                  sub: USER_ID,
                  tenantId: 'tenant-inventory-001',
                  schemaName: 'tenant_inventory_001',
                }),
            email: 'hash-admin',
            role: 'ADMIN',
            jti: 'jti-session-e2e',
            type: 'tenant',
          },
        }),
      });
      return;
    }

    if (/\/users\/[^/]+$/.test(pathname) && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            id: USER_ID,
            email: USER_EMAIL,
            role: 'ADMIN',
            status: 'ACTIVE',
            firstName: 'Sesion',
            lastName: 'E2E',
            avatarUrl: null,
            mfaEnabled: false,
            emailVerified: true,
            createdAt: '2026-01-10T12:00:00.000Z',
          },
        }),
      });
      return;
    }

    if (
      /^\/api\/v1\/access-control\/(me|users\/[^/]+)\/effective-permissions$/.test(pathname) &&
      method === 'GET'
    ) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            userId: USER_ID,
            role: 'ADMIN',
            effectivePermissions: [
              'inventory.stock.read',
              'inventory.stock.manage',
              'inventory.stock.adjust',
              'inventory.purchasing.read',
              'inventory.purchasing.manage',
            ],
            recoveryPermissions: [],
            profileSources: [],
          },
        }),
      });
      return;
    }

    if (pathname.endsWith('/users') && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            data: [
              {
                id: USER_ID,
                email: USER_EMAIL,
                role: 'ADMIN',
                status: 'ACTIVE',
                firstName: 'Sesion',
                lastName: 'E2E',
                isOperationalResource: false,
              },
            ],
            meta: { nextCursor: null, total: 1 },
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
              id: 'tenant-inventory-001',
              name: 'ISP Sesion Demo',
              slug: TENANT_SLUG,
              status: 'ACTIVE',
            },
            settings: {
              timezone: 'America/Bogota',
              currency: 'COP',
              language: 'es-CO',
              country: 'CO',
              features: { billing: false, mfa_required_all: false },
            },
            metrics: {
              configuredUsers: 1,
              mfaCoverage: null,
              pendingAlerts: 0,
              auditEventsLast7d: 0,
            },
            alerts: [],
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
            id: 'tenant-inventory-001',
            name: 'ISP Sesion Demo',
            slug: TENANT_SLUG,
            status: 'ACTIVE',
            contactEmail: 'tenant@sesion.local',
            showTenantName: true,
            logoLightUrl: null,
            logoDarkUrl: null,
            sealLightUrl: null,
            sealDarkUrl: null,
          },
        }),
      });
      return;
    }

    if (pathname.endsWith('/dashboard/summary') && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            tenantName: 'ISP Sesion Demo',
            activeSubscribers: 0,
            pendingInstallations: 0,
            overdueInvoices: 0,
            uptimePercent: 100,
            alerts: [],
          },
        }),
      });
      return;
    }

    // --- Inventario: bootstrap mínimo de la página --------------------------

    if (pathname.endsWith('/inventory/dashboard') && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          itemsCount: 0,
          locationsCount: 0,
          serializedAssetsCount: 0,
          balancesCount: 0,
          totalOnHand: 0,
          estimatedTotalValue: 0,
          balancesByLocation: [],
          balancesByCategory: [],
          serializedAssetsByStatus: [],
          serializedAssetsByResponsibleType: [],
        }),
      });
      return;
    }

    if (pathname.endsWith('/inventory/replenishment/suggestions') && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([]),
      });
      return;
    }

    // --- Compras: pestaña proveedores ---------------------------------------

    if (pathname.endsWith('/purchasing/suppliers/lookup') && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ match: null, hasSupplierProfile: false }),
      });
      return;
    }

    if (pathname.endsWith('/purchasing/suppliers') && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: state.suppliers,
          total: state.suppliers.length,
          page: 1,
          limit: 100,
        }),
      });
      return;
    }

    if (pathname.endsWith('/purchasing/suppliers') && method === 'POST') {
      if (state.supplierCreateFailuresLeft > 0) {
        state.supplierCreateFailuresLeft -= 1;
        await route.fulfill({
          status: 401,
          contentType: 'application/json',
          body: JSON.stringify({
            code: 'UNAUTHORIZED',
            message: 'No autenticado',
          }),
        });
        return;
      }

      const body = JSON.parse(request.postData() ?? '{}') as Record<string, unknown>;
      state.supplierCreateCount += 1;
      const profile = buildSupplierProfile(state, {
        displayName: body.displayName ?? 'Proveedor nuevo',
        paymentTermsDays: body.paymentTermsDays ?? null,
        purchasingContactName: body.purchasingContactName ?? null,
        purchasingContactEmail: body.purchasingContactEmail ?? null,
        purchasingContactPhone: body.purchasingContactPhone ?? null,
        party: {
          partyRefId: `party-new-${state.supplierCreateCount}`,
          displayName: body.displayName ?? 'Proveedor nuevo',
          primaryContact: body.purchasingContactName ?? null,
          phone: body.purchasingContactPhone ?? null,
          email: body.purchasingContactEmail ?? null,
          city: 'Bogotá',
          status: 'ACTIVE',
        },
      });
      state.suppliers.unshift(profile);
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify(profile),
      });
      return;
    }

    if (pathname.endsWith('/purchasing/providers') && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: [],
          total: 0,
          page: 1,
          limit: 20,
        }),
      });
      return;
    }

    // --- Fallback -------------------------------------------------------------/

    if (method === 'GET' || method === 'HEAD') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [], meta: { nextCursor: null, total: 0 } }),
      });
      return;
    }

    await route.fulfill({
      status: 404,
      contentType: 'application/json',
      body: JSON.stringify({ code: 'E2E_UNMOCKED', message: pathname }),
    });
  });
}

function createSessionRecoveryMockState(): SessionRecoveryMockState {
  const state: SessionRecoveryMockState = {
    loginTokenTtlSeconds: LONG_TTL_SECONDS,
    loginCount: 0,
    refreshCount: 0,
    refreshBlocked: false,
    sessionExpired: false,
    supplierCreateFailuresLeft: 0,
    supplierCreateCount: 0,
    suppliers: [],
    activeTenantSlug: TENANT_SLUG,
  };
  seedSupplierDemo(state);
  return state;
}

/**
 * Marca la página con un valor que solo existe en el contexto JavaScript
 * actual: si la app recargara, el probe desaparecería. Se usa para acreditar
 * que la recuperación ocurre SIN recarga.
 */
async function markNoReloadProbe(page: Page): Promise<void> {
  await page.evaluate(() => {
    (window as unknown as { __iwanaSessionE2eProbe?: string }).__iwanaSessionE2eProbe =
      'session-recovery-e2e';
  });
}

async function readNoReloadProbe(page: Page): Promise<string | undefined> {
  return page.evaluate(
    () => (window as unknown as { __iwanaSessionE2eProbe?: string }).__iwanaSessionE2eProbe,
  );
}

async function loginViaUi(page: Page): Promise<void> {
  await page.goto('/auth/login');
  await expect(page.getByRole('heading', { name: /bienvenido a/i })).toBeVisible();
  await page.getByPlaceholder('ejemplo: empresa-demo').fill(TENANT_SLUG);
  await page.getByLabel(/correo electrónico/i).fill(USER_EMAIL);
  await page.getByPlaceholder('••••••••').fill('Password123!');
  await page.getByRole('button', { name: 'Ingresar' }).click();
  await expect(page).toHaveURL(/\/dashboard/);
}

async function openSupplierCreateDrawer(page: Page): Promise<void> {
  await page.goto('/dashboard/inventory?tab=suppliers');
  const main = page.locator('main');
  await expect(main.getByRole('heading', { name: 'Proveedores' })).toBeVisible();
  // DataList (§3.15): la copia móvil queda en `display:none` pero `getByText` la cuenta; se pide la visible.
  await expect(main.getByText('Proveedor Demo').filter({ visible: true })).toBeVisible();

  await main.getByRole('button', { name: 'Nuevo proveedor' }).first().click();
  const drawer = page.getByRole('dialog', { name: 'Nuevo proveedor' });
  await expect(drawer).toBeVisible();

  // La marca se coloca tras la ÚLTIMA navegación dura: lo que se acredita es
  // que la recuperación de sesión no recarga ni redirige la página.
  await markNoReloadProbe(page);
}

test.describe('Portal — sesión transparente con TTL corto', () => {
  test('renovación proactiva cubre el vencimiento sin modal ni error visible', async ({ page }) => {
    test.setTimeout(120_000);

    const state = createSessionRecoveryMockState();
    // Access token de 20s: el margen proactivo (90s) ya está vencido al
    // emitirse, así que la renovación proactiva dispara de inmediato.
    state.loginTokenTtlSeconds = SHORT_TTL_SECONDS;
    await setupSessionRecoveryMocks(page, state);

    await loginViaUi(page);
    await markNoReloadProbe(page);

    // La renovación proactiva debe haber ocurrido sin intervención del usuario.
    await expect.poll(() => state.refreshCount, { timeout: 15_000 }).toBeGreaterThanOrEqual(1);

    // Se espera MÁS que el TTL del access token original (20s): la sesión debe
    // seguir viva gracias al token renovado.
    await page.waitForTimeout(SHORT_TTL_SECONDS * 1000 + 2_000);

    // Sin recarga durante la espera.
    expect(await readNoReloadProbe(page)).toBe('session-recovery-e2e');

    // Interacción real tras el vencimiento: alta de proveedor con éxito.
    await openSupplierCreateDrawer(page);
    const drawer = page.getByRole('dialog', { name: 'Nuevo proveedor' });
    await drawer.getByLabel('Número de NIT').fill('901555666');
    await drawer.getByLabel('Nombre').fill('Redes del Caribe SAS');
    await drawer.getByRole('button', { name: 'Continuar' }).click();
    await drawer.getByLabel('Plazo de pago (días)').fill('45');
    await drawer.getByLabel('Contacto de compras').fill('María Compras');
    await drawer.getByRole('button', { name: 'Crear proveedor' }).click();

    await expect(page.getByText('Proveedor registrado.')).toBeVisible();
    await expect(
      page.locator('main').getByText('Redes del Caribe SAS').filter({ visible: true }),
    ).toBeVisible();

    // Nunca apareció el modal de recuperación ni el mensaje de sesión expirada.
    await expect(page.getByRole('dialog', { name: 'Vuelve a iniciar sesión' })).toHaveCount(0);
    await expect(page.getByText('Tu sesión expiró')).toHaveCount(0);
    expect(await readNoReloadProbe(page)).toBe('session-recovery-e2e');

    // La renovación fue proactiva: exactamente una, sin 401 reactivos detrás.
    expect(state.refreshCount).toBe(1);
    expect(state.loginCount).toBe(1);
  });
});

test.describe('Portal — recuperación de sesión en sitio', () => {
  test('refresh irrecuperable abre el modal, re-autentica y el reintento guarda', async ({
    page,
  }) => {
    test.setTimeout(120_000);

    const state = createSessionRecoveryMockState();
    state.loginTokenTtlSeconds = LONG_TTL_SECONDS;
    await setupSessionRecoveryMocks(page, state);

    await loginViaUi(page);
    await markNoReloadProbe(page);

    await openSupplierCreateDrawer(page);
    const drawer = page.getByRole('dialog', { name: 'Nuevo proveedor' });
    await drawer.getByLabel('Número de NIT').fill('901777888');
    await drawer.getByLabel('Nombre').fill('Redes del Caribe SAS');
    await drawer.getByRole('button', { name: 'Continuar' }).click();
    await drawer.getByLabel('Plazo de pago (días)').fill('45');
    await drawer.getByLabel('Contacto de compras').fill('María Compras');

    // Se provoca el fallo real: el próximo guardado responde 401 y el refresh
    // queda irrecuperable (401) — como una sesión realmente muerta.
    state.refreshBlocked = true;
    state.supplierCreateFailuresLeft = 1;
    await drawer.getByRole('button', { name: 'Crear proveedor' }).click();

    // Alerta accionable del drawer con CTAs de recuperación (frente C).
    await expect(
      drawer.getByText('Tu sesión expiró. Inicia sesión de nuevo para continuar.'),
    ).toBeVisible();
    await expect(drawer.getByRole('button', { name: 'Iniciar sesión' })).toBeVisible();
    await expect(drawer.getByRole('button', { name: 'Reintentar' })).toBeVisible();

    // El modal de re-autenticación se abre por el evento de sesión expirada.
    const recovery = page.getByRole('dialog', { name: 'Vuelve a iniciar sesión' });
    await expect(recovery).toBeVisible();

    // Hubo exactamente un intento de renovación (reactivo), rechazado.
    expect(state.refreshCount).toBe(1);

    // Sin recarga: el drawer y sus datos siguen en pantalla.
    expect(await readNoReloadProbe(page)).toBe('session-recovery-e2e');
    await expect(drawer.getByLabel('Contacto de compras')).toHaveValue('María Compras');

    // Re-autenticación DENTRO del modal.
    await recovery.getByLabel('Correo electrónico').fill(USER_EMAIL);
    await recovery.getByPlaceholder('••••••••').fill('Password123!');
    await recovery.getByRole('button', { name: 'Iniciar sesión' }).click();

    // El modal cierra sin recargar ni redirigir.
    await expect(recovery).toHaveCount(0);
    expect(await readNoReloadProbe(page)).toBe('session-recovery-e2e');
    expect(page.url()).toContain('/dashboard/inventory');

    // El reintento repite el guardado con éxito y sin perder el drawer.
    await drawer.getByRole('button', { name: 'Reintentar' }).click();
    await expect(page.getByText('Proveedor registrado.')).toBeVisible();
    await expect(drawer).toHaveCount(0);
    await expect(
      page.locator('main').getByText('Redes del Caribe SAS').filter({ visible: true }),
    ).toBeVisible();

    // Segundo login (el del modal); el refresh bloqueado no se reintentó solo.
    expect(state.loginCount).toBe(2);
    expect(state.refreshCount).toBe(1);
    expect(await readNoReloadProbe(page)).toBe('session-recovery-e2e');
  });
});

test.describe('Portal — expiración en una ruta protegida (modal dentro del shell)', () => {
  test('el modal persiste, el shell queda inerte y el re-login vuelve a la misma ruta', async ({
    page,
  }) => {
    test.setTimeout(120_000);

    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));

    const state = createSessionRecoveryMockState();
    state.loginTokenTtlSeconds = LONG_TTL_SECONDS;
    await setupSessionRecoveryMocks(page, state);

    await loginViaUi(page);
    await page.goto('/dashboard/inventory?tab=suppliers');
    const main = page.locator('main');
    await expect(main.getByRole('heading', { name: 'Proveedores' })).toBeVisible();
    await markNoReloadProbe(page);
    const route = new URL(page.url());
    expect(route.pathname).toBe('/dashboard/inventory');

    // Aislamiento medido en el navegador: `inert` o `aria-hidden` en el propio nodo o un ancestro.
    const isolation = () =>
      page.evaluate(() => {
        const isolated = (el: Element | null) =>
          !!el && el.closest('[inert], [aria-hidden="true"]') !== null;
        return {
          header: isolated(document.querySelector('header')),
          sidebar: isolated(document.querySelector('aside')),
          main: isolated(document.getElementById('main')),
        };
      });
    expect(await isolation()).toEqual({ header: false, sidebar: false, main: false });

    // La sesión muere: el refresh se rechaza y la siguiente lectura real responde 401.
    state.refreshBlocked = true;
    state.sessionExpired = true;
    await main.getByRole('button', { name: 'Actualizar' }).click();

    const recovery = page.getByRole('dialog', { name: 'Vuelve a iniciar sesión' });
    await expect(recovery).toBeVisible();
    expect(state.refreshCount).toBeGreaterThanOrEqual(1);

    // Persiste: no desaparece con el tiempo ni con otra petición que también falla.
    await page.waitForTimeout(2_000);
    await expect(recovery).toBeVisible();
    await page.evaluate(() => fetch('/api/v1/users', { credentials: 'include' }).catch(() => null));
    await page.waitForTimeout(500);
    await expect(recovery).toBeVisible();

    // El shell queda inerte y el foco no escapa del diálogo.
    expect(await isolation()).toEqual({ header: true, sidebar: true, main: true });
    for (let i = 0; i < 12; i += 1) {
      await page.keyboard.press('Tab');
      const insideDialog = await page.evaluate(
        () => document.activeElement?.closest('[role="dialog"]') !== null,
      );
      expect(insideDialog).toBe(true);
    }
    await page.keyboard.press('Escape');
    await expect(recovery).toBeVisible();

    // Re-autenticación en el modal.
    await recovery.getByLabel('Correo electrónico').fill(USER_EMAIL);
    await recovery.getByPlaceholder('••••••••').fill('Password123!');
    await recovery.getByRole('button', { name: 'Iniciar sesión' }).click();

    // Cierra, libera el shell y se queda en la misma ruta, sin recargar.
    await expect(recovery).toHaveCount(0);
    expect(await isolation()).toEqual({ header: false, sidebar: false, main: false });
    expect(new URL(page.url()).pathname).toBe(route.pathname);
    expect(await readNoReloadProbe(page)).toBe('session-recovery-e2e');
    await expect(main.getByRole('heading', { level: 1 }).first()).toBeVisible();
    expect(state.loginCount).toBe(2);
    expect(pageErrors).toEqual([]);
  });
});

test.describe('Portal — recuperación con otra empresa (INFO-5)', () => {
  test('descarta la pantalla de la empresa anterior y carga el inicio desde cero', async ({
    page,
  }) => {
    test.setTimeout(120_000);

    const state = createSessionRecoveryMockState();
    await setupSessionRecoveryMocks(page, state);

    await loginViaUi(page);
    await page.goto('/dashboard/inventory?tab=suppliers');
    const main = page.locator('main');
    await expect(main.getByText('Proveedor Demo').filter({ visible: true })).toBeVisible();
    await markNoReloadProbe(page);

    state.refreshBlocked = true;
    state.sessionExpired = true;
    await main.getByRole('button', { name: 'Actualizar' }).click();
    const recovery = page.getByRole('dialog', { name: 'Vuelve a iniciar sesión' });
    await expect(recovery).toBeVisible();

    await recovery.getByLabel('Empresa').fill(OTHER_TENANT_SLUG);
    await recovery.getByLabel('Correo electrónico').fill(USER_EMAIL);
    await recovery.getByPlaceholder('••••••••').fill('Password123!');
    await recovery.getByRole('button', { name: 'Iniciar sesión' }).click();

    // Carga completa: el estado en memoria de la empresa anterior ya no existe.
    await expect(page).toHaveURL(/\/dashboard$/);
    await expect.poll(() => readNoReloadProbe(page)).toBeUndefined();
    await expect(recovery).toHaveCount(0);
    await expect(page.locator('main').getByText('Proveedor Demo')).toHaveCount(0);
    expect(state.loginCount).toBe(2);
  });
});

test.describe('Portal — equipo compartido (otra persona entra en otra pestaña)', () => {
  test('recarga sin preguntar aunque haya cambios sin guardar; una recarga normal sí pregunta', async ({
    page,
  }) => {
    test.setTimeout(120_000);

    const state = createSessionRecoveryMockState();
    await setupSessionRecoveryMocks(page, state);
    await loginViaUi(page);
    await openSupplierCreateDrawer(page);
    const drawer = page.getByRole('dialog', { name: 'Nuevo proveedor' });
    // Interacción real: sin ella el navegador no muestra el aviso nativo.
    await drawer.getByLabel('Número de NIT').click();
    await page.keyboard.type('901555666');

    // Como quien pulsa «Cancelar» en el aviso nativo: la página se queda.
    const dialogs: string[] = [];
    page.on('dialog', async (dialog) => {
      dialogs.push(dialog.type());
      await dialog.dismiss();
    });

    // Control: una recarga normal sigue preguntando.
    await page.evaluate(() => window.location.reload());
    await expect.poll(() => dialogs).toEqual(['beforeunload']);
    await expect(drawer).toBeVisible();
    dialogs.length = 0;

    // El inicio queda retenido: la pantalla anterior sigue cargada mientras el servidor no responde.
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    let requested = false;
    await page.route(
      (url) => url.pathname === '/dashboard',
      async (route) => {
        if (route.request().resourceType() !== 'document') return route.fallback();
        requested = true;
        await held;
        await route.continue();
      },
    );
    // Playwright no evalúa mientras la navegación está retenida: la propia página mide lo que aún
    // pinta (un hijo con `visibility: visible` se saltaría la del documento) y lo manda por consola.
    const report = page.waitForEvent('console', (message) => message.text().startsWith('PINTADO '));
    await page.evaluate(() => {
      const painted = () =>
        Array.from(document.querySelectorAll('body *')).filter(
          (element) =>
            element.getClientRects().length > 0 &&
            getComputedStyle(element).visibility === 'visible',
        ).length;
      const before = painted();
      const timer = window.setInterval(() => {
        if (document.documentElement.style.visibility !== 'hidden') return;
        window.clearInterval(timer);
        const typed = document.querySelector<HTMLInputElement>('input[value="901555666"]');
        const state = {
          before,
          after: painted(),
          typed: typed && getComputedStyle(typed).visibility,
        };
        console.log(`PINTADO ${JSON.stringify(state)}`);
      }, 50);
    });

    // Otra persona entra en otra pestaña del mismo navegador.
    const other = await page.context().newPage();
    await setupSessionRecoveryMocks(other, state);
    state.sessionExpired = true;
    await other.goto('/auth/login');
    const company = other.getByPlaceholder('ejemplo: empresa-demo');
    // La empresa recordada se precarga al hidratar: rellenar antes la pisaría.
    await expect(company).toHaveValue(TENANT_SLUG);
    await company.fill(OTHER_TENANT_SLUG);
    await other.getByLabel(/correo electrónico/i).fill(USER_EMAIL);
    await other.getByPlaceholder('••••••••').fill('Password123!');
    await other.getByRole('button', { name: 'Ingresar' }).click();
    await expect(other).toHaveURL(/\/dashboard/);

    const screen = JSON.parse((await report).text().slice('PINTADO '.length));
    expect(screen.before).toBeGreaterThan(0);
    expect(screen).toMatchObject({ after: 0, typed: 'hidden' });
    await expect.poll(() => requested).toBe(true);
    release();

    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(page.locator('main').getByRole('heading', { level: 1 }).first()).toBeVisible();
    expect(await readNoReloadProbe(page)).toBeUndefined();
    await expect(drawer).toHaveCount(0);
    expect(dialogs).toEqual([]);

    // «Atrás» sobre la entrada centinela tampoco recupera lo escrito. Playwright arranca sin caché
    // de página (bfcache): esa medición está en
    // docs/informes/INFORME-MOD00-CONFIGURACION-CONTROL-PLANE-v1.0.md.
    await page.goBack();
    await expect(page).toHaveURL(/\/dashboard\/inventory/);
    await expect(page.locator('input[value="901555666"]')).toHaveCount(0);
    await expect(drawer).toHaveCount(0);
  });

  test('«Ir al inicio de sesión completo» carga el ingreso visible', async ({ page }) => {
    const state = createSessionRecoveryMockState();
    await setupSessionRecoveryMocks(page, state);
    await loginViaUi(page);
    await page.goto('/dashboard/inventory?tab=suppliers');
    const main = page.locator('main');
    await expect(main.getByRole('heading', { name: 'Proveedores' })).toBeVisible();

    state.refreshBlocked = true;
    state.sessionExpired = true;
    await main.getByRole('button', { name: 'Actualizar' }).click();
    await page
      .getByRole('dialog', { name: 'Vuelve a iniciar sesión' })
      .getByRole('button', { name: 'Ir al inicio de sesión completo' })
      .click();

    await expect(page).toHaveURL(/\/auth\/login$/);
    await expect(page.getByRole('heading', { name: /bienvenido a/i })).toBeVisible();
  });
});

test.describe('Portal — cierre de sesión que falla', () => {
  const failure = (page: Page) =>
    page.getByRole('alertdialog', { name: '¿Reintentar el cierre de sesión?' });

  async function logout(page: Page): Promise<void> {
    await page.getByRole('button', { name: 'Menú de usuario' }).click();
    await page.getByRole('menuitem', { name: 'Cerrar sesión' }).click();
  }

  test('con un 503 lo dice y sigue en la pantalla; al reintentar llega al ingreso', async ({
    page,
  }) => {
    await setupSessionRecoveryMocks(page, createSessionRecoveryMockState());
    let attempts = 0;
    await page.route('**/api/v1/auth/logout', (route) =>
      route.fulfill({ status: ++attempts === 1 ? 503 : 200, json: { data: {} } }),
    );
    await loginViaUi(page);

    await logout(page);

    await expect(failure(page)).toContainText(
      'No se pudo cerrar la sesión. Sigue abierta en este equipo.',
    );
    await expect(failure(page).getByRole('button', { name: 'Seguir aquí' })).toBeFocused();
    await expect(page).toHaveURL(/\/dashboard$/);

    await failure(page).getByRole('button', { name: 'Reintentar' }).click();
    await expect(page).toHaveURL(/\/auth\/login/);
    expect(attempts).toBe(2);
  });

  test('si la sesión ya no existe, termina en el ingreso sin avisos', async ({ page }) => {
    const state = createSessionRecoveryMockState();
    await setupSessionRecoveryMocks(page, state);
    await page.route('**/api/v1/auth/logout', (route) => route.fulfill({ status: 401, json: {} }));
    await loginViaUi(page);
    state.refreshBlocked = true;

    await logout(page);

    await expect(page).toHaveURL(/\/auth\/login/);
    await expect(failure(page)).toBeHidden();
  });

  test('con un 403 cierra con la cookie de renovación y llega al ingreso sin avisos', async ({
    page,
  }) => {
    await setupSessionRecoveryMocks(page, createSessionRecoveryMockState());
    const closeHeaders: Record<string, string>[] = [];
    await page.route('**/api/v1/auth/logout', (route) => route.fulfill({ status: 403, json: {} }));
    await page.route('**/api/v1/auth/session/close', (route) => {
      closeHeaders.push(route.request().headers());
      return route.fulfill({ status: 204 });
    });
    await loginViaUi(page);

    await logout(page);

    await expect(page).toHaveURL(/\/auth\/login/);
    await expect(failure(page)).toBeHidden();
    expect(closeHeaders).toHaveLength(1);
    expect(closeHeaders[0]).toMatchObject({
      'x-requested-with': 'XMLHttpRequest',
      'x-tenant-slug': expect.any(String),
    });
  });
});
