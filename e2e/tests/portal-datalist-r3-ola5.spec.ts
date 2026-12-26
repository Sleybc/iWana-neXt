/**
 * E2E — Facturación (ola 5, tramo 5a), con red simulada.
 *
 * R3 de `DataList`: `BillingTable` con `cards` deja la tabla y la lista de tarjetas en el DOM; a 1280 px la
 * lista va en `display:none` y a 390 px la tabla, sin nombres duplicados para el lector de pantalla. Los
 * cuatro listados con tarjetas son pagos, facturas, facturas por cliente y movimientos del estado de cuenta.
 * M4: inercia del shell bajo las capas de Facturación (diálogo «Registrar pago» y peek de la factura).
 * Los listados de Inventario y Comercial se cubren en sus propias specs.
 * HTTP mockeado — no requiere backend. Sin PII real.
 */

import { expect, test, type Page } from '@playwright/test';
import {
  expectControlHeights,
  expectDataListSingleCopy,
  expectTouchTargets,
} from './helpers/datalist-r3';
import { mockEffectivePermissions } from './helpers/effective-permissions';
import { CRM_SUBSCRIBER_KEYS } from './helpers/crm-subscriber-permissions';
import { seedPortalSession } from './helpers/portal-session';
import { expectShellLayerCycle } from './helpers/shell-inert';

const MOCK_TENANT = 'tenant-prueba';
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

const PAYMENT = {
  id: '66666666-6666-4666-8666-666666666666',
  tenantId: '22222222-2222-4222-8222-222222222222',
  subscriberId: '55555555-5555-4555-8555-555555555555',
  subscriberDisplayName: 'Cliente Sintético R3',
  method: 'TRANSFERENCIA',
  amount: '120000.00',
  paidAt: '2026-11-06',
  idempotencyKey: 'clave-sintetica',
  status: 'REGISTRADO',
  createdBy: '77777777-7777-4777-8777-777777777777',
  createdAt: '2026-11-06T12:00:00.000Z',
  allocatedAmount: '95000.00',
  unallocatedAmount: '25000.00',
};

const SUBSCRIBER_ID = PAYMENT.subscriberId;
const DOCUMENT_ID = '11111111-1111-4111-8111-111111111111';

const DOCUMENT = {
  id: DOCUMENT_ID,
  tenantId: PAYMENT.tenantId,
  periodId: '33333333-3333-4333-8333-333333333333',
  contractId: '44444444-4444-4444-8444-444444444444',
  subscriberId: SUBSCRIBER_ID,
  status: 'EMITIDO',
  number: 'DC-000101',
  issueDate: '2026-11-05',
  dueDate: '2026-11-19',
  periodStart: '2026-10-05',
  periodEnd: '2026-11-04',
  coveredStart: '2026-10-05',
  paymentState: 'PENDIENTE',
  buyerProtected: false,
  subtotal: '100.00',
  taxTotal: '19.00',
  total: '119.00',
  unbilledAdditionalCount: 0,
  blockingReason: null,
  buyerSnapshot: {
    displayName: 'Titular Sintético R3',
    documentType: 'NIT',
    documentNumber: '900000001',
    address: 'Calle Sintética 1',
    rutResponsibilities: ['R-99-PN'],
  },
  issuerSnapshot: { legalName: 'Operador Sintético', nit: '900000000' },
  createdAt: '2026-11-05T12:00:00.000Z',
  updatedAt: '2026-11-05T12:00:00.000Z',
  lines: [],
  paidAmount: '0.00',
  pendingAmount: '119.00',
};

const DOCUMENTS_BY_SUBSCRIBER = {
  subscriberId: SUBSCRIBER_ID,
  displayName: 'Cliente Agrupado R3',
  buyerProtected: false,
  documentCount: 2,
  overdueCount: 1,
  total: '238.00',
  pendingAmount: '119.00',
  oldestPendingDueDate: '2026-11-19',
};

const STATEMENT = {
  subscriberId: SUBSCRIBER_ID,
  buyerProtected: false,
  impersonationHold: false,
  totalInvoiced: '119.00',
  totalPaid: '0.00',
  totalCourtesy: '0.00',
  totalPending: '119.00',
  totalWithholding: '0.00',
  creditBalance: '0.00',
  documents: [DOCUMENT],
  payments: [PAYMENT],
  courtesies: [],
  contractSummaries: [],
};

const LEDGER = {
  subscriberId: SUBSCRIBER_ID,
  from: null,
  to: '2026-12-13',
  openingBalance: '0.00',
  closingBalance: '119.00',
  buyerProtected: false,
  rows: [
    {
      kind: 'DOCUMENTO',
      date: '2026-11-05',
      reference: 'DC-000101',
      debit: '119.00',
      credit: '0.00',
      balance: '119.00',
      documentId: DOCUMENT_ID,
      paymentId: null,
      dueDate: '2026-11-19',
      late: true,
    },
  ],
};

