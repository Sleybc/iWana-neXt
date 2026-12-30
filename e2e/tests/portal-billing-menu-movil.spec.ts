import { readFile } from 'node:fs/promises';

import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';

import { CRM_SUBSCRIBER_KEYS } from './helpers/crm-subscriber-permissions';
import { seedPortalSession } from './helpers/portal-session';
import { chooseSelectOption } from './helpers/select-option';

/**
 * Facturación en celular (contrato DS 2026-12-08 §3.12): la tarjeta cambia la fila de iconos por el
 * menú «⋯» y el número de factura se lee completo. La tabla (≥ 768 px) conserva sus iconos.
 * HTTP simulado; datos sintéticos, sin PII.
 */

const SUBSCRIBER_ID = '55555555-5555-4555-8555-555555555555';
const TENANT_ID = '22222222-2222-4222-8222-222222222222';
const USER_ID = '77777777-7777-4777-8777-777777777777';
const TENANT_SLUG = 'tenant-facturacion-movil';
const NOW = '2026-11-05T12:00:00.000Z';
const PDF_BODY = '%PDF-1.4 documento sintético';

const TOKEN =
  'eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.' +
  btoa(
    JSON.stringify({
      sub: USER_ID,
      role: 'SUPPORT',
      tenantId: TENANT_ID,
      schemaName: 'tenant_facturacion_movil',
      type: 'tenant',
      exp: Math.floor(Date.now() / 1000) + 3600,
    }),
  ) +
  '.fakesig';

const BILLING = [
  'billing.invoices.read',
  'billing.invoices.manage',
  'billing.payments.read',
  'billing.payments.register',
  'billing.courtesies.manage',
];

const uuid = (prefix: number, index: number) =>
  `${String(prefix).padStart(8, '0')}-0000-4000-8000-${String(index).padStart(12, '0')}`;

// --- Datos ----------------------------------------------------------------------------------

function invoice(index: number, patch: Record<string, unknown> = {}) {
  return {
    id: uuid(1, index),
    tenantId: TENANT_ID,
    periodId: uuid(3, index),
    contractId: uuid(4, 1),
    subscriberId: SUBSCRIBER_ID,
    status: 'EMITIDO',
    number: `DC-${String(100 + index).padStart(6, '0')}`,
    externalNumber: null,
    issueDate: '2026-11-05',
    dueDate: '2026-11-19',
    periodStart: '2026-10-05',
    periodEnd: '2026-11-04',
    coveredStart: '2026-10-05',
    paymentState: 'PENDIENTE',
    buyerProtected: false,
    buyerSnapshot: { displayName: 'Cliente Sintético Ejemplo' },
    subtotal: '100000.00',
    taxTotal: '19000.00',
    total: '119000.00',
    unbilledAdditionalCount: 0,
    blockingReason: null,
    createdAt: NOW,
    updatedAt: NOW,
    lines: [],
    paidAmount: '0.00',
    pendingAmount: '119000.00',
    courtesyAmount: '0.00',
    withholdingAmount: '0.00',
    ...patch,
  };
}

const DRAFT = { status: 'BORRADOR', number: null, issueDate: null, paymentState: null };
const imported = (externalNumber: string) => ({
  status: 'IMPORTADO',
  number: null,
  externalNumber,
  periodId: null,
  periodStart: null,
  periodEnd: null,
  coveredStart: null,
});

/** `shown` es el número que debe leerse entero en la tarjeta. */
const INVOICES = {
  pendiente: { shown: 'DC-101', data: invoice(1) },
  pagada: {
    shown: 'DC-102',
    data: invoice(2, { paymentState: 'PAGADO', paidAmount: '119000.00', pendingAmount: '0.00' }),
  },
  importada: { shown: 'UISP-778', data: invoice(3, imported('UISP-778')) },
  anulada: { shown: 'DC-104', data: invoice(4, { status: 'ANULADO', paymentState: null }) },
  emitible: { shown: 'Sin número', data: invoice(5, DRAFT) },
  bloqueado: { shown: 'Sin número', data: invoice(6, { ...DRAFT, blockingReason: 'SIN_PRECIO' }) },
  // Largos (el contrato de datos admite 30 caracteres en `number` y 40 en `externalNumber`).
  largoSinCeros: {
    shown: 'SETPRUEBAELECTRONICA-987654321',
    data: invoice(7, { number: 'SETPRUEBAELECTRONICA-987654321', total: '999999999.99' }),
  },
  largoConCeros: {
    shown: 'PREFIJO-123',
    data: invoice(8, { number: 'PREFIJO-000123' }),
  },
  importadaLarga: {
    shown: 'UISPIMPORTADASINTETICA000000000000123456',
    data: invoice(9, imported('UISPIMPORTADASINTETICA000000000000123456')),
  },
  importadaConGuiones: {
    shown: 'UISP-IMPORTADA-SINTETICA-000000000123456',
    data: invoice(10, imported('UISP-IMPORTADA-SINTETICA-000000000123456')),
  },
} as const;

type InvoiceKey = keyof typeof INVOICES;
const ALL_INVOICES = Object.keys(INVOICES) as InvoiceKey[];
/** Sin un borrador que se pueda emitir, la columna de casillas no aparece. */
const WITHOUT_SELECTABLE = ALL_INVOICES.filter((key) => key !== 'emitible');
const rowsOf = (keys: readonly InvoiceKey[]) => keys.map((key) => INVOICES[key].data);

function payment(index: number, patch: Record<string, unknown> = {}) {
  return {
    id: uuid(2, index),
    tenantId: TENANT_ID,
    subscriberId: SUBSCRIBER_ID,
    subscriberDisplayName: 'Cliente Sintético Ejemplo',
    method: 'TRANSFERENCIA',
    amount: `${45000 + index}.00`,
    paidAt: '2026-11-06',
    idempotencyKey: `clave-sintetica-${index}`,
    status: 'REGISTRADO',
    createdBy: USER_ID,
    createdAt: NOW,
    allocatedAmount: '45000.00',
    unallocatedAmount: `${index}.00`,
    receiptNumber: index,
    allocations: [],
    ...patch,
  };
}

/** Registrado y nativo: las cuatro acciones. Importado: detalle y anular. Anulado: detalle y recibo. */
const PAYMENTS = [
  payment(1),
  payment(2, {
    imported: true,
    externalId: 'UISP-PAGO-000123456',
    receiptNumber: null,
  }),
  payment(3, { status: 'ANULADO' }),
  payment(4, {
    receiptNumber: 123456,
    amount: '1250000.00',
    allocatedAmount: '1250000.00',
    reference: '123456789012',
  }),
];

const SUBSCRIBER = {
  id: SUBSCRIBER_ID,
  tenantId: TENANT_ID,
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
  firstName: 'Cliente',
  lastName: 'De ejemplo',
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
  createdAt: NOW,
  updatedAt: NOW,
  deletedAt: null,
  vatResponsibility: null,
  rutResponsibilities: [],
  legalRepresentative: null,
  fiscalCompleteness: { complete: true, missing: [] },
  taxRegime: null,
  expedienteId: null,
};

// --- Simulador ------------------------------------------------------------------------------

interface MockOptions {
  invoices?: readonly ReturnType<typeof invoice>[];
  payments?: readonly ReturnType<typeof payment>[];
  permissions?: readonly string[];
  clients?: readonly unknown[];
  theme?: 'light' | 'dark';
}

