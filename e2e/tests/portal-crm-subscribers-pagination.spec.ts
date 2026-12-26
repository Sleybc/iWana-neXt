/**
 * E2E — ADR-065 Ola 4 · piloto Suscriptores (paginación numerada).
 *
 * Recorrido: página → tamaño → filtro → deep-link. Orden por columna queda
 * cubierto en unit cuando `sortableFields` no está vacío (hoy BE [] — Ola 2).
 *
 * HTTP mockeado — no requiere backend. Sin PII real.
 */

import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';
import { CRM_SUBSCRIBER_KEYS } from './helpers/crm-subscriber-permissions';
import { mockEffectivePermissions } from './helpers/effective-permissions';
import { evidenceDir } from './helpers/evidence';
import { seedPortalSession } from './helpers/portal-session';

const MOCK_TOKEN =
  'eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.' +
  btoa(
    JSON.stringify({
      sub: 'user-admin-uuid-001',
      email: 'sha256:admin-hash-ficticio',
      role: 'ADMIN',
      tenantId: 'tenant-uuid-001',
      schemaName: 'tenant_prueba',
      jti: 'jti-test-001',
      type: 'tenant',
      exp: Math.floor(Date.now() / 1000) + 900,
    }),
  ) +
  '.fakesig';

const MOCK_TENANT = 'tenant-prueba';

/**
 * Aserción de cabecera de tenant, portada de
 * portal-settings-federated-shell.spec.ts:105-114: el cliente siempre
 * transporta el slug resuelto en X-Tenant-Slug.
 */
async function assertTenantHeader(route: import('@playwright/test').Route) {
  const headers = await route.request().allHeaders();
  expect(headers['x-tenant-slug']).toBe(MOCK_TENANT);
}

const MOCK_ME = {
  sub: 'user-admin-uuid-001',
  email: 'sha256:admin-hash-ficticio',
  role: 'ADMIN',
  tenantId: 'tenant-uuid-001',
  schemaName: 'tenant_prueba',
  jti: 'jti-test-001',
  type: 'tenant',
  passwordResetRequired: false,
};

function buildSubscriber(id: string, firstName: string, lastName: string) {
  return {
    id,
    personType: 'NATURAL',
    firstName,
    lastName,
    businessName: null,
    commercialName: null,
    documentType: 'CC',
    documentNumber: id,
    nit: null,
    email: `${id}@prueba.co`,
    phone: null,
    customerSegment: 'RESIDENTIAL',
    vatTreatment: 'STANDARD',
    status: 'ACTIVE',
    city: 'Bogotá',
    department: 'Cundinamarca',
    stratum: 3,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    deletedAt: null,
    externalId: null,
    createdBy: null,
  };
}

const PAGE1 = Array.from({ length: 20 }, (_, i) =>
  buildSubscriber(`sub-p1-${i}`, 'Ana', `PáginaUno${i}`),
);
const PAGE2 = Array.from({ length: 20 }, (_, i) =>
  buildSubscriber(`sub-p2-${i}`, 'Luis', `PáginaDos${i}`),
);
const PAGE3 = Array.from({ length: 5 }, (_, i) =>
  buildSubscriber(`sub-p3-${i}`, 'Eva', `PáginaTres${i}`),
);

function pageEnvelope(
  data: ReturnType<typeof buildSubscriber>[],
  page: number,
  limit: number,
  total: number,
) {
  const totalPages = Math.max(1, Math.ceil(total / limit));
  return {
    data,
    total,
    meta: {
      nextCursor: null,
      total,
      totalIsEstimate: false,
      page,
      limit,
      totalPages,
      hasMore: page < totalPages,
      mode: 'page',
      capabilities: { randomAccess: true, sortableFields: [] as string[] },
      sort: null,
    },
  };
}

async function seedSession(page: Page) {
  await seedPortalSession(page, { token: MOCK_TOKEN, tenantSlug: MOCK_TENANT });
  await mockEffectivePermissions(page, {
    userId: 'user-admin-uuid-001',
    role: 'ADMIN',
    effectivePermissions: [...CRM_SUBSCRIBER_KEYS.ADMIN],
  });
}