const SUBSCRIBER = {
  id: SUBSCRIBER_ID,
  tenantId: PAYMENT.tenantId,
  userId: null,
  partyId: null,
  privacyRestricted: false,
  anonymizedAt: null,
  anonymizedRequestId: null,
  status: 'ACTIVE',
  personType: 'NATURAL',
  customerSegment: 'RESIDENTIAL',
  documentType: 'CC',
  documentNumber: 'DOC-SINTETICO',
  firstName: 'Ada',
  lastName: 'Sintética',
  stratum: 3,
  birthDate: null,
  nit: null,
  nitVerificationDigit: null,
  businessName: null,
  commercialName: null,
  altContactName: null,
  altContactPhone: null,
  email: 'persona@example.invalid',
  phone: '0000000000',
  contactPending: false,
  whatsapp: null,
  vatTreatment: 'STANDARD',
  address: null,
  neighborhood: null,
  city: 'Ciudad sintética',
  department: 'Departamento sintético',
  postalCode: null,
  latitude: null,
  longitude: null,
  coverageNodeId: null,
  manualOverrideReason: null,
  externalId: null,
  createdBy: null,
  createdAt: '2026-10-20T10:00:00.000Z',
  updatedAt: '2026-10-20T10:00:00.000Z',
  deletedAt: null,
  vatResponsibility: null,
  rutResponsibilities: [],
  legalRepresentative: null,
  fiscalCompleteness: { complete: true, missing: [] },
  taxRegime: null,
  expedienteId: null,
};

const LIST_META = {
  nextCursor: null,
  total: 1,
  totalIsEstimate: false,
  page: 1,
  limit: 20,
  totalPages: 1,
  hasMore: false,
  mode: 'page',
  capabilities: { randomAccess: true, sortableFields: [] },
  sort: null,
};

const json = (body: unknown) => ({
  status: 200,
  contentType: 'application/json',
  body: JSON.stringify(body),
});

async function setupBillingMocks(page: Page) {
  await seedPortalSession(page, { token: MOCK_TOKEN, tenantSlug: MOCK_TENANT });
  await page.route('**/api/v1/**', async (route) => {
    const { pathname } = new URL(route.request().url());
    // `returnFullResponse`: el cliente espera el arreglo sin sobre.
    if (pathname.endsWith('/crm/billing-cycles')) {
      await route.fulfill(json([]));
      return;
    }
    if (pathname.endsWith('/billing/payments')) {
      await route.fulfill(json({ data: [PAYMENT], meta: LIST_META }));
      return;
    }
    if (pathname.endsWith('/billing/documents/by-subscriber')) {
      await route.fulfill(json({ data: [DOCUMENTS_BY_SUBSCRIBER], meta: LIST_META }));
      return;
    }
    if (pathname.endsWith('/billing/documents')) {
      await route.fulfill(json({ data: [DOCUMENT], meta: LIST_META }));
      return;
    }
    if (pathname.endsWith(`/billing/documents/${DOCUMENT_ID}`)) {
      await route.fulfill(json({ data: DOCUMENT }));
      return;
    }
    if (pathname.endsWith(`/billing/subscribers/${SUBSCRIBER_ID}/email-log`)) {
      await route.fulfill(json({ data: { subscriberId: SUBSCRIBER_ID, entries: [] } }));
      return;
    }
    if (pathname.endsWith(`/billing/subscribers/${SUBSCRIBER_ID}/statement/ledger`)) {
      await route.fulfill(json({ data: LEDGER }));
      return;
    }
    if (pathname.endsWith(`/billing/subscribers/${SUBSCRIBER_ID}/statement`)) {
      await route.fulfill(json({ data: STATEMENT }));
      return;
    }
    if (pathname.endsWith(`/crm/subscribers/${SUBSCRIBER_ID}/360`)) {
      await route.fulfill(
        json({
          data: {
            subscriber: SUBSCRIBER,
            contacts: [],
            contracts: [],
            quotes: [],
            habeasData: [],
            arcoRequests: [],
            privacyMarks: [],
            expedienteSummary: null,
            timelineSeed: [],
          },
        }),
      );
      return;
    }
    if (pathname.includes('/auth/me')) {
      await route.fulfill(
        json({
          data: {
            sub: 'user-admin-uuid-001',
            email: 'sha256:admin-hash-ficticio',
            role: 'ADMIN',
            tenantId: 'tenant-uuid-001',
            schemaName: 'tenant_prueba',
            jti: 'jti-test-001',
            type: 'tenant',
            passwordResetRequired: false,
          },
        }),
      );
      return;
    }
    if (pathname.includes('/tenants/me')) {
      await route.fulfill(
        json({
          data: {
            id: 'tenant-uuid-001',
            name: 'ISP Prueba',
            slug: MOCK_TENANT,
            showTenantName: true,
          },
        }),
      );
      return;
    }
    await route.fulfill(json({ data: [], meta: { nextCursor: null, total: 0 } }));
  });
  // Playwright evalúa primero la ruta registrada al final: el permiso va después del comodín.
  await mockEffectivePermissions(page, {
    userId: 'user-admin-uuid-001',
    role: 'ADMIN',
    effectivePermissions: [
      'billing.payments.read',
      'billing.payments.register',
      'billing.invoices.read',
      'billing.invoices.manage',
      ...CRM_SUBSCRIBER_KEYS.ADMIN,
    ],
  });
}