async function setup(page: Page, options: MockOptions = {}) {
  const invoices = options.invoices ?? rowsOf(ALL_INVOICES);
  const payments = options.payments ?? PAYMENTS;
  const calls: string[] = [];
  const holds: { pattern: RegExp; wait: Promise<void> }[] = [];
  /** Retiene las respuestas que casen con `pattern` hasta llamar a la función devuelta. */
  const hold = (pattern: RegExp) => {
    let release!: () => void;
    holds.push({ pattern, wait: new Promise<void>((resolve) => (release = resolve)) });
    return () => {
      holds.length = 0;
      release();
    };
  };

  let failing: RegExp | null = null;
  /** Las respuestas que casen con `pattern` devuelven 500; `null` lo quita. */
  const fail = (pattern: RegExp | null) => {
    failing = pattern;
  };

  await seedPortalSession(page, { token: TOKEN, tenantSlug: TENANT_SLUG });
  const theme = options.theme ?? 'light';
  await page.addInitScript((value) => window.localStorage.setItem('iwana-theme', value), theme);

  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace(/^.*\/api\/v1/u, '');
    const method = request.method();
    const data = (value: unknown) => route.fulfill({ json: { data: value } });
    const list = (rows: unknown[]) =>
      route.fulfill({
        json: {
          data: rows,
          meta: {
            nextCursor: null,
            total: rows.length,
            totalIsEstimate: false,
            page: 1,
            limit: 20,
            totalPages: 1,
            hasMore: false,
            mode: 'page',
            capabilities: { randomAccess: true, sortableFields: [] },
            sort: null,
          },
        },
      });

    if (method !== 'GET' && /^\/billing\//u.test(path)) calls.push(`${method} ${path}`);
    if (/\/pdf$/u.test(path)) calls.push(`GET ${path}`);
    for (const item of holds) if (item.pattern.test(path)) await item.wait;
    if (failing?.test(path)) {
      return route.fulfill({ status: 500, json: { message: 'Fallo sintético' } });
    }

    if (/\/pdf$/u.test(path)) {
      return route.fulfill({ contentType: 'application/pdf', body: PDF_BODY });
    }
    if (method === 'POST' && /\/send$/u.test(path)) {
      return data({ id: uuid(8, 1), status: 'ENVIADO', resend: false, reasonCode: null });
    }
    if (method === 'POST' && /^\/billing\//u.test(path)) {
      return data(path.endsWith('/issue') ? [invoices[0]] : {});
    }
    if (path === '/billing/documents') return list([...invoices]);
    if (path === '/billing/documents/by-subscriber') return list([...(options.clients ?? CLIENTS)]);
    const detail = /^\/billing\/documents\/([^/]+)$/u.exec(path);
    if (detail) return data(invoices.find((item) => item.id === detail[1]));
    if (path === '/billing/payments') return list([...payments]);
    if (path === `/billing/subscribers/${SUBSCRIBER_ID}/statement`) {
      return data({
        subscriberId: SUBSCRIBER_ID,
        buyerProtected: false,
        impersonationHold: false,
        totalInvoiced: '119000.00',
        totalPaid: '0.00',
        totalCourtesy: '0.00',
        totalPending: '119000.00',
        totalWithholding: '0.00',
        creditBalance: '0.00',
        documents: invoices,
        payments,
        courtesies: [],
        contractSummaries: [],
      });
    }
    if (path === `/billing/subscribers/${SUBSCRIBER_ID}/email-log`) {
      return data({ subscriberId: SUBSCRIBER_ID, entries: [] });
    }
    if (path === `/billing/subscribers/${SUBSCRIBER_ID}/withholding-options`) {
      return data({ subscriberId: SUBSCRIBER_ID, eligible: false, eligibility: null, options: [] });
    }
    if (path === `/crm/subscribers/${SUBSCRIBER_ID}/360`) {
      return data({
        subscriber: SUBSCRIBER,
        contacts: [],
        contracts: [],
        quotes: [],
        habeasData: [],
        arcoRequests: [],
        privacyMarks: [],
        expedienteSummary: null,
        timelineSeed: [],
      });
    }
    // `returnFullResponse`: el cliente espera el arreglo sin sobre.
    if (path === '/crm/billing-cycles') return route.fulfill({ json: [] });
    if (path === '/auth/me') {
      return data({
        sub: USER_ID,
        email: 'sha256:operador-sintetico',
        role: 'SUPPORT',
        tenantId: TENANT_ID,
        schemaName: 'tenant_facturacion_movil',
        jti: 'jti-sintetico',
        type: 'tenant',
        passwordResetRequired: false,
      });
    }
    if (path === '/access-control/me/effective-permissions') {
      return data({
        effectivePermissions: [...CRM_SUBSCRIBER_KEYS.ADMIN, ...(options.permissions ?? BILLING)],
        isAdmin: false,
      });
    }
    if (path === '/tenants/me/settings') {
      return data({ timezone: 'America/Bogota', currency: 'COP' });
    }
    if (path === '/tenants/me' || path === '/tenants/me/summary') {
      return data({
        id: TENANT_ID,
        name: 'Empresa de ejemplo',
        displayName: 'Empresa de ejemplo',
        slug: TENANT_SLUG,
        status: 'ACTIVE',
        showTenantName: true,
      });
    }
    return route.fulfill({ json: { data: [], meta: { nextCursor: null, total: 0 } } });
  });
  return { calls, hold, fail };
}

// --- Pantallas ------------------------------------------------------------------------------

const VIEWS = {
  'ficha · facturas': {
    url: `/dashboard/crm/subscribers/${SUBSCRIBER_ID}?tab=facturacion&sub=facturas`,
    list: 'Facturas',
  },
  'central · facturas': { url: '/dashboard/billing/documents', list: 'Facturas' },
  'ficha · pagos': {
    url: `/dashboard/crm/subscribers/${SUBSCRIBER_ID}?tab=facturacion&sub=pagos`,
    list: 'Pagos registrados',
  },
  'central · pagos': { url: '/dashboard/billing/payments', list: 'Pagos registrados' },
} as const;
type View = keyof typeof VIEWS;

async function open(page: Page, view: View) {
  await page.goto(VIEWS[view].url);
  const list = page.getByRole('list', { name: VIEWS[view].list, exact: true });
  if ((page.viewportSize()?.width ?? 0) < 768) await expect(list).toBeVisible();
  else await expect(page.getByRole('table', { name: VIEWS[view].list, exact: true })).toBeVisible();
}

const cards = (page: Page, list = 'Facturas') =>
  page.getByRole('list', { name: list, exact: true }).locator(':scope > li > article');
const more = (card: Locator) => card.getByRole('button', { name: /^Más acciones de/u });
const menu = (page: Page) => page.getByRole('menu');
const item = (page: Page, name: string) => menu(page).getByRole('menuitem', { name, exact: true });

/** Cuánto del texto de un elemento se ve: un carácter cuenta si ningún recorte ni otra capa lo tapa. */
async function readText(target: Locator) {
  return target.evaluate((element) => {
    element.scrollIntoView({ block: 'center', inline: 'nearest' });
    const clip = { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };
    for (let node = element as HTMLElement | null; node; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (node === document.documentElement || node === document.body) continue;
      if (style.overflowX === 'visible' && style.overflowY === 'visible') continue;
      const box = node.getBoundingClientRect();
      if (style.overflowX !== 'visible') {
        clip.left = Math.max(clip.left, box.left);
        clip.right = Math.min(clip.right, box.right);
      }
      if (style.overflowY !== 'visible') {
        clip.top = Math.max(clip.top, box.top);
        clip.bottom = Math.min(clip.bottom, box.bottom);
      }
    }
    let total = '';
    let visible = '';
    const lines = new Set<number>();
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.textContent ?? '';
      for (let index = 0; index < text.length; index += 1) {
        const range = document.createRange();
        range.setStart(node, index);
        range.setEnd(node, index + 1);
        const box = range.getClientRects()[0];
        // El espacio donde baja de línea no ocupa ancho: se compara sin espacios.
        if (/\s/u.test(text[index]!)) continue;
        total += text[index];
        if (!box || box.width === 0) continue;
        const inside =
          box.left >= clip.left - 0.5 &&
          box.right <= clip.right + 0.5 &&
          box.top >= clip.top - 0.5 &&
          box.bottom <= clip.bottom + 0.5;
        const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
        if (inside && hit && (element.contains(hit) || hit.contains(element))) {
          visible += text[index];
          lines.add(Math.round(box.top));
        }
      }
    }
    const host = element as HTMLElement;
    return {
      total,
      visible,
      lines: lines.size,
      truncated: host.scrollWidth > host.clientWidth + 1,
      width: Math.round(host.getBoundingClientRect().width),
    };
  });
}

