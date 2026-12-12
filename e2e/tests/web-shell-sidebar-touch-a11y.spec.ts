/**
 * Evidencia G6 residual: targets táctiles ≥44 px (getBoundingClientRect) +
 * capturas autenticadas 375/1440 claro/oscuro + anillo focus-visible.
 *
 * SEGURIDAD: sesión vía mocks E2E (sin PII real ni credenciales productivas).
 */
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { evidenceDir } from './helpers/evidence';
import { DASHBOARD_TENANTS, loginToDashboard, setupWebApiMocks } from './helpers/web-api-mocks';

const EVIDENCE_DIR = evidenceDir('quality/evidence-web-shell-sidebar-touch');

async function openMobileSidebar(page: Page) {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.getByRole('button', { name: 'Abrir menú' }).click();
  // §3.6 (B1b): abierto bajo `lg`, el cajón es un `dialog` modal, ya no un `complementary`.
  await expect(
    page.getByRole('dialog', { name: 'Navegación principal' }).getByRole('button', {
      name: 'Cerrar menú',
    }),
  ).toBeVisible();
}

async function measureBox(locator: ReturnType<Page['locator']>) {
  const box = await locator.boundingBox();
  expect(box, 'boundingBox disponible').toBeTruthy();
  return box!;
}

test.describe('Web shell sidebar — touch targets + evidencia visual', () => {
  // §3.6 y §3.7: los controles miden 40 px con puntero fino y 44 con `pointer-coarse`; el objetivo táctil se mide con puntero grueso.
  test.use({ hasTouch: true });

  test.beforeEach(
    setupWebApiMocks({
      tenants: DASHBOARD_TENANTS.filter((tenant) => tenant.status === 'ACTIVE'),
      onUnhandledApiRoute: '404',
    }),
  );

  test('CA-T1: hitboxes ≥ 44×44 px a 375 + capturas claro/oscuro/focus', async ({ page }) => {
    await loginToDashboard(page);
    await openMobileSidebar(page);

    const sidebar = page.getByRole('dialog', { name: 'Navegación principal' });
    const closeBtn = sidebar.getByRole('button', { name: 'Cerrar menú' });
    const closeBox = await measureBox(closeBtn);
    expect(closeBox.width, 'cierre ancho').toBeGreaterThanOrEqual(44);
    expect(closeBox.height, 'cierre alto').toBeGreaterThanOrEqual(44);

    const asideBrand = sidebar.locator('a[href="/dashboard"]').first();
    const brandBox = await measureBox(asideBrand);
    expect(brandBox.height, 'marca alto').toBeGreaterThanOrEqual(44);

    const navLink = page
      .getByRole('navigation', { name: 'Menú principal' })
      .getByRole('link')
      .first();
    const navBox = await measureBox(navLink);
    expect(navBox.height, 'nav alto').toBeGreaterThanOrEqual(44);

    await page.screenshot({
      path: path.join(EVIDENCE_DIR, '375-light-sidebar-open.png'),
      fullPage: false,
    });

    await closeBtn.focus();
    await page.screenshot({
      path: path.join(EVIDENCE_DIR, '375-light-focus-close.png'),
      fullPage: false,
    });

    await page.evaluate(() => {
      document.documentElement.classList.add('dark');
    });
    await page.screenshot({
      path: path.join(EVIDENCE_DIR, '375-dark-sidebar-open.png'),
      fullPage: false,
    });

    await closeBtn.focus();
    await page.screenshot({
      path: path.join(EVIDENCE_DIR, '375-dark-focus-close.png'),
      fullPage: false,
    });

    await page.evaluate(() => {
      document.documentElement.classList.remove('dark');
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/dashboard');
    await expect(page.getByRole('heading', { name: 'Centro de control' })).toBeVisible();

    await page.screenshot({
      path: path.join(EVIDENCE_DIR, '1440-light-shell.png'),
      fullPage: false,
    });

    await page.evaluate(() => {
      document.documentElement.classList.add('dark');
    });
    await page.screenshot({
      path: path.join(EVIDENCE_DIR, '1440-dark-shell.png'),
      fullPage: false,
    });

    const userMenu = page.getByRole('button', { name: 'Menú de usuario' });
    await userMenu.focus();
    await page.screenshot({
      path: path.join(EVIDENCE_DIR, '1440-dark-focus-user-menu.png'),
      fullPage: false,
    });
  });
});
