/**
 * Paridad táctil del shell portal: hitboxes ≥ 44 px + capturas 375/1440.
 * SEGURIDAD: sesión mock (sin PII real ni credenciales productivas).
 */
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { mockEffectivePermissions } from './helpers/effective-permissions';
import { evidenceDir } from './helpers/evidence';
import { seedPortalSession } from './helpers/portal-session';

const MOCK_TENANT_SLUG = 'isp-demo';
const MOCK_ACCESS_TOKEN =
  'eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.' +
  btoa(
    JSON.stringify({
      sub: 'user-uuid-admin-test',
      email: 'hash-admin-test',
      role: 'ADMIN',
      tenantId: 'tenant-uuid-test',
      schemaName: 'tenant_test_isp',
      jti: 'jti-shell-touch-1',
      type: 'tenant',
      exp: Math.floor(Date.now() / 1000) + 900,
    }),
  ) +
  '.fakesig';

const EVIDENCE_DIR = evidenceDir('quality/evidence-portal-shell-touch');

async function setupShellMocks(page: Page) {
  await page.route('**/api/v1/**', async (route) => {
    const method = route.request().method();
    const pathname = new URL(route.request().url()).pathname;
    const json = async (body: unknown, status = 200) =>
      route.fulfill({
        status,
        contentType: 'application/json',
        body: JSON.stringify(body),
      });

    if (pathname.endsWith('/tenants/public-branding') && method === 'GET') {
      await json({
        data: {
          displayName: 'ISP Prueba',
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
      return;
    }

    if (pathname.endsWith('/auth/me') && method === 'GET') {
      await json({
        data: {
          sub: 'user-uuid-admin-test',
          email: 'hash-admin-test',
          role: 'ADMIN',
          tenantId: 'tenant-uuid-test',
          schemaName: 'tenant_test_isp',
          jti: 'jti-shell-touch-1',
          type: 'tenant',
        },
      });
      return;
    }

    if (pathname.match(/\/users\/[^/]+$/) && method === 'GET') {
      await json({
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
      });
      return;
    }

    if (pathname.endsWith('/tenants/me') && method === 'GET') {
      await json({
        data: {
          id: 'tenant-uuid-test',
          name: 'ISP Prueba',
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

    await route.fulfill({
      status: 404,
      contentType: 'application/json',
      body: JSON.stringify({ code: 'E2E_UNMOCKED', message: pathname }),
    });
  });
}

async function measureBox(locator: ReturnType<Page['locator']>) {
  const box = await locator.boundingBox();
  expect(box, 'boundingBox disponible').toBeTruthy();
  return box!;
}

test.describe('Portal shell — touch targets + evidencia visual', () => {
  // §3.6 y §3.7: los controles miden 40 px con puntero fino y 44 con `pointer-coarse`; el objetivo táctil se mide con puntero grueso.
  test.use({ hasTouch: true });

  test.beforeEach(async ({ page }) => {
    await seedPortalSession(page, {
      token: MOCK_ACCESS_TOKEN,
      tenantSlug: MOCK_TENANT_SLUG,
    });
    await setupShellMocks(page);
    // ADR-120 ola 8 (D-8): el botón «Buscar» del encabezado sale de `portal.search.use`, no del rol ADMIN.
    await mockEffectivePermissions(page, {
      userId: 'user-uuid-admin-test',
      role: 'ADMIN',
      // §3.7 (v2.10): la campana «Actividad reciente» no se dibuja sin `audit.logs.read`.
      effectivePermissions: ['portal.search.use', 'audit.logs.read'],
    });
  });

  test('hitboxes ≥ 44 px a 375 + capturas claro/oscuro', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/dashboard');
    await expect(page.getByRole('button', { name: 'Abrir menú' })).toBeVisible();

    const openMenu = page.getByRole('button', { name: 'Abrir menú' });
    const openBox = await measureBox(openMenu);
    expect(openBox.width).toBeGreaterThanOrEqual(44);
    expect(openBox.height).toBeGreaterThanOrEqual(44);

    const search = page.getByRole('button', { name: 'Buscar' });
    const searchBox = await measureBox(search);
    expect(searchBox.width).toBeGreaterThanOrEqual(44);
    expect(searchBox.height).toBeGreaterThanOrEqual(44);

    const theme = page.getByRole('button', { name: /Cambiar a tema/i });
    const themeBox = await measureBox(theme);
    expect(themeBox.width).toBeGreaterThanOrEqual(44);
    expect(themeBox.height).toBeGreaterThanOrEqual(44);

    // §3.7 y §3.38: un solo nombre, «Actividad reciente» más su estado (antes «Notificaciones»).
    const bell = page.getByRole('button', { name: /^Actividad reciente/ });
    const bellBox = await measureBox(bell);
    expect(bellBox.width).toBeGreaterThanOrEqual(44);
    expect(bellBox.height).toBeGreaterThanOrEqual(44);

    await openMenu.click();
    // §3.6 (B1b): abierto bajo `lg`, el cajón es un `dialog` modal, ya no un `complementary`.
    const sidebar = page.getByRole('dialog', { name: 'Navegación principal' });
    const closeBtn = sidebar.getByRole('button', { name: 'Cerrar menú' });
    const closeBox = await measureBox(closeBtn);
    expect(closeBox.width).toBeGreaterThanOrEqual(44);
    expect(closeBox.height).toBeGreaterThanOrEqual(44);

    // §3.7: la cabecera móvil ya no lleva el logo; el enlace al inicio es el de la cabecera del cajón.
    const brand = sidebar.locator('a[href="/dashboard"]').first();
    const brandBox = await measureBox(brand);
    expect(brandBox.height).toBeGreaterThanOrEqual(44);

    const navLink = page
      .getByRole('navigation', { name: 'Menú principal' })
      .getByRole('link')
      .first();
    const navBox = await measureBox(navLink);
    expect(navBox.height).toBeGreaterThanOrEqual(44);

    await page.screenshot({
      path: path.join(EVIDENCE_DIR, '375-light-sidebar-open.png'),
      fullPage: false,
    });

    await closeBtn.focus();
    await page.screenshot({
      path: path.join(EVIDENCE_DIR, '375-light-focus-close.png'),
      fullPage: false,
    });

    await page.evaluate(() => document.documentElement.classList.add('dark'));
    await page.screenshot({
      path: path.join(EVIDENCE_DIR, '375-dark-sidebar-open.png'),
      fullPage: false,
    });

    await page.evaluate(() => document.documentElement.classList.remove('dark'));
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/dashboard');
    await expect(page.getByRole('button', { name: 'Contraer menú lateral' })).toBeVisible();

    await page.screenshot({
      path: path.join(EVIDENCE_DIR, '1440-light-shell.png'),
      fullPage: false,
    });

    await page.evaluate(() => document.documentElement.classList.add('dark'));
    await page.getByRole('button', { name: 'Menú de usuario' }).focus();
    await page.screenshot({
      path: path.join(EVIDENCE_DIR, '1440-dark-focus-user-menu.png'),
      fullPage: false,
    });
  });
});