/** Celda de título de una tarjeta (la que crece en la cabecera). */
const titleOf = (card: Locator) =>
  card.locator(':scope > div:first-child > div > div.flex-1 > div').first();

const pageOverflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

const WIDTHS = [320, 360, 375, 430] as const;
const PHONE = { hasTouch: true, isMobile: true, viewport: { width: 375, height: 812 } };

// --- 1. Número completo ---------------------------------------------------------------------

test.describe('celular: el número de factura se lee completo', () => {
  test.use(PHONE);

  for (const view of ['ficha · facturas', 'central · facturas'] as const) {
    for (const [selection, keys] of [
      ['con casilla', ALL_INVOICES],
      ['sin casilla', WITHOUT_SELECTABLE],
    ] as const) {
      test(`${view}, ${selection}: 320, 360, 375 y 430 px`, async ({ page }) => {
        test.setTimeout(90_000);
        await setup(page, { invoices: rowsOf(keys) });
        await open(page, view);
        const list = page.getByRole('list', { name: 'Facturas', exact: true });
        await expect(list.getByRole('checkbox')).toHaveCount(
          selection === 'con casilla' ? keys.length : 0,
        );

        for (const width of WIDTHS) {
          await page.setViewportSize({ width, height: 812 });
          await expect(cards(page)).toHaveCount(keys.length);
          for (const [index, key] of keys.entries()) {
            const { shown } = INVOICES[key];
            const read = await readText(titleOf(cards(page).nth(index)));
            expect.soft(read.visible, `${width}px · ${key}`).toBe(shown.replace(/\s/gu, ''));
            expect.soft(read.truncated, `${width}px · ${key}: recorte`).toBe(false);
          }
          expect.soft(await pageOverflow(page), `${width}px: desborde horizontal`).toBe(0);
        }
      });
    }
  }

  test('el número con ayuda parte palabra: prefijos de 8 a 10 letras y 30 caracteres', async ({
    page,
  }) => {
    const numbers = [
      ['PREFIJOM-000123', 'PREFIJOM-123'],
      ['PREFIJOMA-000123', 'PREFIJOMA-123'],
      ['PREFIJOMAX-000123', 'PREFIJOMAX-123'],
      ['SETPRUEBAELEC-0012345678901234', 'SETPRUEBAELEC-12345678901234'],
    ] as const;
    await setup(page, {
      invoices: [
        INVOICES.emitible.data,
        ...numbers.map(([number], index) => invoice(20 + index, { number })),
      ],
    });
    for (const view of ['ficha · facturas', 'central · facturas'] as const) {
      await page.setViewportSize({ width: 375, height: 812 });
      await open(page, view);
      for (const width of [320, 360, 375]) {
        await page.setViewportSize({ width, height: 812 });
        for (const [index, [, shown]] of numbers.entries()) {
          const read = await readText(titleOf(cards(page).nth(index + 1)));
          expect.soft(read.visible, `${view}, ${width}px`).toBe(shown);
        }
        expect.soft(await pageOverflow(page), `${view}, ${width}px: desborde`).toBe(0);
      }
    }
  });

  test('referencias e importes largos no se enciman en la tarjeta de pago', async ({ page }) => {
    await setup(page, {
      payments: [
        payment(1, { amount: '1250000.50', allocatedAmount: '1250000.50' }),
        payment(2, {
          reference: '12345678901234567890',
          amount: '99999999.99',
          allocatedAmount: '99999999.99',
        }),
        payment(3, {
          reference: 'REFERENCIA0SINTETICA0'.repeat(3) + 'REFERENCIA000001X',
          amount: '999999999.99',
          allocatedAmount: '999999999.99',
        }),
      ],
    });
    for (const view of ['ficha · pagos', 'central · pagos'] as const) {
      await page.setViewportSize({ width: 375, height: 812 });
      await open(page, view);
      for (const width of [320, 375]) {
        await page.setViewportSize({ width, height: 812 });
        for (let index = 0; index < 3; index += 1) {
          const values = cards(page, 'Pagos registrados').nth(index).locator('dd');
          for (let field = 0; field < (await values.count()); field += 1) {
            const read = await readText(values.nth(field));
            expect
              .soft(read.visible, `${view}, ${width}px, pago ${index + 1}, campo ${field + 1}`)
              .toBe(read.total);
            expect.soft(read.truncated, `${view}, ${width}px: ${read.total} desborda`).toBe(false);
          }
        }
        expect.soft(await pageOverflow(page), `${view}, ${width}px: desborde`).toBe(0);
      }
    }
  });

  test('el número oficial completo sale al tocar el número, a 320 px', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await setup(page);
    await open(page, 'ficha · facturas');
    for (const key of ['pendiente', 'largoConCeros'] as const) {
      const official = INVOICES[key].data.number!;
      await page
        .getByRole('list', { name: 'Facturas', exact: true })
        .getByRole('button', { name: `Consultar número oficial de factura ${official}` })
        .tap();
      const value = page.getByText(official, { exact: true }).filter({ visible: true });
      await expect(value).toBeVisible();
      expect((await readText(value)).visible).toBe(official);
      await page.keyboard.press('Escape');
      await expect(value).toBeHidden();
    }
  });

  for (const view of ['ficha · pagos', 'central · pagos'] as const) {
    test(`${view}: fecha, recibo, referencia e importes completos`, async ({ page }) => {
      test.setTimeout(90_000);
      await setup(page);
      await open(page, view);
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: 812 });
        await expect(cards(page, 'Pagos registrados')).toHaveCount(PAYMENTS.length);
        for (let index = 0; index < PAYMENTS.length; index += 1) {
          const card = cards(page, 'Pagos registrados').nth(index);
          const values = card.locator('dd');
          for (let field = 0; field < (await values.count()); field += 1) {
            const read = await readText(values.nth(field));
            expect
              .soft(read.visible, `${width}px · pago ${index + 1}, campo ${field + 1}`)
              .toBe(read.total);
          }
          if (view === 'ficha · pagos') {
            const title = await readText(titleOf(card));
            expect.soft(title.visible, `${width}px · pago ${index + 1}: fecha`).toBe(title.total);
          }
        }
        expect.soft(await pageOverflow(page), `${width}px: desborde horizontal`).toBe(0);
      }
    });
  }
});

// --- 2. Cada opción hace lo suyo ------------------------------------------------------------

const MODES = [
  { mode: 'ratón', use: { viewport: { width: 375, height: 812 } } },
  { mode: 'teclado', use: { viewport: { width: 375, height: 812 } } },
  { mode: 'táctil', use: PHONE },
] as const;
type Mode = (typeof MODES)[number]['mode'];

async function press(page: Page, target: Locator, mode: Mode) {
  if (mode === 'ratón') return target.click();
  if (mode === 'táctil') return target.tap();
  await target.focus();
  await page.keyboard.press('Enter');
}

async function openMenu(page: Page, card: Locator, mode: Mode) {
  await press(page, more(card), mode);
  await expect(menu(page)).toBeVisible();
  // El foco entra al primer ítem habilitado al abrir.
  await expect(menu(page).getByRole('menuitem').first()).toBeFocused();
}

