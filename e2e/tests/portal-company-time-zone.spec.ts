/**
 * Hora de la empresa en las pantallas de Comercial y Tareas (ola 1 de adopción de flujos, CA-1 y CA-3).
 *
 * El navegador y la empresa no comparten zona en estos casos: lo que se lee, se escribe y se envía
 * es la pared de la empresa, nunca la del navegador. HTTP simulado; sin PII.
 */
import { expect, test, type Page, type Request } from '@playwright/test';
import type { TaskLinks } from '../../packages/shared/src/contracts/operations/tasks-detail';
import {
  COMPANY_TIME_ZONE,
  companyDay,
  companyInstant,
  mockCompanyZone,
} from './helpers/company-time';
import { seedSession, setupMocks } from './helpers/consola-ot-fixtures';
import { mockEffectivePermissions } from './helpers/effective-permissions';

const LIST_META = {
  nextCursor: null,
  total: 1,
  totalIsEstimate: false,
  page: 1,
  limit: 20,
  totalPages: 1,
  hasMore: false,
  mode: 'page',
  capabilities: { randomAccess: true, sortableFields: [] as string[] },
  sort: null,
};

const json = (body: unknown, status = 200) => ({
  status,
  contentType: 'application/json',
  body: JSON.stringify(body),
});

async function grantPermissions(page: Page, effectivePermissions: string[]) {
  await mockEffectivePermissions(page, {
    userId: 'user-tech-uuid-consola-ola1',
    role: 'ADMIN',
    effectivePermissions,
  });
}

test.describe('CA-1 · promoción editada con el navegador en Bogotá', () => {
  test.use({ timezoneId: 'America/Bogota' });

  // Fin del 30 de abril en Bogotá (23:59:59 UTC−5); en UTC ya es el 1 de mayo.
  const PROMOTION = {
    id: 'promo-ca1',
    tenantId: 'tenant-uuid-test',
    name: 'Promoción abril CA1',
    code: 'ABRIL-CA1',
    description: null,
    discountType: 'PERCENTAGE',
    discountValue: '25.00',
    appliesTo: 'ALL',
    targetItemId: null,
    targetBundleId: null,
    targetSegments: null,
    maxUses: null,
    currentUses: 0,
    validFrom: '2026-04-01T05:00:00.000Z',
    validTo: '2026-05-01T04:59:59.000Z',
    isActive: true,
    createdBy: 'user-uuid-admin-test',
    createdAt: '2026-03-01T00:00:00.000Z',
    updatedAt: '2026-03-01T00:00:00.000Z',
  };

  test('la vigencia mostrada es la guardada y el PATCH no lleva fechas', async ({ page }) => {
    await setupMocks(page);
    await seedSession(page);
    await grantPermissions(page, [
      'commercial.catalog.read',
      'commercial.catalog.manage',
      'commercial.offers.read',
      'commercial.prices.read',
      'commercial.pricing.manage',
    ]);
    const patches: Request[] = [];
    await page.route('**/api/v1/commercial/**', async (route) => {
      const request = route.request();
      const { pathname } = new URL(request.url());
      if (request.method() === 'PATCH' && pathname.endsWith('/commercial/promotions/promo-ca1')) {
        patches.push(request);
        return route.fulfill(json({ data: PROMOTION }));
      }
      if (request.method() === 'GET' && pathname.endsWith('/commercial/promotions')) {
        return route.fulfill(json({ data: [PROMOTION], meta: LIST_META }));
      }
      if (request.method() === 'GET' && pathname.endsWith('/commercial/dashboard/summary')) {
        return route.fulfill(
          json({
            plansCount: 0,
            activePlansCount: 0,
            productsCount: 0,
            activeProductsCount: 0,
            servicesCount: 0,
            activeServicesCount: 0,
            bundlesCount: 0,
            activeBundlesCount: 0,
            promotionsCount: 1,
            activePromotionsCount: 1,
            compatibilityRulesCount: 0,
            activeCompatibilityRulesCount: 0,
            taxRulesCount: 0,
            activeTaxRulesCount: 0,
            missingPricePlansCount: 0,
            missingPriceProductsCount: 0,
            missingPriceServicesCount: 0,
            bundlesExpiringSoonCount: 0,
            promotionsExpiringSoonCount: 0,
          }),
        );
      }
      return route.fulfill(
        json({ data: [], meta: { ...LIST_META, total: 0 }, total: 0, page: 1, limit: 20 }),
      );
    });
    await mockCompanyZone(page, COMPANY_TIME_ZONE);
    await page.setViewportSize({ width: 1280, height: 900 });

    await page.goto('/dashboard/commercial?tab=promotions');
    // La vigencia se deriva en la zona de la empresa: el apoyo de la insignia dice «Venció el 30 abr
    // 2026» (formato `d mmm aaaa` de §3.40, «Ola 3»), no el 1 de mayo de UTC.
    const row = page.getByRole('row', { name: /Promoción abril CA1/ });
    await expect(row).toContainText('Vencida');
    await expect(row).toContainText('Venció el 30 abr 2026');
    await expect(row).not.toContainText('1 may 2026');

    await page.getByRole('button', { name: 'Editar promoción Promoción abril CA1' }).click();
    const peek = page.getByRole('dialog', { name: 'Editar promoción' });
    await expect(peek.getByText('30/04/2026')).toBeVisible();
    await expect(peek.getByText('01/05/2026')).toHaveCount(0);

    await peek.getByLabel('Nombre').fill('Promoción abril CA1 renombrada');
    await peek.getByRole('button', { name: 'Guardar' }).click();

    await expect.poll(() => patches.length).toBe(1);
    const body = patches[0]!.postDataJSON() as Record<string, unknown>;
    expect(body).toMatchObject({ name: 'Promoción abril CA1 renombrada' });
    expect(body).not.toHaveProperty('validTo');
    expect(body).not.toHaveProperty('validFrom');
  });
});

