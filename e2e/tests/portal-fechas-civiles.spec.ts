/**
 * E2E — las fechas sin hora (`YYYY-MM-DD`) se muestran en el día que envía el servidor.
 * El defecto solo aparece con el navegador al oeste de UTC, por eso se fija la zona: en un runner
 * en UTC las aserciones pasarían igual con el código roto. HTTP simulado; datos sintéticos.
 */
import { expect, test, type Page } from '@playwright/test';
import { CRM_SUBSCRIBER_KEYS } from './helpers/crm-subscriber-permissions';
import { seedPortalSession } from './helpers/portal-session';

test.use({ timezoneId: 'America/Bogota' });

const TENANT = 'qa-fechas-synthetic';
const CONTRACT_ID = '00000000-0000-4000-8000-000000000061';
const SUBSCRIBER_ID = '00000000-0000-4000-8000-000000000062';
const STAMP = '2026-10-30T10:00:00.000Z';

const actor = {
  sub: 'qa-fechas-user',
  role: 'ADMIN',
  tenantId: 'qa-fechas-tenant',
  schemaName: 'tenant_qa_fechas_synthetic',
  type: 'tenant',
};

async function setup(page: Page, handlers: Record<string, unknown>) {
  const payload = Buffer.from(
    JSON.stringify({ ...actor, exp: Math.floor(Date.now() / 1000) + 900 }),
  ).toString('base64url');
  const token = `eyJhbGciOiJSUzI1NiJ9.${payload}.synthetic`;
  const permissions = [
    ...CRM_SUBSCRIBER_KEYS.ADMIN,
    'commercial.catalog.read',
    'commercial.compatibility.read',
  ];

  await page.route('**/api/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname.replace('/api/v1', '');
    const wrap = (data: unknown) =>
      route.fulfill({
        json: {
          data,
          total: Array.isArray(data) ? data.length : 1,
          meta: {
            total: Array.isArray(data) ? data.length : 1,
            page: 1,
            limit: 20,
            totalPages: 1,
            nextCursor: null,
          },
        },
      });
    if (path === '/crm/billing-cycles') return route.fulfill({ json: [] });
    if (path in handlers) return wrap(handlers[path]);
    if (path === '/auth/refresh') return wrap({ accessToken: token });
    if (path === '/auth/me') return wrap(actor);
    if (path === `/users/${actor.sub}`)
      return wrap({ id: actor.sub, firstName: 'Usuario', lastName: 'Sintético', role: 'ADMIN' });
    if (path === '/tenants/me')
      return wrap({ id: actor.tenantId, name: 'Tenant sintético', slug: TENANT, status: 'ACTIVE' });
    if (path.endsWith('/effective-permissions'))
      return wrap({ effectivePermissions: permissions, isAdmin: true });
    return wrap([]);
  });
  await seedPortalSession(page, { token, tenantSlug: TENANT });
}

test('el detalle del servicio muestra el inicio y el fin en el día contratado', async ({
  page,
}) => {
  const contract = {
    id: CONTRACT_ID,
    tenantId: actor.tenantId,
    subscriberId: SUBSCRIBER_ID,
    quoteId: null,
    planId: 'qa-plan',
    planSnapshotJson: {
      name: 'Fibra sintética 300',
      technology: 'FTTH',
      basePrice: 80000,
      downloadSpeedMbps: 300,
      uploadSpeedMbps: 150,
    },
    status: 'ACTIVE',
    alias: 'Servicio sintético',
    customerSegment: 'RESIDENTIAL',
    serviceUsage: 'RESIDENTIAL',
    installationStratum: 3,
    installationAddress: null,
    installationCity: null,
    installationDepartment: null,
    vatSnapshot: null,
    additionalProductIds: [],
    additionalServiceIds: [],
    paymentMethod: null,
    billingCycle: null,
    // Primer día de mes y de año: un desfase de un día cambiaría también el mes o el año.
    startDate: '2027-01-01',
    endDate: '2027-12-01',
    deletedAt: null,
    createdAt: STAMP,
    updatedAt: STAMP,
  };
  const subscriber = {
    id: SUBSCRIBER_ID,
    personType: 'NATURAL',
    firstName: 'Cliente',
    lastName: 'Sintético',
    documentType: 'CC',
    documentNumber: '0000000061',
    customerSegment: 'RESIDENTIAL',
    status: 'ACTIVE',
    hasLiveContracts: true,
    privacyRestricted: false,
    contactPending: false,
    anonymizedAt: null,
    createdAt: STAMP,
    updatedAt: STAMP,
  };
  await setup(page, {
    [`/crm/contracts/${CONTRACT_ID}`]: contract,
    [`/crm/subscribers/${SUBSCRIBER_ID}/360`]: {
      subscriber,
      contacts: [],
      contracts: [contract],
      quotes: [],
      habeasData: [],
      arcoRequests: [],
      privacyMarks: [],
      timelineSeed: [],
      expedienteSummary: null,
    },
    [`/crm/subscribers/${SUBSCRIBER_ID}`]: subscriber,
  });
  await page.goto(`/dashboard/crm/subscribers/${SUBSCRIBER_ID}/services/${CONTRACT_ID}`);

  const main = page.getByRole('main');
  await expect(main.getByText('Fecha de inicio', { exact: true })).toBeVisible();
  // El valor exacto por fecha: el formato (abreviatura del mes) lo decide `formatCivilDay`.
  await expect(main.getByText(/^0?1 de ene(ro)?\.? de 2027$/)).toBeVisible();
  await expect(main.getByText(/^0?1 de dic(iembre)?\.? de 2027$/)).toBeVisible();
  // El día anterior a cada fecha es justo lo que pintaba el defecto.
  await expect(main.getByText(/31 de dic|30 de nov/)).toHaveCount(0);
});

test('la regla de reemplazo muestra «Desde» en el día registrado', async ({ page }) => {
  await setup(page, {
    '/commercial/compatibility-rules': [
      {
        id: 'qa-rule',
        ruleType: 'REPLACES',
        sourceItemId: 'qa-item-1',
        targetItemId: 'qa-item-2',
        sourceItemName: 'Equipo sintético A',
        targetItemName: 'Equipo sintético B',
        note: null,
        isActive: true,
        effectiveFrom: '2027-01-01',
        createdAt: STAMP,
        updatedAt: STAMP,
      },
    ],
  });
  await page.goto('/dashboard/settings/rules?tab=compatibility');

  const main = page.getByRole('main');
  // El nombre del ítem sale del catálogo, que aquí va vacío: basta con la fila.
  // Tabla o tarjetas según el ancho de la columna: se mira la copia que se ve.
  await expect(
    main.getByText('Ítem no disponible').filter({ visible: true }).first(),
  ).toBeVisible();
  // Antes salía «31/12/2026».
  await expect(
    main
      .getByText(/1\/0?1\/2027|1 de ene(ro)?\.? de 2027/)
      .filter({ visible: true })
      .first(),
  ).toBeVisible();
  await expect(main.getByText(/31\/12\/2026|31 de dic/)).toHaveCount(0);
});