async function choose(page: Page, card: Locator, name: string, mode: Mode) {
  await openMenu(page, card, mode);
  const option = item(page, name);
  if (mode !== 'teclado') await press(page, option, mode);
  else {
    const steps = await menu(page).getByRole('menuitem').count();
    for (let step = 0; step < steps; step += 1) {
      if (await option.evaluate((node) => node === document.activeElement)) break;
      await page.keyboard.press('ArrowDown');
    }
    await expect(option).toBeFocused();
    await page.keyboard.press('Enter');
  }
  await expect(menu(page)).toBeHidden();
}

async function expectDownload(page: Page, act: () => Promise<void>, filename: string) {
  const [download] = await Promise.all([page.waitForEvent('download'), act()]);
  expect(download.suggestedFilename()).toBe(filename);
  expect(await readFile(await download.path(), 'utf8')).toBe(PDF_BODY);
}

async function expectBusy(page: Page, card: Locator, name: string, mode: Mode) {
  await openMenu(page, card, mode);
  await expect(item(page, name)).toBeDisabled();
  await expect(item(page, name)).toHaveAttribute('aria-busy', 'true');
  await page.keyboard.press('Escape');
  await expect(menu(page)).toBeHidden();
  await expect(more(card)).toBeFocused();
}

/** Abre una capa desde el menú, la cierra y comprueba que el foco vuelve al «⋯». */
async function openAndClose(
  page: Page,
  card: Locator,
  name: string,
  layerName: string | RegExp,
  mode: Mode,
) {
  await choose(page, card, name, mode);
  const layer = page.getByRole('dialog', { name: layerName });
  await expect(layer).toBeVisible();
  if (mode === 'teclado') await page.keyboard.press('Escape');
  else await press(page, layer.getByRole('button', { name: /^(Cancelar|Cerrar)/u }).first(), mode);
  await expect(layer).toBeHidden();
  await expect(more(card)).toBeFocused();
}

async function confirm(
  page: Page,
  card: Locator,
  name: string,
  title: string,
  button: string,
  mode: Mode,
) {
  await choose(page, card, name, mode);
  const dialog = page.getByRole('dialog', { name: title });
  await expect(dialog).toBeVisible();
  if (button !== 'Confirmar emisión') {
    await chooseSelectOption(page, dialog, /^Motivo de anulación/u, { index: 1 });
  }
  await press(page, dialog.getByRole('button', { name: button }), mode);
  await expect(dialog).toBeHidden();
}

for (const { mode, use } of MODES) {
  test.describe(`celular, ${mode}: cada opción del menú hace lo suyo`, () => {
    test.use(use);

    test('facturas: detalle, PDF, correo, cortesía, anular y emitir', async ({ page }) => {
      test.setTimeout(90_000);
      const api = await setup(page);
      await open(page, 'ficha · facturas');
      const pending = () => cards(page).nth(0);
      const draft = () => cards(page).nth(ALL_INVOICES.indexOf('emitible'));
      const id = INVOICES.pendiente.data.id;

      await openAndClose(page, pending(), 'Ver detalle', 'DC-000101', mode);

      const releasePdf = api.hold(/\/documents\/[^/]+\/pdf$/u);
      await choose(page, pending(), 'Descargar PDF', mode);
      await expect(more(pending())).toBeFocused();
      await expectBusy(page, pending(), 'Descargar PDF', mode);
      await expectDownload(page, async () => releasePdf(), 'factura-DC-000101.pdf');

      const releaseSend = api.hold(/\/documents\/[^/]+\/send$/u);
      await choose(page, pending(), 'Enviar por correo', mode);
      await expect(more(pending())).toBeFocused();
      await expectBusy(page, pending(), 'Enviar por correo', mode);
      releaseSend();
      await expect(page.getByText('Correo enviado')).toBeVisible();
      // El aviso de éxito caería sobre el pie de la hoja inferior: abrir un diálogo lo retira.
      await openAndClose(page, pending(), 'Otorgar cortesía', 'Otorgar cortesía', mode);
      await expect(page.getByText('Correo enviado')).toBeHidden();
      await openAndClose(page, pending(), 'Anular factura', 'Anular factura DC-000101', mode);
      await openAndClose(page, draft(), 'Emitir', 'Emitir factura', mode);

      await confirm(
        page,
        pending(),
        'Anular factura',
        'Anular factura DC-000101',
        'Confirmar anulación',
        mode,
      );
      await confirm(page, draft(), 'Emitir', 'Emitir factura', 'Confirmar emisión', mode);

      expect(api.calls).toEqual([
        `GET /billing/documents/${id}/pdf`,
        `POST /billing/documents/${id}/send`,
        `POST /billing/documents/${id}/void`,
        'POST /billing/documents/issue',
      ]);
    });

    test('pagos: detalle, recibo, envío y anulación', async ({ page }) => {
      test.setTimeout(90_000);
      const api = await setup(page);
      await open(page, 'ficha · pagos');
      const first = () => cards(page, 'Pagos registrados').nth(0);
      const id = PAYMENTS[0]!.id;

      await openAndClose(page, first(), 'Ver detalle', 'Recibo N.º 1', mode);

      const releasePdf = api.hold(/\/receipt\/pdf$/u);
      await choose(page, first(), 'Descargar recibo', mode);
      await expect(more(first())).toBeFocused();
      await expectBusy(page, first(), 'Descargar recibo', mode);
      await expectDownload(page, async () => releasePdf(), 'recibo-1.pdf');

      const releaseSend = api.hold(/\/receipt\/send$/u);
      await choose(page, first(), 'Enviar recibo', mode);
      await expect(more(first())).toBeFocused();
      await expectBusy(page, first(), 'Enviar recibo', mode);
      releaseSend();
      await expect(page.getByText('Correo enviado')).toBeVisible();
      // El aviso de éxito caería sobre el pie de la hoja inferior: abrir un diálogo lo retira.
      await openAndClose(page, first(), 'Anular pago', 'Anular pago', mode);
      await expect(page.getByText('Correo enviado')).toBeHidden();
      await confirm(page, first(), 'Anular pago', 'Anular pago', 'Confirmar anulación', mode);

      expect(api.calls).toEqual([
        `GET /billing/payments/${id}/receipt/pdf`,
        `POST /billing/payments/${id}/receipt/send`,
        `POST /billing/payments/${id}/void`,
      ]);
    });
  });
}

// --- 2a. El «⋯» muestra la acción en curso --------------------------------------------------

const BUSY_ACTIONS = [
  {
    view: 'ficha · facturas',
    name: 'Descargar PDF',
    path: /\/documents\/[^/]+\/pdf$/u,
    done: 'factura-DC-000101.pdf',
    failure: 'No pudimos completar la operación de facturación.',
  },
  {
    view: 'ficha · facturas',
    name: 'Enviar por correo',
    path: /\/documents\/[^/]+\/send$/u,
    done: null,
    failure: 'No se envió el correo',
  },
  {
    view: 'ficha · pagos',
    name: 'Descargar recibo',
    path: /\/receipt\/pdf$/u,
    done: 'recibo-1.pdf',
    failure: 'No pudimos completar la operación de facturación.',
  },
  {
    view: 'ficha · pagos',
    name: 'Enviar recibo',
    path: /\/receipt\/send$/u,
    done: null,
    failure: 'No se envió el correo',
  },
] as const;

/** Nombre de la animación del icono del «⋯»; `null` si no hay giro. */
const spin = (trigger: Locator) =>
  trigger.evaluate((node) => {
    const icon = node.querySelector('svg.animate-spin');
    return icon ? getComputedStyle(icon).animationName : null;
  });

