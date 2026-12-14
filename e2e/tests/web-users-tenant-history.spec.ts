import { expect, test, type Page } from '@playwright/test';
import { loginToDashboard, setupWebApiMocks, type WebTenantMock } from './helpers/web-api-mocks';

// Usuarios de empresa (`/users`): la empresa elegida sigue a la de la URL sin pedir la lista de
// empresas otra vez (0fb3f179). El historial del navegador solo la cambia entre entradas con otro
// `?tenant=`; el selector, en cambio, reemplaza la entrada (`router.replace`).

const tenantFor = (slug: string, name: string, createdAt: string): WebTenantMock => ({
  id: `tenant-${slug}`,
  name,
  slug,
  schemaName: `tenant_${slug}`,
  status: 'ACTIVE',
  contactEmail: `hash:contact-${slug}`,
  maxSubscribers: 100,
  settings: {},
  createdAt,
  updatedAt: createdAt,
});

// El API real ordena por createdAt DESC: A es la más reciente y la que se elige sin `?tenant=`.
const TENANTS = [
  tenantFor('alfa', 'Empresa Alfa', '2026-03-03T10:00:00.000Z'),
  tenantFor('beta', 'Empresa Beta', '2026-03-02T10:00:00.000Z'),
  tenantFor('gamma', 'Empresa Gamma', '2026-03-01T10:00:00.000Z'),
];

/** Usuarios ficticios por empresa; el número de filas difiere para que el conteo también lo pruebe. */
const USER_COUNT: Record<string, number> = { alfa: 1, beta: 2, gamma: 3 };

function usersOf(slug: string) {
  return Array.from({ length: USER_COUNT[slug] ?? 0 }, (_, index) => ({
    id: `user-${slug}-${index + 1}`,
    email: `operador${index + 1}@${slug}.example.test`,
    role: 'ADMIN',
    status: 'ACTIVE',
    tenantId: `tenant-${slug}`,
    mfaEnabled: true,
    mfaRequired: true,
    emailVerified: true,
    passwordResetRequired: false,
    lastLoginAt: null,
    createdAt: '2026-03-04T10:00:00.000Z',
    updatedAt: '2026-03-04T10:00:00.000Z',
    firstName: `Usuario ${slug}`,
    lastName: String(index + 1),
  }));
}

interface Traffic {
  /** Pedidos de la lista de empresas del selector (activas, tope del selector). */
  tenantListRequests: number;
  /** Empresa de cada pedido de la lista de usuarios, en orden. */
  usersRequestedFor: string[];
}

async function trackTraffic(page: Page): Promise<Traffic> {
  const traffic: Traffic = { tenantListRequests: 0, usersRequestedFor: [] };
  await page.route('**/api/v1/users?**', async (route) => {
    const slug = (await route.request().headerValue('x-tenant-slug')) ?? '';
    traffic.usersRequestedFor.push(slug);
    const items = usersOf(slug);
    await route.fulfill({
      json: { data: { data: items, meta: { nextCursor: null, total: items.length } } },
    });
  });
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (
      request.method() === 'GET' &&
      url.pathname === '/api/v1/tenants' &&
      url.searchParams.get('status') === 'ACTIVE'
    ) {
      traffic.tenantListRequests += 1;
    }
  });
  return traffic;
}

/**
 * Pedidos de la lista de empresas que hace el montaje de `/users`. `next dev` monta con Strict Mode (activo por
 * defecto) y el efecto de carga corre dos veces: 2 pedidos en dev, 1 en un build de producción (`E2E_WEB_PORT`).
 * Lo que el spec protege es que cambiar de empresa o recorrer el historial NO vuelva a pedirla, así que se
 * toma el conteo del montaje ya asentado (con su tope) y se exige que no crezca; no se relaja la aserción.
 */
const MOUNT_TENANT_LIST_REQUESTS_MAX = process.env['E2E_WEB_PORT']?.trim() ? 1 : 2;