async function setupMocks(page: Page) {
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
            displayName: 'Tenant Prueba',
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

    if (url.includes('/auth/me') && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: MOCK_ME }),
      });
      return;
    }

    if (url.includes('/users/user-admin-uuid-001') && method === 'GET') {
      await assertTenantHeader(route);
      expect(method).toBe('GET');
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            id: 'user-admin-uuid-001',
            email: 'admin@tenant-prueba.co',
            role: 'ADMIN',
            status: 'ACTIVE',
            tenantId: 'tenant-uuid-001',
            mfaEnabled: true,
            mfaRequired: false,
            emailVerified: true,
            passwordResetRequired: false,
            firstName: 'Ana',
            lastName: 'Admin',
            phone: null,
            jobTitle: 'Administrador',
            documentType: null,
            documentNumber: null,
            avatarUrl: null,
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-01T00:00:00.000Z',
            deletedAt: null,
          },
        }),
      });
      return;
    }

    if (url.includes('/tenants/me') && method === 'GET' && !url.includes('/tenants/me/')) {
      await assertTenantHeader(route);
      expect(method).toBe('GET');
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            id: 'tenant-uuid-001',
            name: 'Tenant Prueba',
            slug: MOCK_TENANT,
            status: 'ACTIVE',
            contactEmail: 'admin@tenant-prueba.co',
            showTenantName: true,
          },
        }),
      });
      return;
    }

    if (url.includes('/audit-logs') && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [] }),
      });
      return;
    }

    if (url.includes('/tenants/me/summary') && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            id: 'tenant-uuid-001',
            slug: MOCK_TENANT,
            displayName: 'Tenant Prueba',
            status: 'ACTIVE',
          },
        }),
      });
      return;
    }

    if (url.includes('/notifications') && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [], meta: { nextCursor: null, total: 0 } }),
      });
      return;
    }

    if (new URL(url).pathname.endsWith('/crm/subscribers/queue-counts') && method === 'GET') {
      await assertTenantHeader(route);
      await route.fulfill({
        json: {
          active: 45,
          suspended: 0,
          contactPending: 0,
          fiscalIncomplete: 0,
          withoutLiveServices: 45,
          pendingActivation: 0,
        },
      });
      return;
    }

    // Matcher tolerante a querystring (page/size/status) — no usar url === exacto.
    if (
      url.includes('/crm/subscribers') &&
      !url.includes('/crm/subscribers/') &&
      method === 'GET'
    ) {
      const parsed = new URL(url);
      const pageNum = Number.parseInt(parsed.searchParams.get('page') ?? '1', 10) || 1;
      const limit = Number.parseInt(parsed.searchParams.get('limit') ?? '20', 10) || 20;
      await assertTenantHeader(route);
      expect(method).toBe('GET');
      expect(Number.isInteger(pageNum)).toBe(true);
      expect(limit).toBeGreaterThan(0);
      const status = parsed.searchParams.get('status');
      const search = parsed.searchParams.get('search');

      if (status === 'SUSPENDED' || search === 'sin-resultados') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(pageEnvelope([], 1, limit, 0)),
        });
        return;
      }

      const total = 45;
      let data = PAGE1;
      if (pageNum === 2) data = PAGE2;
      if (pageNum === 3) data = PAGE3;
      if (limit === 10 && pageNum === 1) {
        data = PAGE1.slice(0, 10);
      }

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(pageEnvelope(data, pageNum, limit, total)),
      });
      return;
    }

    await route.fulfill({
      status: 404,
      contentType: 'application/json',
      body: JSON.stringify({ code: 'E2E_UNMOCKED', message: url }),
    });
  });
}

const EVIDENCE_DIR = evidenceDir('informes/evidence/adr065-ola4-subscribers');

/**
 * Conteo visible del pie (CA-PAG v2-08).
 * Excluye el anuncio `sr-only`/`aria-live` (v2-26) — lección piloto #4 / H-E2E-01.
 * No extraer a helper compartido hasta Ola 5 (cosecha).
 */
function visiblePagerCount(page: Page, text: string) {
  return page.locator('p:not(.sr-only)').filter({ hasText: text });
}

/** Nombre del suscriptor dentro de la tabla visible, sin coincidir con la tarjeta responsive oculta. */
function subscriberTextInTable(page: Page, text: string) {
  return page
    .getByRole('table', { name: 'Listado de suscriptores' })
    .getByText(text, { exact: true });
}

/** Nombre del suscriptor dentro de la lista de tarjetas visible en móvil. */
function subscriberTextInMobileList(page: Page, text: string) {
  return page.getByRole('list', { name: 'Suscriptores' }).getByText(text, { exact: true });
}

