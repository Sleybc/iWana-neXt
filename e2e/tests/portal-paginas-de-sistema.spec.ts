/**
 * E2E — páginas de sistema del portal (contrato DS §3.17): dirección inexistente y pantalla que
 * falla. Los specs unitarios cubren cada componente; aquí se comprueba que Next los usa y que el
 * menú sigue en pie. HTTP simulado; datos sintéticos.
 */
import { expect, test, type Page } from '@playwright/test';
import { CRM_SUBSCRIBER_KEYS } from './helpers/crm-subscriber-permissions';
import { seedPortalSession } from './helpers/portal-session';

const TENANT = 'qa-sistema-synthetic';
const actor = {
  sub: 'qa-sistema-user',
  role: 'ADMIN',
  tenantId: 'qa-sistema-tenant',
  schemaName: 'tenant_qa_sistema_synthetic',
  type: 'tenant',
};

async function setup(page: Page, handlers: Record<string, unknown> = {}) {
  const payload = Buffer.from(
    JSON.stringify({ ...actor, exp: Math.floor(Date.now() / 1000) + 900 }),
  ).toString('base64url');
  const token = `eyJhbGciOiJSUzI1NiJ9.${payload}.synthetic`;
  await page.route('**/api/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname.replace('/api/v1', '');
    const wrap = (data: unknown) => route.fulfill({ json: { data } });
    if (path in handlers) return route.fulfill({ json: handlers[path] as object });
    if (path === '/auth/refresh') return wrap({ accessToken: token });
    if (path === '/auth/me') return wrap(actor);
    if (path === `/users/${actor.sub}`)
      return wrap({ id: actor.sub, firstName: 'Usuario', lastName: 'Sintético', role: 'ADMIN' });
    if (path === '/tenants/me')
      return wrap({ id: actor.tenantId, name: 'Tenant sintético', slug: TENANT, status: 'ACTIVE' });
    if (path.endsWith('/effective-permissions'))
      return wrap({ effectivePermissions: CRM_SUBSCRIBER_KEYS.ADMIN, isAdmin: true });
    return wrap([]);
  });
  await seedPortalSession(page, { token, tenantSlug: TENANT });
}

test('una dirección inexistente se explica en español y deja volver al inicio', async ({
  page,
}) => {
  await setup(page);
  const response = await page.goto('/dashboard/no-existe');

  expect(response?.status()).toBe(404);
  await expect(page.locator('html')).toHaveAttribute('lang', /^es/);
  await expect(
    page.getByRole('heading', { level: 1, name: 'No encontramos esta página' }),
  ).toBeVisible();
  await expect(page.getByRole('link', { name: 'Volver al inicio' })).toHaveAttribute(
    'href',
    '/dashboard',
  );
  await expect(page.getByText(/could not be found/i)).toHaveCount(0);
});

test('una pantalla que falla muestra el aviso en español y conserva el menú', async ({ page }) => {
  // Disparador: una respuesta fuera de contrato (estado de pago que no existe) rompe el pintado de
  // la agenda de corte. Si esa pantalla llega a tolerarlo, hay que cambiar el disparador.
  await setup(page, {
    '/crm/billing-cycles/cutoff-agenda': {
      date: '2026-12-01',
      items: [
        {
          contractId: '00000000-0000-4000-8000-000000000071',
          subscriberId: '00000000-0000-4000-8000-000000000072',
          subscriberDisplayName: 'Cliente sintético',
          planName: 'Fibra sintética 300',
          billingCycleDay: 5,
          cutoffDate: '2026-12-01',
          paymentState: 'ESTADO_INEXISTENTE',
          paymentPaidAmount: '0.00',
          paymentTotalAmount: '1.00',
        },
      ],
      meta: { total: 1, page: 1, limit: 25, totalPages: 1 },
      withoutCycleCount: 0,
    },
  });
  await page.goto('/dashboard/crm/subscribers/agenda-corte?date=2026-12-01');

  const heading = page.getByRole('heading', { level: 1, name: 'Algo salió mal' });
  await expect(heading).toBeVisible();
  // El lector anuncia el cambio de pantalla.
  await expect(heading).toBeFocused();
  await expect(page.getByRole('button', { name: 'Reintentar' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Volver al inicio' })).toBeVisible();
  // El fallo se queda en el área: el menú lateral sigue y permite ir a otra sección.
  await expect(
    page.locator('#sidebar').getByRole('link', { name: 'Suscriptores', exact: true }),
  ).toBeVisible();
  await expect(page.getByText(/couldn.t load|Application error/i)).toHaveCount(0);
});