async function expectWorking(page: Page, card: Locator, name: string, label: string) {
  const trigger = more(card);
  await expect(trigger).toHaveAttribute('aria-busy', 'true');
  expect(await spin(trigger)).toBe('spin');
  await expect(trigger).toHaveAccessibleName(label);
  await expect(trigger).toBeEnabled();
  await expect(trigger).toBeFocused();
  // Solo la fila de la acción queda marcada.
  await expect(page.locator('main [aria-haspopup="menu"][aria-busy="true"]:visible')).toHaveCount(
    1,
  );
  await trigger.tap();
  await expect(item(page, name)).toBeDisabled();
  await expect(item(page, name)).toHaveAttribute('aria-busy', 'true');
  await page.keyboard.press('Escape');
  await expect(menu(page)).toBeHidden();
  await expect(trigger).toBeFocused();
  await expect(trigger).toHaveAttribute('aria-busy', 'true');
}

async function expectIdle(card: Locator, label: string) {
  const trigger = more(card);
  await expect(trigger).not.toHaveAttribute('aria-busy');
  expect(await spin(trigger)).toBeNull();
  await expect(trigger).toHaveAccessibleName(label);
  await expect(trigger).toBeFocused();
}

test.describe('celular: el «⋯» muestra la acción en curso', () => {
  test.use(PHONE);

  for (const { view, name, path, done, failure } of BUSY_ACTIONS) {
    test(`${name}: gira mientras dura y se quita al terminar o fallar`, async ({ page }) => {
      const api = await setup(page);
      await open(page, view);
      const card = cards(page, VIEWS[view].list).first();
      const label = (await more(card).getAttribute('aria-label'))!;
      expect(label).toMatch(/^Más acciones (de la factura|del pago)/u);

      let release = api.hold(path);
      await choose(page, card, name, 'táctil');
      await expectWorking(page, card, name, label);
      if (done) await expectDownload(page, async () => release(), done);
      else {
        release();
        await expect(page.getByText('Correo enviado')).toBeVisible();
      }
      await expectIdle(card, label);

      api.fail(path);
      release = api.hold(path);
      await choose(page, card, name, 'táctil');
      await expectWorking(page, card, name, label);
      release();
      await expect(page.getByText(failure)).toBeAttached();
      await expectIdle(card, label);
    });
  }
});

// --- 2b. El menú no se sale de la pantalla --------------------------------------------------

test.describe('celular: el menú abierto cabe en la pantalla', () => {
  test.use(PHONE);

  for (const viewport of [
    { width: 320, height: 568 },
    { width: 375, height: 667 },
    { width: 667, height: 375 },
  ]) {
    test(`última y primera tarjeta, ${viewport.width}×${viewport.height}`, async ({ page }) => {
      test.setTimeout(90_000);
      await page.setViewportSize(viewport);
      await setup(page);

      for (const view of Object.keys(VIEWS) as View[]) {
        await open(page, view);
        const all = cards(page, VIEWS[view].list);
        const total = await all.count();
        // Primera, última y, en facturas, las de cinco acciones y bloqueada.
        const indexes = [...new Set([0, total - 1, ...(total > 6 ? [5, 6] : [])])];
        for (const index of indexes) {
          for (const block of ['end', 'start'] as const) {
            const trigger = more(all.nth(index));
            await trigger.evaluate((node, value) => node.scrollIntoView({ block: value }), block);
            await trigger.tap();
            await expect(menu(page)).toBeVisible();
            await expect(menu(page).getByRole('menuitem').first()).toBeFocused();
            const misplaced = await menu(page).evaluate((node) =>
              Array.from(node.querySelectorAll('[role="menuitem"]'))
                .filter((entry) => {
                  const box = entry.getBoundingClientRect();
                  // Un ítem deshabilitado no recibe toques (`pointer-events: none`): solo se mide.
                  const hit = (entry as HTMLButtonElement).disabled
                    ? entry
                    : document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
                  return !(
                    box.left >= 0 &&
                    box.right <= window.innerWidth &&
                    box.top >= 0 &&
                    box.bottom <= window.innerHeight &&
                    hit !== null &&
                    entry.contains(hit)
                  );
                })
                .map((entry) => entry.textContent),
            );
            expect
              .soft(misplaced, `${view}, tarjeta ${index + 1}, ${block}: ítems fuera o tapados`)
              .toEqual([]);
            await page.keyboard.press('Escape');
            await expect(menu(page)).toBeHidden();
          }
        }
      }
    });
  }
});

// --- 3. Mismas acciones que en escritorio ---------------------------------------------------

/** Nombre del icono o botón de la tabla → texto del ítem del menú. */
const DESKTOP_NAMES: [RegExp, string][] = [
  [/^Ver detalle (de la factura|del pago)/u, 'Ver detalle'],
  [/^Emitir$/u, 'Emitir'],
  [/^Descargar PDF de la factura/u, 'Descargar PDF'],
  [/^Enviar por correo la factura/u, 'Enviar por correo'],
  [/^Otorgar cortesía en la factura/u, 'Otorgar cortesía'],
  [/^Anular la factura/u, 'Anular factura'],
  [/^Descargar recibo del pago/u, 'Descargar recibo'],
  [/^Enviar por correo el recibo/u, 'Enviar recibo'],
  [/^Anular el pago/u, 'Anular pago'],
];

/** Acciones de cada fila de la tabla, en su orden; los disparadores de ayuda no son acciones. */
async function desktopRows(page: Page, table: string) {
  const rows = page.getByRole('table', { name: table, exact: true }).locator('tbody tr');
  await expect(rows.first()).toBeVisible();
  const names = await rows.evaluateAll((nodes) =>
    nodes.map((row) =>
      Array.from(row.querySelector('td:last-child')!.querySelectorAll('button, a[href]')).map(
        (control) => ({
          name: control.getAttribute('aria-label') ?? control.textContent?.trim() ?? '',
          disabled: (control as HTMLButtonElement).disabled === true,
        }),
      ),
    ),
  );
  return names.map((row) =>
    row.flatMap(({ name, disabled }) => {
      const found = DESKTOP_NAMES.find(([pattern]) => pattern.test(name));
      return found ? [{ text: found[1], disabled }] : [];
    }),
  );
}

async function mobileRows(page: Page, list: string) {
  const all = cards(page, list);
  await expect(all.first()).toBeVisible();
  const rows: { text: string; disabled: boolean }[][] = [];
  for (let index = 0; index < (await all.count()); index += 1) {
    const trigger = more(all.nth(index));
    // Sin acciones no se pinta el «⋯»; con ellas la tarjeta no ofrece otro control de acción.
    if (!(await trigger.count())) {
      rows.push([]);
      continue;
    }
    await trigger.click();
    await expect(menu(page)).toBeVisible();
    rows.push(
      await menu(page)
        .getByRole('menuitem')
        .evaluateAll((items) =>
          items.map((node) => ({
            text: node.getAttribute('aria-label') ?? node.textContent ?? '',
            disabled: (node as HTMLButtonElement).disabled,
          })),
        ),
    );
    await page.keyboard.press('Escape');
    await expect(menu(page)).toBeHidden();
  }
  return rows;
}

const PERMISSION_SETS: [string, string[]][] = [
  ['todos los permisos', BILLING],
  ['solo lectura', ['billing.invoices.read', 'billing.payments.read']],
  [
    'gestiona facturas, sin cortesías ni pagos',
    ['billing.invoices.read', 'billing.invoices.manage', 'billing.payments.read'],
  ],
  [
    'cortesías y registro de pagos, sin gestión de facturas',
    [
      'billing.invoices.read',
      'billing.courtesies.manage',
      'billing.payments.read',
      'billing.payments.register',
    ],
  ],
];

