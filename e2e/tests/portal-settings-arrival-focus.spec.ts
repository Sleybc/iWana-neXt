import { expect, test } from '@playwright/test';
import { seedPortalSession } from './helpers/portal-session';

// Sin traza: al capturarla, Playwright evalúa en la página como un gesto y la primera carga parece una navegación.
test.use({ trace: 'off' });

const DATA: Record<string, unknown> = {
  '/auth/me': {
    sub: 'user-arrival',
    email: 'hash-arrival',
    role: 'ADMIN',
    tenantId: 'tenant-arrival',
    schemaName: 'tenant_arrival',
    type: 'tenant',
    passwordResetRequired: false,
  },
  '/access-control/me/effective-permissions': {
    userId: 'user-arrival',
    role: 'ADMIN',
    effectivePermissions: ['settings.read', 'billing.invoices.read', 'taxation.simulate'],
    recoveryPermissions: [],
    profileSources: [],
  },
};

test('foco de llegada: no se mueve en la primera carga y va al título al navegar', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await seedPortalSession(page, { token: 'e30.e30.firma', tenantSlug: 'isp-arrival' });
  await page.route('**/api/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname.replace(/^.*\/api\/v1/, '');
    return path in DATA
      ? route.fulfill({ json: { data: DATA[path] } })
      : route.fulfill({ status: 404, json: { code: 'E2E_UNMOCKED' } });
  });

  // Ninguna evaluación antes de que la pantalla monte, por la misma razón: la propia página avisa por
  // consola cuando React ya tomó el título y quedó sin trabajo pendiente.
  await page.addInitScript(() => {
    const check = () => {
      const title = document.querySelector('h1');
      const mounted = title && Object.keys(title).some((key) => key.startsWith('__reactFiber'));
      if (mounted) requestIdleCallback(() => console.info('pantalla montada'));
      else setTimeout(check, 50);
    };
    check();
  });
  const mounted = page.waitForEvent('console', (message) => message.text() === 'pantalla montada');
  await page.goto('/dashboard/settings/rules?tab=tax-simulator');
  await mounted;
  const title = page.getByRole('heading', { level: 1 });
  await expect(title).toBeVisible();
  await expect(title).not.toBeFocused();

  await page
    .getByRole('navigation', { name: 'Secciones de Facturación e impuestos', exact: true })
    .getByRole('link', { name: 'Política de facturación' })
    .click();
  await expect(page.getByRole('heading', { level: 1, name: /facturación/i })).toBeFocused();
});
