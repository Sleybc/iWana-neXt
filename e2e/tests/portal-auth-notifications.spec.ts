import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

function setupPortalApiMocks() {
  return async ({ page }: { page: import('@playwright/test').Page }) => {
    let isLoggedIn = false;

    await page.route('**/api/v1/**', async (route) => {
      const request = route.request();
      const url = request.url();
      const method = request.method();

      if (url.includes('/tenants/public-branding') && method === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: {
              displayName: 'Portal Demo',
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

      if (url.includes('/auth/login') && method === 'POST') {
        isLoggedIn = true;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: { accessToken: 'portal-mock-token' } }),
        });
        return;
      }

      if (url.includes('/auth/me') && method === 'GET') {
        if (!isLoggedIn) {
          await route.fulfill({
            status: 401,
            contentType: 'application/json',
            body: JSON.stringify({ code: 'UNAUTHORIZED', message: 'No autenticado' }),
          });
          return;
        }

        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: {
              sub: '2f145de2-aaaa-4abc-9e08-3b768a194777',
              email: 'sha256:subscriber-hash',
              role: 'ADMIN',
              tenantId: 'tenant-portal-1',
              schemaName: 'tenant_isp_demo',
              jti: 'portal-jti-1',
              type: 'tenant',
            },
          }),
        });
        return;
      }

      if (url.match(/\/users\/[^/]+$/) && method === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: {
              id: '2f145de2-aaaa-4abc-9e08-3b768a194777',
              email: 'admin@portal-demo.test',
              role: 'ADMIN',
              status: 'ACTIVE',
              firstName: 'Portal',
              lastName: 'Admin',
              avatarUrl: null,
              mfaEnabled: false,
              emailVerified: true,
              createdAt: '2026-03-13T12:00:00.000Z',
            },
          }),
        });
        return;
      }

      // ADR-120 ola 7 (D-9): los avisos de auditoría y la ficha de la empresa se deciden por clave.
      if (url.includes('/access-control/me/effective-permissions') && method === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: {
              userId: '2f145de2-aaaa-4abc-9e08-3b768a194777',
              role: 'ADMIN',
              effectivePermissions: [
                'settings.read',
                'audit.logs.read',
                'tenant.read',
                'tenant.summary.read',
              ],
              recoveryPermissions: [],
              profileSources: [],
            },
          }),
        });
        return;
      }

      if (url.includes('/tenants/me/summary') && method === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: {
              tenant: {
                id: 'tenant-portal-1',
                name: 'ISP Prueba Colombia',
                slug: 'isp-demo',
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
                configuredUsers: 5,
                mfaCoverage: null,
                pendingAlerts: 1,
                auditEventsLast7d: 1,
              },
              alerts: [],
            },
          }),
        });
        return;
      }

      if (url.includes('/tenants/me') && method === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: {
              id: 'tenant-portal-1',
              name: 'ISP Prueba Colombia',
              slug: 'isp-demo',
              status: 'ACTIVE',
              contactEmail: 'contacto@portal-demo.test',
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

      if (url.includes('/audit-logs') && method === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: [
              {
                id: 'audit-1',
                tenantId: 'tenant-portal-1',
                userId: 'user-1',
                action: 'LOGIN',
                entityType: 'User',
                entityId: 'user-1',
                oldValue: null,
                newValue: { status: 'authenticated' },
                ipAddress: null,
                userAgent: null,
                requestId: 'req-1',
                createdAt: '2026-03-13T12:30:00.000Z',
              },
            ],
          }),
        });
        return;
      }

      if (url.includes('/dashboard/summary') && method === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: {
              tenantName: 'ISP Prueba Colombia',
              activeSubscribers: 42,
              pendingInstallations: 3,
              overdueInvoices: 1,
              uptimePercent: 99.5,
              alerts: [],
            },
          }),
        });
        return;
      }

      if (url.endsWith('/auth/logout') && method === 'POST') {
        isLoggedIn = false;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: { message: 'Sesion cerrada correctamente.' } }),
        });
        return;
      }

      if (url.endsWith('/auth/refresh') && method === 'POST') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: { accessToken: 'portal-mock-token' } }),
        });
        return;
      }

      await route.fulfill({
        status: 404,
        contentType: 'application/json',
        body: JSON.stringify({ code: 'E2E_UNMOCKED', message: route.request().url() }),
      });
    });
  };
}

test.describe('Portal auth + notifications', () => {
  test.beforeEach(setupPortalApiMocks());

  test('login tenant -> dashboard -> notificaciones -> logout', async ({ page }) => {
    await page.goto('/auth/login');

    // Esperar que el formulario del portal sea visible antes de scanear
    await expect(page.getByRole('heading', { name: /bienvenido a/i })).toBeVisible();
    await page.waitForLoadState('networkidle');

    // Validación WCAG 2.1 AA en página de login del portal
    const loginA11y = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
    expect(loginA11y.violations).toEqual([]);

    await page.getByPlaceholder('ejemplo: empresa-demo').fill('isp-demo');
    await page.getByLabel(/correo electrónico/i).fill('admin@test-isp.co');
    await page.getByPlaceholder('••••••••').fill('Password123!');
    await page.getByRole('button', { name: 'Ingresar' }).click();

    await expect(page).toHaveURL(/\/dashboard/);
    await expect(
      page.getByRole('heading', { level: 1, name: 'ISP Prueba Colombia' }),
    ).toBeVisible();
    await expect(page.getByText(/Última lectura:/)).toBeVisible();
    await page.waitForLoadState('networkidle');

    // Validación WCAG 2.1 AA en dashboard del portal
    const dashboardA11y = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
    expect(dashboardA11y.violations).toEqual([]);

    // Check básico de navegación en dashboard autenticado.
    await expect(
      page.getByRole('heading', { level: 1, name: 'ISP Prueba Colombia' }),
    ).toBeVisible();

    // §3.7 y §3.38: «Notificaciones» es ahora la campana «Actividad reciente»: un popover `dialog`, sin región propia.
    await page.getByRole('button', { name: /^Actividad reciente/ }).click();
    const activity = page.getByRole('dialog', { name: 'Actividad reciente' });
    await expect(activity).toBeVisible();
    await expect(activity.getByText('Inicio de sesión', { exact: true })).toBeVisible();

    await page.getByRole('button', { name: 'Menú de usuario' }).click();
    await page.getByRole('menuitem', { name: 'Cerrar sesión' }).click();

    await expect(page).toHaveURL(/\/auth\/login/);
    await expect(page.getByRole('heading', { name: /bienvenido a/i })).toBeVisible();
  });
});