async function settledMountRequests(page: Page, traffic: Traffic): Promise<number> {
  await page.waitForLoadState('networkidle');
  expect(traffic.tenantListRequests, 'el montaje pide la lista de empresas').toBeGreaterThanOrEqual(
    1,
  );
  expect(
    traffic.tenantListRequests,
    'tope del montaje (2 con Strict Mode en dev, 1 con build de producción)',
  ).toBeLessThanOrEqual(MOUNT_TENANT_LIST_REQUESTS_MAX);
  return traffic.tenantListRequests;
}

/** Selector y filas de la lista corresponden a la empresa dada. */
async function expectTenantShown(page: Page, slug: string) {
  const tenant = TENANTS.find((item) => item.slug === slug)!;
  await expect(page).toHaveURL(new RegExp(`/users\\?tenant=${slug}$`));
  await expect(page.getByRole('combobox', { name: 'Seleccionar empresa' })).toHaveText(tenant.name);
  const rows = page
    .getByRole('table', { name: 'Listado de usuarios de empresa' })
    .locator('tbody tr');
  await expect(rows).toHaveCount(USER_COUNT[slug]!);
  for (const user of usersOf(slug)) {
    await expect(rows.filter({ hasText: user.email })).toHaveCount(1);
  }
  await expect(
    page.getByText(`Mostrando ${USER_COUNT[slug]} de ${USER_COUNT[slug]} usuarios`),
  ).toBeVisible();
}

test.beforeEach(setupWebApiMocks({ tenants: TENANTS, onUnhandledApiRoute: '404' }));

test('el selector cambia la empresa, actualiza la URL y la lista, y no recarga las empresas', async ({
  page,
}) => {
  const traffic = await trackTraffic(page);
  await loginToDashboard(page);
  traffic.tenantListRequests = 0;
  traffic.usersRequestedFor.length = 0;

  await page.goto('/users');
  await expectTenantShown(page, 'alfa');
  const mountRequests = await settledMountRequests(page, traffic);

  for (const slug of ['beta', 'gamma', 'alfa']) {
    // `Select` del DS (B11): `combobox` con un `listbox` rotulado con su marcador y opciones `option`.
    await page.getByRole('combobox', { name: 'Seleccionar empresa' }).click();
    await page
      .getByRole('listbox', { name: 'Selecciona una empresa' })
      .getByRole('option', { name: TENANTS.find((item) => item.slug === slug)!.name })
      .click();
    await expectTenantShown(page, slug);
  }

  await page.waitForLoadState('networkidle');
  expect(traffic.tenantListRequests, 'cambiar de empresa no vuelve a pedir la lista').toBe(
    mountRequests,
  );
  expect(traffic.usersRequestedFor).toEqual(['alfa', 'beta', 'gamma', 'alfa']);
});

test('«Atrás» y «Adelante» restauran la empresa en el selector y en la lista sin recargar las empresas', async ({
  page,
}) => {
  const traffic = await trackTraffic(page);
  await loginToDashboard(page);
  traffic.tenantListRequests = 0;
  traffic.usersRequestedFor.length = 0;

  // Entrada inicial: A, con la lista de empresas pedida por el montaje.
  await page.goto('/users?tenant=alfa');
  await expectTenantShown(page, 'alfa');
  const mountRequests = await settledMountRequests(page, traffic);

  // Entradas nuevas del historial con otra empresa (pushState nativo, que Next sincroniza con
  // `useSearchParams`): lo mismo que haría un enlace interno a `/users?tenant=…`.
  for (const slug of ['beta', 'gamma']) {
    await page.evaluate(
      (next) => window.history.pushState(null, '', `/users?tenant=${next}`),
      slug,
    );
    await expectTenantShown(page, slug);
  }

  await page.goBack();
  await expectTenantShown(page, 'beta');
  await page.goBack();
  await expectTenantShown(page, 'alfa');
  await page.goForward();
  await expectTenantShown(page, 'beta');

  // Sin bucles: nada más se pide una vez asentada la página.
  await page.waitForLoadState('networkidle');
  expect(traffic.tenantListRequests, 'el historial no vuelve a pedir la lista').toBe(mountRequests);
  expect(traffic.usersRequestedFor).toEqual(['alfa', 'beta', 'gamma', 'beta', 'alfa', 'beta']);
});