test.describe('CA-3 · tarea con vencimiento 09:00 en la empresa, navegador en Los Ángeles', () => {
  test.use({ timezoneId: 'America/Los_Angeles' });

  test('envía 14:00Z y se lee 09:00 en Tareas', async ({ page }) => {
    await setupMocks(page);
    await seedSession(page);
    await grantPermissions(page, [
      'operations.tasks.read',
      'operations.tasks.create',
      'operations.tasks.assign',
    ]);
    // Lunes a viernes no importa: el día es el de la empresa dentro de 3 días y siempre hay 09:00.
    const day = companyDay(3, COMPANY_TIME_ZONE);
    const expectedInstant = companyInstant(day, 9, 0, COMPANY_TIME_ZONE);
    expect(expectedInstant).toMatch(/T14:00:00\.000Z$/);

    const created: Record<string, unknown> = {};
    const task = () => ({
      id: 'aaaaaaaa-0000-4000-8000-000000000003',
      taskNumber: 'TSK-CA3',
      type: 'INTERNAL_OPERATION',
      status: 'OPEN',
      priority: 'NORMAL',
      title: 'Revisar nodo CA3',
      responsibleRefId: 'user-ca3',
      responsibleLabel: 'Ana Responsable',
      recipientType: 'INTERNAL_AREA',
      recipientRefId: 'operations-area',
      recipientLabel: 'Operaciones',
      executionMode: 'DUE_DATE',
      scheduledRequired: false,
      dueAt: created['dueAt'] ?? null,
      createdAt: '2026-12-16T10:00:00.000Z',
    });
    await page.route('**/api/v1/users/search**', (route) =>
      route.fulfill(
        json({
          data: [{ id: 'user-ca3', label: 'Ana Responsable', sublabel: 'ana@prueba.test' }],
          total: 1,
        }),
      ),
    );
    await page.route(
      /\/api\/v1\/tasks\/aaaaaaaa-0000-4000-8000-000000000003\/(timeline|assignment-history)$/,
      (route) => route.fulfill(json([])),
    );
    await page.route(/\/api\/v1\/tasks\/aaaaaaaa-0000-4000-8000-000000000003\/links$/, (route) =>
      route.fulfill(
        json({
          visit: { state: 'NONE' },
          executionOrder: { state: 'NONE' },
          supportTicket: { state: 'NONE' },
        } satisfies TaskLinks),
      ),
    );
    await page.route(/\/api\/v1\/tasks\/aaaaaaaa-0000-4000-8000-000000000003(\?.*)?$/, (route) =>
      route.request().method() === 'GET' ? route.fulfill(json(task())) : route.fallback(),
    );
    await page.route(/\/api\/v1\/tasks(\?.*)?$/, async (route) => {
      const request = route.request();
      if (request.method() === 'POST') {
        Object.assign(created, request.postDataJSON());
        return route.fulfill(json(task(), 201));
      }
      if (request.method() === 'GET') {
        return route.fulfill(
          json({
            data: created['dueAt'] ? [task()] : [],
            total: created['dueAt'] ? 1 : 0,
            page: 1,
            limit: 20,
            meta: { ...LIST_META, total: created['dueAt'] ? 1 : 0 },
          }),
        );
      }
      return route.fallback();
    });
    await mockCompanyZone(page, COMPANY_TIME_ZONE);
    await page.setViewportSize({ width: 1280, height: 900 });

    await page.goto('/dashboard/operations/tasks/new');
    await page.getByLabel('Título').fill('Revisar nodo CA3');
    await page.getByRole('combobox', { name: 'Modo de ejecución' }).click();
    await page.getByRole('option', { name: 'Con fecha límite', exact: true }).click();
    await page.locator('#task-due-at').fill(`${day}T09:00`);
    await page.getByRole('combobox', { name: 'Responsable' }).fill('Ana');
    await page.getByRole('option', { name: /Ana Responsable/ }).click();
    await page.getByRole('combobox', { name: 'Destinatario', exact: true }).click();
    await page.getByRole('option').first().click();
    await page.getByRole('button', { name: 'Crear tarea' }).click();

    await expect.poll(() => created['dueAt']).toBe(expectedInstant);

    // La tarea abre su detalle sobre la bandeja; al cerrarlo, «Vence» lleva 09:00 de la empresa.
    await expect(page).toHaveURL(
      /\/dashboard\/operations\/tasks\?.*taskId=aaaaaaaa-0000-4000-8000-000000000003/,
    );
    const drawer = page.getByRole('dialog');
    await expect(drawer.getByText('Revisar nodo CA3')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(drawer).toHaveCount(0);
    const due = page
      .getByRole('row', { name: /TSK-CA3/ })
      .getByRole('cell')
      .last()
      .locator('[title]');
    // El título de «Vence» es la fecha y hora completas en la zona de la empresa (el navegador diría 6:00 a. m.).
    await expect(due).toHaveAttribute('title', /\b0?9:00\b/);
    await expect(due).not.toHaveAttribute('title', /\b0?6:00\b/);
  });
});