test.describe('celular y escritorio ofrecen las mismas acciones', () => {
  for (const [name, permissions] of PERMISSION_SETS) {
    test(name, async ({ page }) => {
      test.setTimeout(120_000);
      await setup(page, { permissions });
      // El «orden» difiere solo en «Emitir», que en la tabla va primero.
      const sorted = (rows: { text: string; disabled: boolean }[][]) =>
        rows.map((row) => [...row].sort((a, b) => a.text.localeCompare(b.text)));
      for (const view of Object.keys(VIEWS) as View[]) {
        await page.setViewportSize({ width: 1440, height: 900 });
        await open(page, view);
        const desktop = await desktopRows(page, VIEWS[view].list);
        await page.setViewportSize({ width: 375, height: 812 });
        const mobile = await mobileRows(page, VIEWS[view].list);
        expect.soft(sorted(mobile), `${view}: ${name}`).toEqual(sorted(desktop));
      }
    });
  }
});

// --- 4. Escritorio sin cambios --------------------------------------------------------------

const actions = (...texts: string[]) => texts.map((text) => ({ text, disabled: false }));
const DETAIL = 'Ver detalle';

/** Orden y habilitado de la tabla antes del cambio (`DocumentRowActions` en `HEAD`). */
const EXPECTED_INVOICES = (central: boolean): Record<InvoiceKey, ReturnType<typeof actions>> => {
  const mail = central ? [] : ['Enviar por correo'];
  const issued = actions(DETAIL, 'Descargar PDF', ...mail, 'Otorgar cortesía', 'Anular factura');
  const importedRow = actions(DETAIL, 'Descargar PDF', 'Otorgar cortesía');
  return {
    pendiente: issued,
    pagada: actions(DETAIL, 'Descargar PDF', ...mail, 'Anular factura'),
    importada: importedRow,
    anulada: actions(DETAIL),
    emitible: actions('Emitir', DETAIL, 'Otorgar cortesía'),
    bloqueado: [{ text: 'Emitir', disabled: true }, ...actions(DETAIL, 'Otorgar cortesía')],
    largoSinCeros: issued,
    largoConCeros: issued,
    importadaLarga: importedRow,
    importadaConGuiones: importedRow,
  };
};

// A 768 y 1024 la tabla no tiene ancho para los iconos: ver «filas de una línea» más abajo.
test.describe('tabla a 1440 px: iconos como antes', () => {
  for (const width of [1440]) {
    test(`${width} px`, async ({ page }) => {
      test.setTimeout(90_000);
      await page.setViewportSize({ width, height: 900 });
      await setup(page);

      for (const view of Object.keys(VIEWS) as View[]) {
        await open(page, view);
        const { list } = VIEWS[view];
        await expect(page.getByRole('list', { name: list, exact: true })).toBeHidden();
        await expect(page.getByRole('button', { name: /^Más acciones de/u })).toHaveCount(0);
        const rows = await desktopRows(page, list);
        if (list === 'Facturas') {
          const expected = EXPECTED_INVOICES(view === 'central · facturas');
          expect(rows).toEqual(ALL_INVOICES.map((key) => expected[key]));
        } else if (view === 'ficha · pagos') {
          expect(rows).toEqual([
            actions(DETAIL, 'Descargar recibo', 'Enviar recibo', 'Anular pago'),
            actions(DETAIL, 'Anular pago'),
            actions(DETAIL, 'Descargar recibo'),
            actions(DETAIL, 'Descargar recibo', 'Enviar recibo', 'Anular pago'),
          ]);
        } else {
          expect(rows).toEqual([
            actions('Anular pago'),
            actions('Anular pago'),
            [],
            actions('Anular pago'),
          ]);
        }
        // Iconos: cuadrados, sin texto visible.
        const icons = page
          .getByRole('table', { name: list, exact: true })
          .locator('tbody td:last-child button[aria-label]:not([aria-label^="Por qué"])');
        const boxes = await icons.evaluateAll((nodes) =>
          nodes.map((node) => ({
            text: node.textContent?.trim() ?? '',
            square: Math.abs(node.clientWidth - node.clientHeight) <= 1,
            icon: node.querySelectorAll('svg').length,
          })),
        );
        expect(boxes.filter((box) => box.text || !box.square || box.icon !== 1)).toEqual([]);
      }
    });
  }
});

// --- 5. Accesibilidad -----------------------------------------------------------------------

async function axeViolations(page: Page) {
  await page.evaluate(() =>
    Promise.all(document.getAnimations().map((a) => a.finished.catch(() => null))),
  );
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  return result.violations.map(
    (violation) =>
      `${violation.id} (${violation.impact}): ${violation.nodes.map((node) => node.target.join(' ')).join(' | ')}`,
  );
}

test.describe('celular: accesibilidad WCAG 2.2 AA', () => {
  test.use(PHONE);

  for (const theme of ['light', 'dark'] as const) {
    test(`axe con el menú cerrado y abierto, tema ${theme === 'light' ? 'claro' : 'oscuro'}`, async ({
      page,
    }) => {
      test.setTimeout(120_000);
      await setup(page, { theme });
      for (const view of Object.keys(VIEWS) as View[]) {
        await open(page, view);
        await expect(page.locator('html')).toHaveClass(
          theme === 'dark' ? /(^|\s)dark(\s|$)/u : /^(?!.*(^|\s)dark(\s|$))/u,
        );
        expect.soft(await axeViolations(page), `${view}, menú cerrado`).toEqual([]);
        const all = cards(page, VIEWS[view].list);
        const targets = VIEWS[view].list === 'Facturas' ? [0, 5] : [0];
        for (const index of targets) {
          await more(all.nth(index)).tap();
          await expect(menu(page).getByRole('menuitem').first()).toBeFocused();
          expect
            .soft(await axeViolations(page), `${view}, menú abierto en la tarjeta ${index + 1}`)
            .toEqual([]);
          await page.keyboard.press('Escape');
          await expect(menu(page)).toBeHidden();
        }
      }
    });
  }

  for (const width of [320, 375]) {
    test(`zonas táctiles de 44 px a ${width} px, casilla incluida`, async ({ page }) => {
      test.setTimeout(90_000);
      await page.setViewportSize({ width, height: 812 });
      await setup(page);

      for (const view of Object.keys(VIEWS) as View[]) {
        await open(page, view);
        const list = page.getByRole('list', { name: VIEWS[view].list, exact: true });
        // La ficha de la tarjeta: «⋯», número oficial y enlaces con su caja completa.
        const small = await list.locator('article button, article a[href]').evaluateAll((nodes) =>
          nodes
            .map((node) => {
              const box = node.getBoundingClientRect();
              return {
                name: node.getAttribute('aria-label') ?? node.textContent?.trim() ?? '',
                width: Math.round(box.width),
                height: Math.round(box.height),
              };
            })
            .filter((box) => box.width < 44 || box.height < 44),
        );
        expect.soft(small, `${view}: controles por debajo de 44 px`).toEqual([]);

        // Casilla: 20 px visibles; el toque se prueba en el borde de un cuadrado de 44 px.
        const boxes = list.getByRole('checkbox');
        for (let index = 0; index < (await boxes.count()); index += 1) {
          const zone = await boxes.nth(index).evaluate((input) => {
            input.scrollIntoView({ block: 'center' });
            const box = input.getBoundingClientRect();
            const label = input.closest('label')!;
            const center = { x: box.left + box.width / 2, y: box.top + box.height / 2 };
            const misses = [-21.5, 0, 21.5].flatMap((dx) =>
              [-21.5, 0, 21.5].flatMap((dy) => {
                const hit = document.elementFromPoint(center.x + dx, center.y + dy);
                return hit && label.contains(hit) ? [] : [`${dx},${dy}`];
              }),
            );
            const area = label.getBoundingClientRect();
            return {
              visible: Math.round(box.width),
              width: Math.round(area.width),
              height: Math.round(area.height),
              misses,
            };
          });
          expect
            .soft(zone, `${view}, casilla ${index + 1}`)
            .toEqual({ visible: 20, width: 44, height: 44, misses: [] });
        }

        await more(cards(page, VIEWS[view].list).first()).tap();
        const heights = await menu(page)
          .getByRole('menuitem')
          .evaluateAll((items) => items.map((node) => node.getBoundingClientRect().height));
        expect.soft(Math.min(...heights), `${view}: alto de los ítems`).toBeGreaterThanOrEqual(44);
        await page.keyboard.press('Escape');
        await expect(menu(page)).toBeHidden();
      }

      // Tocar el borde de la zona (fuera de los 20 px visibles) marca la casilla.
      await open(page, 'ficha · facturas');
      const checkbox = page
        .getByRole('list', { name: 'Facturas', exact: true })
        .getByRole('checkbox', { checked: false })
        .and(page.locator(':enabled'));
      await checkbox.scrollIntoViewIfNeeded();
      const box = (await checkbox.boundingBox())!;
      await page.touchscreen.tap(box.x + box.width / 2 - 20, box.y + box.height / 2);
      await expect(
        page.getByRole('button', { name: 'Emitir 1 factura seleccionada' }),
      ).toBeVisible();
    });
  }
});