test.describe('Portal Facturación - DataList R3 (ola 5)', () => {
  test('pagos: la tabla a 1280 px y las tarjetas a 390 px, sin duplicados', async ({ page }) => {
    await setupBillingMocks(page);

    await page.goto('/dashboard/billing/payments');
    await expect(page.getByRole('heading', { name: 'Pagos', exact: true })).toBeVisible();

    await expectDataListSingleCopy(page, {
      table: 'Pagos registrados',
      list: 'Pagos registrados',
      sample: 'Cliente Sintético R3',
    });
  });

  test('facturas: la tabla a 1280 px y las tarjetas a 390 px, sin duplicados', async ({ page }) => {
    await setupBillingMocks(page);

    await page.goto('/dashboard/billing/documents');
    await expect(page.getByRole('heading', { name: 'Facturas', exact: true })).toBeVisible();

    await expectDataListSingleCopy(page, {
      table: 'Facturas',
      list: 'Facturas',
      sample: 'Titular Sintético R3',
      rowButton: 'Ver detalle de la factura DC-000101',
      cardButton: 'Más acciones de la factura DC-000101',
    });
  });

  test('facturas por cliente: la tabla a 1280 px y las tarjetas a 390 px, sin duplicados', async ({
    page,
  }) => {
    await setupBillingMocks(page);

    await page.goto('/dashboard/billing/documents?vista=clientes');
    await expect(page.getByRole('button', { name: 'Por cliente', pressed: true })).toBeVisible();

    await expectDataListSingleCopy(page, {
      table: 'Facturas por cliente',
      list: 'Facturas por cliente',
      sample: 'Cliente Agrupado R3',
      rowButton: 'Ver las facturas de Cliente Agrupado R3',
      cardButton: 'Más acciones de Cliente Agrupado R3',
    });
  });

  test('estado de cuenta: la tabla a 1280 px y las tarjetas a 390 px, sin duplicados', async ({
    page,
  }) => {
    await setupBillingMocks(page);

    await page.goto(`/dashboard/crm/subscribers/${SUBSCRIBER_ID}?tab=facturacion&sub=estado`);
    await expect(page.getByRole('tab', { name: 'Estado de cuenta', selected: true })).toBeVisible();

    await expectDataListSingleCopy(page, {
      table: 'Movimientos del estado de cuenta',
      list: 'Movimientos del estado de cuenta',
      sample: 'Vence el',
    });
  });

  test.describe('puntero táctil', () => {
    test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

    test('pagos: los controles de la lista miden al menos 44 px (CA-UX-FAC-15)', async ({
      page,
    }) => {
      await setupBillingMocks(page);
      await page.goto('/dashboard/billing/payments');
      const list = page.getByRole('list', { name: 'Pagos registrados' });
      await expect(list).toBeVisible();
      await expectTouchTargets(list);
    });
  });
});