/**
 * Captura evidencia con reintento ante errores transitorios de escritura en
 * Windows (open UNKNOWN). Los screenshots son artefacto de documentación, no
 * aserciones; un fallo transitorio no debe tumbar el recorrido.
 */
async function captureEvidence(page: Page, filename: string, maxAttempts = 3): Promise<void> {
  const target = path.join(EVIDENCE_DIR, filename);
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      await page.screenshot({ path: target, fullPage: true });
      return;
    } catch (screenshotError) {
      if (attempt === maxAttempts) {
        throw screenshotError;
      }
      await new Promise((resolve) => setTimeout(resolve, 400));
    }
  }
}

test.describe('ADR-065 Ola 4 — Suscriptores paginación numerada', () => {
  test('recorrido página · tamaño · filtro · deep-link', async ({ page }) => {
    await setupMocks(page);
    await seedSession(page);

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/dashboard/crm/subscribers');

    await expect(page.getByRole('heading', { name: 'Suscriptores' })).toBeVisible();
    await expect(subscriberTextInTable(page, 'Ana PáginaUno0')).toBeVisible();
    await expect(visiblePagerCount(page, 'Mostrando 1–20 de 45 suscriptores')).toBeVisible();
    await captureEvidence(page, '1280-page1-light.png');

    await page.getByRole('button', { name: 'Siguiente' }).click();
    await expect(page).toHaveURL(/page=2/);
    await expect(subscriberTextInTable(page, 'Luis PáginaDos0')).toBeVisible();
    await expect(subscriberTextInTable(page, 'Ana PáginaUno0')).toHaveCount(0);
    await expect(visiblePagerCount(page, 'Mostrando 21–40 de 45 suscriptores')).toBeVisible();
    await captureEvidence(page, '1280-page2-light.png');

    await page.goBack();
    await expect(page).toHaveURL(/\/dashboard\/crm\/subscribers(?:\?|$)/);
    await expect(page).not.toHaveURL(/page=2/);
    await expect(subscriberTextInTable(page, 'Ana PáginaUno0')).toBeVisible();

    const pageSizeSelect = page.getByRole('combobox', { name: 'Filas por página' });
    await pageSizeSelect.click();
    await page.getByRole('option', { name: '10' }).click();
    await expect(page).toHaveURL(/size=10/);
    await expect(page).not.toHaveURL(/page=/);
    await expect(pageSizeSelect).toHaveText('10');
    await expect(visiblePagerCount(page, 'Mostrando 1–10 de 45 suscriptores')).toBeVisible();

    await page.getByRole('button', { name: 'Más filtros' }).click();
    await page.getByRole('combobox', { name: 'Estado' }).click();
    await page.getByRole('option', { name: /Suspendido/i }).click();
    await page.getByRole('button', { name: 'Aplicar', exact: true }).click();
    await expect(page).toHaveURL(/queue=suspended/);
    await expect(page.getByText('No se encontraron resultados', { exact: true })).toBeVisible();
    // Se ofrece en la franja de filtros activos y en el vacío.
    const clearFromStrip = page
      .getByRole('group', { name: 'Filtros activos' })
      .getByRole('button', { name: 'Limpiar filtros' });
    await expect(clearFromStrip).toBeVisible();
    await captureEvidence(page, '1280-empty-filtered-light.png');

    await clearFromStrip.click();
    await page.goto('/dashboard/crm/subscribers?page=3');
    await expect(subscriberTextInTable(page, 'Eva PáginaTres0')).toBeVisible();
    await expect(visiblePagerCount(page, 'Mostrando 41–45 de 45 suscriptores')).toBeVisible();
    await captureEvidence(page, '1280-page3-partial-light.png');

    await page.emulateMedia({ colorScheme: 'dark' });
    await captureEvidence(page, '1280-page3-partial-dark.png');

    await page.setViewportSize({ width: 375, height: 812 });
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto('/dashboard/crm/subscribers?page=2');
    await expect(subscriberTextInMobileList(page, 'Luis PáginaDos0')).toBeVisible();
    // Exacto: el aria-live anuncia «Página 2 de 3. Mostrando…» (mismo choque H-E2E-01).
    await expect(page.getByText('Página 2 de 3', { exact: true })).toBeVisible();
    await captureEvidence(page, '375-page2-light.png');

    await page.emulateMedia({ colorScheme: 'dark' });
    await captureEvidence(page, '375-page2-dark.png');
  });
});