// --- 6. Facturas por cliente ----------------------------------------------------------------

const client = (index: number, displayName: string | null, buyerProtected = false) => ({
  subscriberId: uuid(9, index),
  displayName,
  buyerProtected,
  documentCount: 3,
  overdueCount: 1,
  total: '125000000.00',
  pendingAmount: '12500000.00',
  oldestPendingDueDate: '2026-11-19',
});

const PROTECTED_NAME = '[Dato protegido por custodia legal]';
const CLIENT_NAMES = [
  'Cliente Sintético Ejemplo',
  'Comercializadora Sintética de Servicios Ejemplares del Norte SAS',
  'Supercomercializadorasinteticadeserviciosejemplaresdelnorte',
] as const;
const CLIENTS = [
  ...CLIENT_NAMES.map((name, index) => client(index + 1, name)),
  client(4, null, true),
];
const BY_CLIENT = 'Facturas por cliente';
const fichaPath = (index: number) =>
  `/dashboard/crm/subscribers/${uuid(9, index)}?tab=facturacion&sub=facturas`;

async function openByClient(page: Page) {
  await page.goto('/dashboard/billing/documents?vista=clientes');
  const wide = (page.viewportSize()?.width ?? 0) >= 768;
  await expect(
    page.getByRole(wide ? 'table' : 'list', { name: BY_CLIENT, exact: true }),
  ).toBeVisible();
}

const nameIn = (card: Locator, index: number) =>
  index < CLIENT_NAMES.length
    ? card.getByRole('link', { name: CLIENT_NAMES[index], exact: true })
    : card.getByText(PROTECTED_NAME, { exact: true });

const menuNames = (page: Page) => menu(page).getByRole('menuitem').allTextContents();

/** El filtro por cliente queda en la URL y se ve el listado de sus facturas. */
async function expectFiltered(page: Page, index: number) {
  await expect(page).toHaveURL(new RegExp(`subscriberId=${uuid(9, index)}`, 'u'));
  await expect(page).not.toHaveURL(/vista=clientes/u);
  await expect(page.getByRole('list', { name: 'Facturas', exact: true })).toBeVisible();
}

test.describe('celular: facturas por cliente', () => {
  test.use(PHONE);

  test('el nombre y las cifras se leen completos a 320, 360, 375 y 430', async ({ page }) => {
    await setup(page);
    await openByClient(page);
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 812 });
      for (let index = 0; index < CLIENTS.length; index += 1) {
        const card = cards(page, BY_CLIENT).nth(index);
        const name = await readText(nameIn(card, index));
        expect.soft(name.visible, `${width}px, cliente ${index + 1}`).toBe(name.total);
        expect.soft(name.truncated, `${width}px, cliente ${index + 1}: desborda`).toBe(false);
        const values = card.locator('dd');
        await expect(values).toHaveCount(5);
        for (let field = 0; field < 5; field += 1) {
          const read = await readText(values.nth(field));
          expect.soft(read.visible, `${width}px, cliente ${index + 1}`).toBe(read.total);
        }
      }
      expect.soft(await pageOverflow(page), `${width}px: desborde`).toBe(0);
    }
  });

  for (const width of [320, 375]) {
    test(`zonas táctiles de 44 px a ${width} px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 812 });
      await setup(page);
      await openByClient(page);
      const small = await page
        .getByRole('list', { name: BY_CLIENT, exact: true })
        .locator('article button, article a[href]')
        .evaluateAll((nodes) =>
          nodes
            .map((node) => {
              const box = node.getBoundingClientRect();
              return {
                name: node.getAttribute('aria-label') ?? node.textContent?.trim() ?? '',
                width: Math.round(box.width),
                height: Math.round(box.height),
              };
            })
            .filter((box) => box.width < 44 || box.height < 44),
        );
      expect.soft(small, 'controles por debajo de 44 px').toEqual([]);
      await more(cards(page, BY_CLIENT).first()).tap();
      const heights = await menu(page)
        .getByRole('menuitem')
        .evaluateAll((items) => items.map((node) => node.getBoundingClientRect().height));
      expect(Math.min(...heights)).toBeGreaterThanOrEqual(44);
    });
  }

  for (const theme of ['light', 'dark'] as const) {
    test(`axe con el menú cerrado y abierto, tema ${theme === 'light' ? 'claro' : 'oscuro'}`, async ({
      page,
    }) => {
      await setup(page, { theme });
      await openByClient(page);
      await expect(page.locator('html')).toHaveClass(
        theme === 'dark' ? /(^|\s)dark(\s|$)/u : /^(?!.*(^|\s)dark(\s|$))/u,
      );
      expect.soft(await axeViolations(page), 'menú cerrado').toEqual([]);
      for (const index of [0, 3]) {
        await more(cards(page, BY_CLIENT).nth(index)).tap();
        await expect(menu(page).getByRole('menuitem').first()).toBeFocused();
        expect.soft(await axeViolations(page), `menú abierto, ${index + 1}`).toEqual([]);
        await page.keyboard.press('Escape');
        await expect(menu(page)).toBeHidden();
      }
    });
  }
});

for (const { mode, use } of MODES) {
  test.describe(`facturas por cliente, ${mode}`, () => {
    test.use(use);

    test('«Abrir ficha» y «Ver facturas», con el foco de vuelta al «⋯»', async ({ page }) => {
      await setup(page);
      // La pestaña nueva no hereda el simulador de la página. Se responde en blanco: si cargara el
      // portal, al cerrarla saldrían a la red las peticiones que aún esperan respuesta.
      await page.context().route(
        (url) => `${url.pathname}${url.search}` === fichaPath(1),
        (route) => route.fulfill({ contentType: 'text/html', body: '' }),
      );
      await openByClient(page);
      const card = cards(page, BY_CLIENT).first();
      await expect(more(card)).toHaveAccessibleName(`Más acciones de ${CLIENT_NAMES[0]}`);

      await openMenu(page, card, mode);
      expect(await menuNames(page)).toEqual(['Ver facturas', 'Abrir ficha']);
      await page.keyboard.press('Escape');
      await expect(menu(page)).toBeHidden();
      await expect(more(card)).toBeFocused();

      const [popup] = await Promise.all([
        page.waitForEvent('popup'),
        choose(page, card, 'Abrir ficha', mode),
      ]);
      await popup.waitForURL((url) => `${url.pathname}${url.search}` === fichaPath(1));
      // `noopener`: la pestaña nueva no puede tocar esta.
      expect(await popup.evaluate(() => window.opener === null)).toBe(true);
      await popup.close();
      await page.bringToFront();
      await expect(more(card)).toBeFocused();
      await expect(page).toHaveURL(/vista=clientes/u);

      await choose(page, card, 'Ver facturas', mode);
      await expectFiltered(page, 1);
    });

    test('cliente protegido: sin enlace a la ficha y con «Ver facturas»', async ({ page }) => {
      await setup(page);
      await openByClient(page);
      const card = cards(page, BY_CLIENT).nth(3);
      await expect(card.locator('a[href]')).toHaveCount(0);
      await expect(more(card)).toHaveAccessibleName(`Más acciones de ${PROTECTED_NAME}`);
      await openMenu(page, card, mode);
      expect(await menuNames(page)).toEqual(['Ver facturas']);
      await page.keyboard.press('Escape');
      await expect(more(card)).toBeFocused();
      await choose(page, card, 'Ver facturas', mode);
      await expectFiltered(page, 4);
    });
  });
}

test.describe('facturas por cliente a 1440 px: tabla con iconos', () => {
  for (const width of [1440]) {
    test(`${width} px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await setup(page);
      await openByClient(page);
      await expect(page.getByRole('list', { name: BY_CLIENT, exact: true })).toBeHidden();
      await expect(page.getByRole('button', { name: /^Más acciones de/u })).toHaveCount(0);
      const rows = page.getByRole('table', { name: BY_CLIENT, exact: true }).locator('tbody tr');
      await expect(rows).toHaveCount(CLIENTS.length);
      for (let index = 0; index < CLIENTS.length; index += 1) {
        const name = index < CLIENT_NAMES.length ? CLIENT_NAMES[index]! : PROTECTED_NAME;
        const cell = rows.nth(index).locator('td:last-child');
        const controls = cell.locator('button, a[href]').filter({ visible: true });
        await expect(
          cell.getByRole('button', { name: `Ver las facturas de ${name}` }),
        ).toBeVisible();
        const link = cell.getByRole('link', { name: `Abrir la ficha de ${name}` });
        if (index < CLIENT_NAMES.length) {
          await expect(controls).toHaveCount(2);
          await expect(link).toHaveAttribute('href', fichaPath(index + 1));
          await expect(link).toHaveAttribute('target', '_blank');
        } else {
          await expect(controls).toHaveCount(1);
          await expect(rows.nth(index).locator('a[href]')).toHaveCount(0);
        }
        const icons = await controls.evaluateAll((nodes) =>
          nodes.map((node) => ({
            text: node.textContent?.trim() ?? '',
            square: Math.abs(node.clientWidth - node.clientHeight) <= 1,
            icon: node.querySelectorAll('svg').length,
          })),
        );
        expect(icons.filter((box) => box.text || !box.square || box.icon !== 1)).toEqual([]);
      }
    });
  }
});