test.describe('Portal Facturación - inercia del shell (ola 5, M4)', () => {
  test.beforeEach(async ({ page }) => {
    await setupBillingMocks(page);
    await page.setViewportSize({ width: 1280, height: 800 });
  });

  /** Entra a `url`, va a Inicio por el menú y vuelve: «Adelante» desmonta la pantalla con la capa abierta. */
  async function enterWithForwardHistory(page: Page, url: string, ready: () => Promise<void>) {
    await page.goto(url);
    await ready();
    await page.locator('#sidebar').getByRole('link', { name: 'Inicio', exact: true }).click();
    await expect(page).toHaveURL(/\/dashboard$/);
    await page.goBack();
    await expect(page).toHaveURL(new RegExp(url.split('?')[0] ?? url));
    await ready();
  }

  const leaveWithForward = (page: Page) => async () => {
    await page.goForward();
    await expect(page).toHaveURL(/\/dashboard$/);
  };

  test('«Registrar pago»: el diálogo inerta el shell, lo libera al cerrar y al salir, y devuelve el foco', async ({
    page,
  }) => {
    await enterWithForwardHistory(page, '/dashboard/billing/payments', () =>
      expect(page.getByRole('table', { name: 'Pagos registrados' })).toBeVisible(),
    );

    await expectShellLayerCycle(page, {
      trigger: page.locator('main').getByRole('button', { name: 'Registrar pago' }).first(),
      layer: page.getByRole('dialog', { name: 'Registrar pago' }),
      close: async () => {
        await page.getByRole('button', { name: 'Cerrar Registrar pago' }).click();
      },
      unmount: leaveWithForward(page),
    });
  });

  test('detalle de factura: el peek inerta el shell, lo libera al cerrar y al salir, y devuelve el foco', async ({
    page,
  }) => {
    await enterWithForwardHistory(page, '/dashboard/billing/documents', () =>
      expect(page.getByRole('table', { name: 'Facturas', exact: true })).toBeVisible(),
    );

    await expectShellLayerCycle(page, {
      trigger: page
        .locator('main')
        .getByRole('button', { name: 'Ver detalle de la factura DC-000101' }),
      layer: page.getByRole('dialog', { name: 'DC-000101' }),
      close: async () => {
        await page.getByRole('button', { name: 'Cerrar DC-000101' }).click();
      },
      unmount: leaveWithForward(page),
    });
  });
});

/**
 * Botones de texto `size="lg"` de Facturación (contrato DS v2.38 §2.5, CA-UX-FAC-15): 44 px con cualquier
 * puntero. Se mide con `boundingBox` con puntero fino (1280 px, el `page` por defecto) y, como control de la
 * medida, con puntero táctil (390 px): si las dos dan 44, el alto no depende de `pointer-coarse`.
 */
const POINTERS = [
  { pointer: 'fine', label: 'puntero fino', use: {} },
  {
    pointer: 'coarse',
    label: 'puntero táctil',
    use: { hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } },
  },
] as const;

for (const { pointer, label, use } of POINTERS) {
  test.describe(`Portal Facturación - botones lg de 44 px con ${label} (v2.38)`, () => {
    test.use(use);

    test('pagos: «Registrar pago»', async ({ page }) => {
      await setupBillingMocks(page);
      await page.goto('/dashboard/billing/payments');
      await expectControlHeights(page, pointer, {
        'Registrar pago (Pagos)': page
          .locator('main')
          .getByRole('button', { name: 'Registrar pago' })
          .first(),
      });
    });

    test('facturas: «Generar facturas» y el número oficial de la fila', async ({ page }) => {
      await setupBillingMocks(page);
      await page.goto('/dashboard/billing/documents');
      const main = page.locator('main');
      await expect(main.getByRole('heading', { name: 'Facturas', exact: true })).toBeVisible();
      await expectControlHeights(page, pointer, {
        'Generar facturas': main.getByRole('button', { name: 'Generar facturas' }),
        'Número oficial (fila)': main.getByRole('button', {
          name: 'Consultar número oficial de factura DC-000101',
        }),
      });
    });

    test('estado de cuenta: «Registrar pago», «Aplicar saldo a favor», «Descargar PDF» y el diálogo de pago', async ({
      page,
    }) => {
      await setupBillingMocks(page);
      await page.goto(`/dashboard/crm/subscribers/${SUBSCRIBER_ID}?tab=facturacion&sub=estado`);
      const main = page.locator('main');
      await expect(
        page.getByRole('tab', { name: 'Estado de cuenta', selected: true }),
      ).toBeVisible();
      await expectControlHeights(page, pointer, {
        'Registrar pago (ficha)': main.getByRole('button', { name: 'Registrar pago' }),
        'Aplicar saldo a favor (ficha)': main.getByRole('button', {
          name: 'Aplicar saldo a favor',
        }),
        'Descargar PDF (estado de cuenta)': main.getByRole('button', { name: 'Descargar PDF' }),
      });

      // El diálogo abre con el cliente de la ficha ya elegido: su pie solo existe con el formulario listo.
      await main.getByRole('button', { name: 'Registrar pago' }).click();
      const dialog = page.getByRole('dialog', { name: 'Registrar pago' });
      await expectControlHeights(page, pointer, {
        'Cancelar (diálogo de pago)': dialog.getByRole('button', { name: 'Cancelar' }),
        'Registrar pago (diálogo de pago)': dialog.getByRole('button', {
          name: 'Registrar pago',
          exact: true,
        }),
      });
    });
  });
}