// --- 7. La tabla no apila los iconos --------------------------------------------------------

const BIG = { total: '99999999.00', pendingAmount: '12500000.00' };
/** Números de tamaño habitual: los de 30 y 40 caracteres se miden en los bloques de celular. */
const BIG_INVOICES = rowsOf(['pendiente', 'pagada', 'importada', 'anulada', 'emitible']).map(
  (row) => ({ ...row, ...BIG }),
);
const BIG_PAYMENTS = PAYMENTS.map((row) => ({
  ...row,
  amount: '99999999.00',
  allocatedAmount: '87500000.00',
  unallocatedAmount: '12499999.00',
}));
const BIG_CLIENTS = CLIENTS.map((row) => ({
  ...row,
  total: '99999999.00',
  pendingAmount: '12500000.00',
}));

/** Alto de fila, desplazamiento lateral y controles de acción visibles de una tabla. */
function measure(page: Page, table: string) {
  return page.getByRole('table', { name: table, exact: true }).evaluate((node) => {
    const scroller = node.parentElement!;
    const rows = Array.from(node.querySelectorAll('tbody tr'));
    const shown = (element: Element) => element.getClientRects().length > 0;
    const cells = rows.map((row) =>
      Array.from(row.querySelector('td:last-child')!.querySelectorAll('button, a[href]')).filter(
        shown,
      ),
    );
    return {
      container: scroller.clientWidth,
      overflow: scroller.scrollWidth - scroller.clientWidth,
      rowHeight: Math.max(...rows.map((row) => Math.round(row.getBoundingClientRect().height))),
      lines: Math.max(
        ...cells.map(
          (controls) =>
            new Set(
              controls.map((control) => {
                const box = control.getBoundingClientRect();
                return Math.round((box.top + box.height / 2) / 8);
              }),
            ).size,
        ),
      ),
      menus: cells.filter((controls) =>
        controls.some((control) => control.getAttribute('aria-label')?.startsWith('Más acciones')),
      ).length,
      both: cells.filter(
        (controls) =>
          controls.length > 1 &&
          controls.some((control) =>
            control.getAttribute('aria-label')?.startsWith('Más acciones'),
          ),
      ).length,
    };
  });
}

/**
 * Tablas que todavía se desplazan de lado a ese ancho, aun con el «⋯»: les sobran columnas, no
 * acciones. Quitar una columna es una decisión de producto; al resolverla se vacía esta lista.
 */
const STILL_WIDE: Record<number, readonly string[]> = {
  768: ['central · facturas', 'ficha · pagos', 'central · pagos'],
  1024: ['central · facturas', 'ficha · pagos', 'central · pagos'],
  1280: [],
};

test.describe('tabla a 768, 1024 y 1280 px: filas de una línea y sin iconos apilados', () => {
  for (const width of [768, 1024, 1280]) {
    test(`${width} px`, async ({ page }) => {
      test.setTimeout(120_000);
      await page.setViewportSize({ width, height: 900 });
      await setup(page, {
        invoices: BIG_INVOICES,
        payments: BIG_PAYMENTS,
        clients: BIG_CLIENTS,
      });
      for (const view of [...(Object.keys(VIEWS) as View[]), 'por cliente'] as const) {
        const list = view === 'por cliente' ? BY_CLIENT : VIEWS[view].list;
        if (view === 'por cliente') await openByClient(page);
        else await open(page, view);
        const found = await measure(page, list);
        test.info().annotations.push({ type: view, description: JSON.stringify(found) });
        console.log(`MED ${width} ${view} ${JSON.stringify(found)}`);
        expect.soft(found.lines, `${view}: acciones en una línea`).toBe(1);
        expect.soft(found.both, `${view}: un solo control por fila`).toBe(0);
        expect.soft(found.rowHeight, `${view}: alto de fila`).toBeLessThanOrEqual(72);
        if (!STILL_WIDE[width]!.includes(view))
          expect.soft(found.overflow, `${view}: sin desplazamiento lateral`).toBe(0);
        if (process.env.SHOTS)
          await page.getByRole('table', { name: list, exact: true }).screenshot({
            path: `${process.env.SHOTS}/remate-${width}-${view.replace(/[ ·]+/gu, '-')}.png`,
          });
      }
    });
  }
});

test.describe('el control de la fila recibe el foco al cerrar el diálogo', () => {
  for (const [width, name] of [
    [1024, /^Más acciones de la factura/u],
    [1280, /^Anular la factura/u],
  ] as const) {
    test(`${width} px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await setup(page);
      await open(page, 'ficha · facturas');
      const row = page.getByRole('table', { name: 'Facturas', exact: true }).locator('tbody tr');
      const control = row.first().getByRole('button', { name });
      await control.click();
      if (width === 1024) await item(page, 'Anular factura').click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toBeHidden();
      await expect(control).toBeFocused();
    });
  }
});
