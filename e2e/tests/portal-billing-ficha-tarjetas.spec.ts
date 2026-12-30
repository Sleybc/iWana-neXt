import { createRequire } from 'node:module';

import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page, type Route } from '@playwright/test';

import { CRM_SUBSCRIBER_KEYS } from './helpers/crm-subscriber-permissions';
import { seedPortalSession } from './helpers/portal-session';
import { chooseSelectOption } from './helpers/select-option';

/**
 * Facturación en la ficha del cliente (contrato DS 2026-12-08 §3.33, v2.64): tarjetas de la
 * pestaña Facturación y de «Estado de cuenta» en la Vista general, con la API simulada.
 * Los datos son sintéticos.
 */

// El simulador se valida contra el contrato compartido para que no se aleje de la API. Se carga la
// fuente, no `dist`: CI no compila los paquetes (mismo cargador que `portal-dashboard-empresa.spec`).
const { BillingAccountStatementSchema, BillingStatementLedgerSchema } = createRequire(
  import.meta.url,
)(
  '../../packages/shared/src/contracts/billing/billing-accounts.contract',
) as typeof import('../../packages/shared/src/contracts/billing/billing-accounts.contract');

const SUBSCRIBER_ID = '55555555-5555-4555-8555-555555555555';
const TENANT_ID = '22222222-2222-4222-8222-222222222222';
const CONTRACT_ID = '44444444-4444-4444-8444-444444444444';
const USER_ID = '77777777-7777-4777-8777-777777777777';
const TENANT_SLUG = 'tenant-facturacion-sintetico';
const NOW = '2026-11-05T12:00:00.000Z';

const BILLING_PERMISSIONS = [
  'billing.invoices.read',
  'billing.invoices.manage',
  'billing.payments.read',
  'billing.payments.register',
  'billing.courtesies.manage',
];

const TOKEN =
  'eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.' +
  btoa(
    JSON.stringify({
      sub: USER_ID,
      role: 'SUPPORT',
      tenantId: TENANT_ID,
      schemaName: 'tenant_facturacion_sintetico',
      type: 'tenant',
      exp: Math.floor(Date.now() / 1000) + 3600,
    }),
  ) +
  '.fakesig';

// --- Estado simulado ------------------------------------------------------------------------

interface Invoice {
  /** Pesos; admite centavos. `paid` incluye retenciones; `adjustment` es la cortesía sobre la factura. */
  total: number;
  paid?: number;
  adjustment?: number;
  /** Línea «Cortesía» que ya bajó `total`: suma en `totalCourtesy`, no en la franja. */
  courtesyLine?: number;
  withheld?: number;
  status?: 'EMITIDO' | 'IMPORTADO' | 'ANULADO' | 'BORRADOR';
  state?: 'PAGADO' | 'PARCIAL' | 'PENDIENTE' | 'VENCIDO';
}

interface World {
  invoices: Invoice[];
  /** Pagos registrados; `free` es lo no aplicado (saldo a favor). Pesos. */
  payments: {
    amount: number;
    free: number;
    allocations?: { invoice: number; amount: number }[];
    withholding?: { invoice: number; base: number; rate: string; amount: number };
  }[];
  buyerProtected?: boolean;
  impersonationHold?: boolean;
  anonymized?: boolean;
  /** Contrato activo sin facturas emitidas. */
  notStarted?: boolean;
}

const cents = (value = 0) => Math.round(value * 100);
const money = (valueCents: number) =>
  `${Math.floor(valueCents / 100)}.${String(valueCents % 100).padStart(2, '0')}`;
const uuid = (prefix: number, index: number) =>
  `${String(prefix).padStart(8, '0')}-0000-4000-8000-${String(index + 1).padStart(12, '0')}`;
const documentId = (index: number) => uuid(1, index);
const paymentId = (index: number) => uuid(2, index);

function documentResponse(invoice: Invoice, index: number) {
  const status = invoice.status ?? 'EMITIDO';
  const issued = status === 'EMITIDO' || status === 'IMPORTADO';
  const total = cents(invoice.total);
  const paid = issued ? Math.min(total, cents(invoice.paid)) : 0;
  const adjustment = issued ? Math.min(total - paid, cents(invoice.adjustment)) : 0;
  const pending = issued ? total - paid - adjustment : 0;
  const paymentState = issued
    ? (invoice.state ?? (pending === 0 ? 'PAGADO' : paid > 0 ? 'PARCIAL' : 'PENDIENTE'))
    : null;
  return {
    id: documentId(index),
    tenantId: TENANT_ID,
    periodId: status === 'IMPORTADO' ? null : uuid(3, index),
    contractId: CONTRACT_ID,
    subscriberId: SUBSCRIBER_ID,
    status,
    number:
      status === 'IMPORTADO' || status === 'BORRADOR'
        ? null
        : `DC-${String(index + 1).padStart(6, '0')}`,
    externalNumber: status === 'IMPORTADO' ? `UISP-${1000 + index}` : null,
    issueDate: status === 'BORRADOR' ? null : '2026-11-05',
    dueDate: '2026-11-19',
    periodStart: status === 'IMPORTADO' ? null : '2026-10-05',
    periodEnd: status === 'IMPORTADO' ? null : '2026-11-04',
    coveredStart: status === 'IMPORTADO' ? null : '2026-10-05',
    paymentState,
    buyerProtected: false,
    subtotal: money(total),
    taxTotal: '0.00',
    total: money(total),
    unbilledAdditionalCount: 0,
    blockingReason: null,
    createdAt: NOW,
    updatedAt: NOW,
    lines: [],
    paidAmount: money(paid),
    courtesyAmount: money(adjustment),
    pendingAmount: money(pending),
    withholdingAmount: money(issued ? Math.min(paid, cents(invoice.withheld)) : 0),
  };
}

function paymentResponse(payment: World['payments'][number], index: number) {
  return {
    id: paymentId(index),
    tenantId: TENANT_ID,
    subscriberId: SUBSCRIBER_ID,
    method: 'TRANSFERENCIA',
    amount: money(cents(payment.amount)),
    paidAt: '2026-11-06',
    idempotencyKey: `clave-sintetica-${index}`,
    status: 'REGISTRADO',
    createdBy: USER_ID,
    createdAt: NOW,
    allocatedAmount: money(cents(payment.amount) - cents(payment.free)),
    unallocatedAmount: money(cents(payment.free)),
    receiptNumber: index + 1,
    allocations: (payment.allocations ?? []).map((allocation, position) => ({
      id: uuid(5, index * 10 + position),
      tenantId: TENANT_ID,
      paymentId: paymentId(index),
      documentId: documentId(allocation.invoice),
      amount: money(cents(allocation.amount)),
      createdBy: USER_ID,
      createdAt: NOW,
    })),
    ...(payment.withholding
      ? {
          withholdingAmount: money(cents(payment.withholding.amount)),
          withholdings: [
            {
              id: uuid(6, index),
              paymentId: paymentId(index),
              documentId: documentId(payment.withholding.invoice),
              taxCode: 'RETE_FUENTE_SERVICIOS',
              base: money(cents(payment.withholding.base)),
              rate: payment.withholding.rate,
              amount: money(cents(payment.withholding.amount)),
              certificateNumber: null,
              voidedAt: null,
              createdBy: USER_ID,
              createdAt: NOW,
            },
          ],
        }
      : {}),
  };
}

const signedMoney = (valueCents: number) =>
  `${valueCents < 0 ? '-' : ''}${money(Math.abs(valueCents))}`;

/** Libro cronológico: cargos de las facturas y abonos de los pagos, con saldo corrido. */
function ledgerOf(world: World) {
  let balance = 0;
  const row = (kind: 'DOCUMENTO' | 'PAGO', index: number, debit: number, paid: number) => {
    balance += debit - paid;
    return {
      kind,
      date: '2026-11-05',
      reference: kind === 'DOCUMENTO' ? `DC-${String(index + 1).padStart(6, '0')}` : null,
      debit: money(debit),
      credit: money(paid),
      balance: signedMoney(balance),
      documentId: kind === 'DOCUMENTO' ? documentId(index) : null,
      paymentId: kind === 'PAGO' ? paymentId(index) : null,
      dueDate: kind === 'DOCUMENTO' ? '2026-11-19' : null,
      ...(kind === 'PAGO' ? { method: 'TRANSFERENCIA', receiptNumber: index + 1 } : {}),
      ...(kind === 'DOCUMENTO' ? { late: false } : {}),
    };
  };
  const rows = [
    ...world.invoices.map((invoice, index) => row('DOCUMENTO', index, cents(invoice.total), 0)),
    ...world.payments.map((payment, index) => row('PAGO', index, 0, cents(payment.amount))),
  ];
  return BillingStatementLedgerSchema.parse({
    subscriberId: SUBSCRIBER_ID,
    from: null,
    to: '2026-11-05',
    openingBalance: '0.00',
    closingBalance: signedMoney(balance),
    buyerProtected: false,
    rows,
  });
}

function statementOf(world: World) {
  const documents = world.invoices.map(documentResponse);
  const inPortfolio = documents.filter(
    (document) => document.status === 'EMITIDO' || document.status === 'IMPORTADO',
  );
  const sum = (pick: (document: (typeof documents)[number]) => string) =>
    inPortfolio.reduce((acc, document) => acc + Math.round(Number(pick(document)) * 100), 0);
  const lineCourtesy = world.invoices.reduce((acc, item) => acc + cents(item.courtesyLine), 0);
  return BillingAccountStatementSchema.parse({
    subscriberId: SUBSCRIBER_ID,
    buyerProtected: world.buyerProtected ?? false,
    impersonationHold: world.impersonationHold ?? false,
    totalInvoiced: money(sum((document) => document.total)),
    totalPaid: money(sum((document) => document.paidAmount)),
    totalCourtesy: money(sum((document) => document.courtesyAmount) + lineCourtesy),
    totalPending: money(sum((document) => document.pendingAmount)),
    totalWithholding: money(sum((document) => document.withholdingAmount)),
    creditBalance: money(world.payments.reduce((acc, item) => acc + cents(item.free), 0)),
    documents,
    payments: world.payments.map(paymentResponse),
    courtesies: [],
    contractSummaries: world.notStarted
      ? [
          {
            contractId: CONTRACT_ID,
            totalInvoiced: '0.00',
            totalPaid: '0.00',
            totalCourtesy: '0.00',
            totalPending: '0.00',
            periodState: 'SIN_DOCUMENTO',
            billingNotStarted: true,
          },
        ]
      : [],
  });
}

const subscriber = (anonymized: boolean) => ({
  id: SUBSCRIBER_ID,
  tenantId: TENANT_ID,
  userId: null,
  partyId: null,
  privacyRestricted: false,
  anonymizedAt: anonymized ? NOW : null,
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
});

interface MockOptions {
  permissions?: string[];
  /** Responde el estado de cuenta antes que el simulador normal; `false` = seguir normal. */
  onStatement?: (route: Route) => Promise<boolean>;
  /** El titular es agente de retención. */
  withholding?: boolean;
}

async function setup(page: Page, world: World, options: MockOptions = {}) {
  const calls = { statement: 0, mutations: [] as string[] };
  await seedPortalSession(page, { token: TOKEN, tenantSlug: TENANT_SLUG });
  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace(/^.*\/api\/v1/u, '');
    const method = request.method();
    const data = (value: unknown, status = 200) => route.fulfill({ status, json: { data: value } });
    const list = (rows: unknown[]) =>
      route.fulfill({
        json: {
          data: rows,
          meta: {
            nextCursor: null,
            total: rows.length,
            totalIsEstimate: false,
            page: 1,
            limit: 5,
            totalPages: Math.max(1, Math.ceil(rows.length / 5)),
            hasMore: false,
            mode: 'page',
            capabilities: { randomAccess: true, sortableFields: [] },
            sort: null,
          },
        },
      });

    if (method === 'POST') {
      const body = (request.postDataJSON() ?? {}) as Record<string, any>;
      const apply = (allocations: { documentId: string; amount: string }[] = []) => {
        for (const allocation of allocations) {
          const index = world.invoices.findIndex((_, i) => documentId(i) === allocation.documentId);
          const invoice = world.invoices[index]!;
          invoice.paid = (invoice.paid ?? 0) + Number(allocation.amount);
          const left = invoice.total - invoice.paid - (invoice.adjustment ?? 0);
          invoice.state = left <= 0 ? 'PAGADO' : invoice.state;
        }
        return allocations.reduce((acc, item) => acc + Number(item.amount), 0);
      };
      if (path === '/billing/payments') {
        calls.mutations.push('pago');
        const applied = apply(body.allocations);
        world.payments.push({ amount: Number(body.amount), free: Number(body.amount) - applied });
        return data(paymentResponse(world.payments.at(-1)!, world.payments.length - 1), 201);
      }
      const credit = /^\/billing\/payments\/([^/]+)\/allocations$/u.exec(path);
      if (credit) {
        calls.mutations.push('saldo');
        const index = world.payments.findIndex((_, i) => paymentId(i) === credit[1]);
        const payment = world.payments[index]!;
        payment.free -= apply(body.allocations);
        return data(paymentResponse(payment, index));
      }
      const courtesy = /^\/billing\/documents\/([^/]+)\/courtesies$/u.exec(path);
      if (courtesy) {
        calls.mutations.push('cortesia');
        const index = world.invoices.findIndex((_, i) => documentId(i) === courtesy[1]);
        const invoice = world.invoices[index]!;
        invoice.adjustment = (invoice.adjustment ?? 0) + Number(body.amount);
        if (invoice.total - (invoice.paid ?? 0) - invoice.adjustment <= 0) invoice.state = 'PAGADO';
        return data(
          {
            id: uuid(4, 0),
            documentId: courtesy[1],
            subscriberId: SUBSCRIBER_ID,
            application: 'AJUSTE_SOBRE_EMITIDO',
            target: 'VALOR',
            sourceLineId: null,
            lineId: null,
            amount: money(cents(Number(body.amount))),
            reasonCode: body.reasonCode,
            note: null,
            status: 'ACTIVA',
            voidReasonCode: null,
            voidNote: null,
            voidedAt: null,
            voidedBy: null,
            createdBy: USER_ID,
            createdAt: NOW,
          },
          201,
        );
      }
      if (path === '/billing/documents/generate-first-charge') {
        calls.mutations.push('primer-cobro');
        world.notStarted = false;
        world.invoices.push({ total: 89_900, state: 'PENDIENTE' });
        return data({
          contractId: CONTRACT_ID,
          anchorDate: '2026-11-01',
          anchorSource: 'START_DATE',
          installationFee: { outcome: 'NOT_APPLICABLE', amount: null },
          fiscalData: { outcome: 'ALREADY_SET', frozenFields: [], missingFields: [] },
          summary: {
            generated: 1,
            failed: 0,
            notDue: 0,
            existing: 0,
            omittedImpersonation: 0,
            omittedTermination: 0,
            blocked: 0,
            withoutCycle: 0,
            unbilledAdditionalDocuments: 0,
          },
          regularizedDrafts: { unblocked: 0, rescheduled: 0 },
        });
      }
    }

    if (path === `/billing/subscribers/${SUBSCRIBER_ID}/statement`) {
      calls.statement += 1;
      if (options.onStatement && (await options.onStatement(route))) return;
      return data(statementOf(world));
    }
    if (path === `/billing/subscribers/${SUBSCRIBER_ID}/email-log`) {
      return data({ subscriberId: SUBSCRIBER_ID, entries: [] });
    }
    if (path === `/billing/subscribers/${SUBSCRIBER_ID}/withholding-options`) {
      return data({
        subscriberId: SUBSCRIBER_ID,
        eligible: options.withholding ?? false,
        eligibility: options.withholding ? 'AGENTE_RETENEDOR' : null,
        options: options.withholding
          ? [
              {
                taxCode: 'RETE_FUENTE_SERVICIOS',
                name: 'Retefuente',
                suggestedRate: '2.5',
                source: 'PRESET',
              },
            ]
          : [],
      });
    }
    if (path === `/billing/subscribers/${SUBSCRIBER_ID}/statement/ledger`) {
      return data(ledgerOf(world));
    }
    if (path === '/billing/documents') return list(statementOf(world).documents);
    const detail = /^\/billing\/documents\/([^/]+)$/u.exec(path);
    if (detail) return data(statementOf(world).documents.find((item) => item.id === detail[1]));
    if (path === `/crm/subscribers/${SUBSCRIBER_ID}/360`) {
      return data({
        subscriber: subscriber(world.anonymized ?? false),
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
    if (path === '/auth/me') {
      return data({
        sub: USER_ID,
        email: 'sha256:operador-sintetico',
        role: 'SUPPORT',
        tenantId: TENANT_ID,
        schemaName: 'tenant_facturacion_sintetico',
        jti: 'jti-sintetico',
        type: 'tenant',
        passwordResetRequired: false,
      });
    }
    if (path === '/access-control/me/effective-permissions') {
      return data({
        effectivePermissions: options.permissions ?? [
          ...CRM_SUBSCRIBER_KEYS.ADMIN,
          ...BILLING_PERMISSIONS,
        ],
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
  return calls;
}

// --- Lectura de pantalla --------------------------------------------------------------------

const FICHA = `/dashboard/crm/subscribers/${SUBSCRIBER_ID}`;
const LABELS = ['Deuda pendiente', 'Saldo a favor', 'Total facturado', 'Total pagado'] as const;

const overviewGroup = (page: Page) =>
  page.getByRole('group', { name: 'Indicadores del estado de cuenta' });
const billingGroup = (page: Page) =>
  page.getByRole('group', { name: 'Indicadores de facturación' });

/** Pesos con centavos solo si los hay, con los decimales fijados (contrato v2.64). */
function formatter(page: Page) {
  return (value: number) =>
    page.evaluate((amount) => {
      const digits = Number.isInteger(amount) ? 0 : 2;
      return new Intl.NumberFormat('es-CO', {
        style: 'currency',
        currency: 'COP',
        minimumFractionDigits: digits,
        maximumFractionDigits: digits,
      }).format(amount);
    }, value);
}

/** Ningún importe con decimales en cero: `$ 65.000`, nunca `$ 65.000,00`. */
const ZERO_CENTS = /,00(?!\d)/u;

async function readCards(group: Locator) {
  await expect(group.locator('article').first()).toBeVisible();
  return group.locator('article').evaluateAll((cards) =>
    cards.map((card) => {
      const plain = (text: string | null | undefined) => (text ?? '').replace(/\s/gu, ' ').trim();
      const [header, figure, line] = Array.from(card.children);
      const bar = card.querySelector('[role="img"]');
      return {
        label: plain(header?.textContent),
        figure: plain(figure?.textContent),
        line: plain(line?.textContent),
        bar: bar ? plain(bar.getAttribute('aria-label')) : null,
        painted: bar ? bar.children.length : 0,
      };
    }),
  );
}

// --- 1. Cifras, textos y franjas ------------------------------------------------------------

const paidInvoices = (count: number, amount = 89_900): Invoice[] =>
  Array.from({ length: count }, () => ({ total: amount, paid: amount }));

interface Card {
  figure: number;
  line: string;
  parts: [string, number][];
}

interface Case {
  name: string;
  world: World;
  cards: [Card, Card, Card, Card];
  notes?: (fmt: (value: number) => Promise<string>) => Promise<string[]>;
}

const card = (figure: number, line: string, ...parts: [string, number][]): Card => ({
  figure,
  line,
  parts,
});
const debt = (line: string, overdue: number, upcoming: number) =>
  card(overdue + upcoming, line, ['Vencida', overdue], ['Por vencer', upcoming]);
const credit = (value: number) =>
  card(value, value > 0 ? 'Disponible' : 'Sin saldo disponible', ['Disponible', value]);
const invoiced = (line: string, paid: number, pending: number, discounted: number) =>
  card(
    paid + pending + discounted,
    line,
    ['Pagado', paid],
    ['Pendiente', pending],
    ['Descontado por cortesías', discounted],
  );
const paidCard = (total: number, withheld: number) =>
  card(
    total,
    total > 0 ? 'Aplicado a facturas' : 'Sin pagos aplicados',
    ['Pagos', total - withheld],
    ['Retenciones', withheld],
  );

const CASES: Case[] = [
  {
    name: 'con mora',
    world: {
      invoices: [
        ...paidInvoices(12),
        { total: 89_900, state: 'VENCIDO' },
        { total: 89_900, state: 'VENCIDO' },
        { total: 89_900, state: 'PENDIENTE' },
      ],
      payments: [],
    },
    cards: [
      debt('2 facturas vencidas', 179_800, 89_900),
      credit(0),
      invoiced('En 15 facturas', 1_078_800, 269_700, 0),
      paidCard(1_078_800, 0),
    ],
  },
  {
    name: 'abono parcial vencido',
    world: { invoices: [{ total: 100_000, paid: 40_000, state: 'VENCIDO' }], payments: [] },
    cards: [
      debt('1 factura vencida', 60_000, 0),
      credit(0),
      invoiced('En 1 factura', 40_000, 60_000, 0),
      paidCard(40_000, 0),
    ],
  },
  {
    name: 'por vencer',
    world: {
      invoices: [
        ...paidInvoices(1),
        { total: 89_900, state: 'PENDIENTE' },
        { total: 89_900, paid: 9_900, state: 'PARCIAL' },
      ],
      payments: [],
    },
    cards: [
      debt('2 facturas por vencer', 0, 169_900),
      credit(0),
      invoiced('En 3 facturas', 99_800, 169_900, 0),
      paidCard(99_800, 0),
    ],
  },
  {
    name: 'al día con saldo a favor',
    world: { invoices: paidInvoices(14), payments: [{ amount: 45_000, free: 45_000 }] },
    cards: [
      debt('Nada pendiente', 0, 0),
      credit(45_000),
      invoiced('En 14 facturas', 1_258_600, 0, 0),
      paidCard(1_258_600, 0),
    ],
  },
  {
    name: 'con retenciones y cortesías',
    world: {
      invoices: [
        ...paidInvoices(12),
        { total: 89_900, paid: 89_900, withheld: 83_200 },
        { total: 114_800, paid: 89_900, adjustment: 24_900 },
        { total: 65_000, state: 'PENDIENTE' },
      ],
      payments: [{ amount: 45_000, free: 45_000 }],
    },
    cards: [
      debt('1 factura por vencer', 0, 65_000),
      credit(45_000),
      invoiced('En 15 facturas', 1_258_600, 65_000, 24_900),
      paidCard(1_258_600, 83_200),
    ],
    notes: async (fmt) => [
      `Retenciones ${await fmt(83_200)}, ya incluidas en lo pagado`,
      `Cortesías ${await fmt(24_900)}, ya descontadas`,
    ],
  },
  {
    name: 'cortesía en línea',
    world: { invoices: [{ total: 69_900, paid: 69_900, courtesyLine: 20_000 }], payments: [] },
    cards: [
      debt('Nada pendiente', 0, 0),
      credit(0),
      invoiced('En 1 factura', 69_900, 0, 0),
      paidCard(69_900, 0),
    ],
    notes: async (fmt) => [`Cortesías ${await fmt(20_000)}, ya descontadas`],
  },
  {
    name: 'facturas importadas',
    world: {
      invoices: [
        { total: 50_000, paid: 50_000, status: 'IMPORTADO' },
        { total: 70_000, status: 'IMPORTADO', state: 'VENCIDO' },
        ...paidInvoices(1),
      ],
      payments: [],
    },
    cards: [
      debt('1 factura vencida', 70_000, 0),
      credit(0),
      invoiced('En 3 facturas', 139_900, 70_000, 0),
      paidCard(139_900, 0),
    ],
  },
  {
    name: 'anuladas y borradores',
    world: {
      invoices: [
        ...paidInvoices(2),
        { total: 500_000, status: 'ANULADO' },
        { total: 700_000, status: 'BORRADOR' },
      ],
      payments: [],
    },
    cards: [
      debt('Nada pendiente', 0, 0),
      credit(0),
      invoiced('En 2 facturas', 179_800, 0, 0),
      paidCard(179_800, 0),
    ],
  },
  {
    name: 'importes grandes',
    world: {
      invoices: [
        { total: 118_450_000, paid: 118_450_000, withheld: 4_738_000 },
        { total: 1_250_000, adjustment: 1_250_000, state: 'PAGADO' },
        { total: 6_242_650, state: 'VENCIDO' },
        { total: 6_242_650, state: 'VENCIDO' },
        { total: 6_242_650, state: 'PENDIENTE' },
      ],
      payments: [{ amount: 3_100_000, free: 3_100_000 }],
    },
    cards: [
      debt('2 facturas vencidas', 12_485_300, 6_242_650),
      credit(3_100_000),
      invoiced('En 5 facturas', 118_450_000, 18_727_950, 1_250_000),
      paidCard(118_450_000, 4_738_000),
    ],
    notes: async (fmt) => [
      `Retenciones ${await fmt(4_738_000)}, ya incluidas en lo pagado`,
      `Cortesías ${await fmt(1_250_000)}, ya descontadas`,
    ],
  },
  {
    name: 'centavos',
    world: {
      invoices: [
        { total: 100.6, state: 'VENCIDO' },
        { total: 200.25, state: 'PENDIENTE' },
      ],
      payments: [],
    },
    cards: [
      debt('1 factura vencida', 100.6, 200.25),
      credit(0),
      invoiced('En 2 facturas', 0, 300.85, 0),
      paidCard(0, 0),
    ],
  },
  {
    name: 'sin facturas',
    world: { invoices: [], payments: [] },
    cards: [
      debt('Nada pendiente', 0, 0),
      credit(0),
      invoiced('Sin facturas emitidas', 0, 0, 0),
      paidCard(0, 0),
    ],
  },
];

test.describe('tarjetas de facturación: cifras, textos y franjas', () => {
  for (const scenario of CASES) {
    test(`${scenario.name}: la Vista general y Facturación dicen lo mismo`, async ({ page }) => {
      const world = structuredClone(scenario.world);
      await setup(page, world);
      await page.goto(FICHA);
      const fmt = formatter(page);

      const expected = [];
      for (const [index, item] of scenario.cards.entries()) {
        // Los tramos suman la cifra (en centavos).
        expect(item.parts.reduce((acc, [, value]) => acc + cents(value), 0)).toBe(
          cents(item.figure),
        );
        const parts = [];
        for (const [name, value] of item.parts) parts.push(`${name} ${await fmt(value)}`);
        expected.push({
          label: LABELS[index],
          figure: (await fmt(item.figure)).replace(/\s/gu, ' '),
          line: item.line,
          bar: `${LABELS[index]}: ${parts.join(', ')}`.replace(/\s/gu, ' '),
          painted: item.parts.filter(([, value]) => value > 0).length,
        });
      }

      const overview = await readCards(overviewGroup(page));
      expect(overview).toEqual(expected.slice(0, 2));
      const notes = scenario.notes ? await scenario.notes(fmt) : [];
      const panel = page.getByRole('region', { name: 'Estado de cuenta' });
      for (const note of notes) await expect(panel).toContainText(note.replace(/\s/gu, ' '));

      await page.getByRole('tab', { name: 'Facturación' }).click();
      expect(await readCards(billingGroup(page))).toEqual(expected);
      const body = page.getByRole('tabpanel', { name: 'Facturación' });
      for (const note of notes) await expect(body).toContainText(note.replace(/\s/gu, ' '));
      if (!notes.length) {
        await expect(body.getByText(/ya incluidas en lo pagado|ya descontadas/u)).toHaveCount(0);
      }
      await expect(body.getByText(ZERO_CENTS)).toHaveCount(0);
    });
  }

  test('los importes muestran centavos solo si los hay', async ({ page }) => {
    await setup(page, {
      invoices: [
        { total: 65_000, state: 'VENCIDO' },
        { total: 100.6, state: 'PENDIENTE' },
        { total: 89_900.01, paid: 89_900.01 },
      ],
      payments: [{ amount: 45_000, free: 45_000 }],
    });
    await page.goto(`${FICHA}?tab=facturacion`);
    await expect
      .poll(async () => (await readCards(billingGroup(page))).map((item) => item.figure))
      .toEqual(['$ 65.100,60', '$ 45.000', '$ 155.000,61', '$ 89.900,01']);
  });
});

// --- 2. Tras actuar -------------------------------------------------------------------------

async function expectFigures(group: Locator, fmt: ReturnType<typeof formatter>, values: number[]) {
  const expected = [];
  for (const value of values) expected.push((await fmt(value)).replace(/\s/gu, ' '));
  await expect
    .poll(async () => (await readCards(group)).map((item) => item.figure))
    .toEqual(expected);
}

/** Deuda, saldo, facturado y pagado en Facturación; deuda y saldo en la Vista general. */
async function expectBoth(page: Page, values: [number, number, number, number]) {
  const fmt = formatter(page);
  await expectFigures(billingGroup(page), fmt, values);
  await page.getByRole('tab', { name: 'Vista general' }).click();
  await expectFigures(overviewGroup(page), fmt, values.slice(0, 2));
}

test.describe('tarjetas de facturación: tras actuar', () => {
  test('registrar un pago actualiza las dos pantallas', async ({ page }) => {
    const calls = await setup(page, {
      invoices: [{ total: 89_900, state: 'VENCIDO' }],
      payments: [],
    });
    await page.goto(`${FICHA}?tab=facturacion`);
    await expectFigures(billingGroup(page), formatter(page), [89_900, 0, 89_900, 0]);

    await page.getByRole('button', { name: 'Registrar pago' }).click();
    const dialog = page.getByRole('dialog', { name: 'Registrar pago' });
    await chooseSelectOption(page, dialog, 'Método de pago', 'Efectivo');
    await dialog
      .getByLabel(/^(Monto|Valor)/u)
      .first()
      .fill('100000');
    await dialog.getByRole('button', { name: 'Registrar pago', exact: true }).click();
    await expect(dialog).toBeHidden();

    expect(calls.mutations).toEqual(['pago']);
    await expectBoth(page, [0, 10_100, 89_900, 89_900]);
  });

  test('un posible pago repetido avisa antes de guardar y deja registrarlo', async ({ page }) => {
    const calls = await setup(page, {
      invoices: [{ total: 89_900, state: 'VENCIDO' }],
      payments: [],
    });
    const sent: { confirmDuplicate?: boolean; key: string | undefined }[] = [];
    // Se registra después de `setup`, así que se evalúa antes: rechaza lo que llegue sin confirmar
    // y pierde la primera confirmación, como un corte de red.
    let cut = true;
    await page.route('**/api/v1/billing/payments', async (route) => {
      const request = route.request();
      if (request.method() !== 'POST') return route.fallback();
      const { confirmDuplicate } = request.postDataJSON() as { confirmDuplicate?: boolean };
      sent.push({ confirmDuplicate, key: request.headers()['idempotency-key'] });
      if (confirmDuplicate) {
        if (!cut) return route.fallback();
        cut = false;
        return route.abort('failed');
      }
      return route.fulfill({
        status: 409,
        json: {
          code: 'BILLING_PAYMENT_POSSIBLE_DUPLICATE',
          message: 'Ya hay un pago igual de este cliente.',
          details: { receiptNumber: 128, registeredAt: '2026-11-13T15:04:05.000Z' },
        },
      });
    });
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto(`${FICHA}?tab=facturacion`);

    await page.getByRole('button', { name: 'Registrar pago' }).click();
    const dialog = page.getByRole('dialog', { name: 'Registrar pago' });
    await chooseSelectOption(page, dialog, 'Método de pago', 'Efectivo');
    const amount = dialog.getByLabel(/^Monto del pago/u);
    await amount.fill('100000');
    await dialog.getByRole('button', { name: 'Registrar pago', exact: true }).click();

    const warning = dialog.getByRole('group', { name: 'Posible pago repetido' });
    await expect(warning).toBeFocused();
    await expect(warning).toBeInViewport();
    await expect(warning).toContainText('recibo N.º 128, registrado el');
    await expect(amount).toHaveValue('100000');
    expect(calls.mutations).toEqual([]);

    await expect(warning).not.toContainText('..');
    const confirm = warning.getByRole('button', { name: 'Registrar de todos modos' });
    await confirm.click();
    // A 320 × 568 el error de la confirmación se ve entero y tiene el foco.
    const error = dialog.getByRole('alert').locator('xpath=..');
    await expect(error).toBeInViewport({ ratio: 1 });
    await expect(error).toBeFocused();
    expect(calls.mutations).toEqual([]);

    await confirm.click();
    await expect(dialog).toBeHidden();
    expect(calls.mutations).toEqual(['pago']);
    expect(sent.map((item) => item.confirmDuplicate)).toEqual([undefined, true, true]);
    expect(new Set(sent.map((item) => item.key)).size).toBe(1);
  });

  test('si el saldo cambió, relee y conserva lo escrito', async ({ page }) => {
    const world: World = { invoices: [{ total: 89_900, state: 'VENCIDO' }], payments: [] };
    const calls = await setup(page, world);
    // Otro pago entra entre abrir el formulario y guardar: quedan 30.000 pendientes.
    await page.route('**/api/v1/billing/payments', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      world.invoices[0]!.paid = 59_900;
      return route.fulfill({
        status: 422,
        json: { code: 'BILLING_ALLOCATION_EXCEEDS_BALANCE', message: 'Excede el saldo.' },
      });
    });
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto(`${FICHA}?tab=facturacion`);

    await page.getByRole('button', { name: 'Registrar pago' }).click();
    const dialog = page.getByRole('dialog', { name: 'Registrar pago' });
    await chooseSelectOption(page, dialog, 'Método de pago', 'Efectivo');
    const amount = dialog.getByLabel(/^Monto del pago/u);
    await amount.fill('100000');
    await dialog.getByRole('button', { name: 'Registrar pago', exact: true }).click();

    const notice = dialog.getByText(/Actualizamos los saldos; revisa la distribución/u);
    await expect(notice).toBeInViewport({ ratio: 1 });
    await expect(dialog.locator(':focus')).toContainText('El saldo de la factura cambió');
    await expect(amount).toHaveValue('100000');
    await expect(dialog.getByLabel(/^Monto aplicado a/u)).toHaveValue(/^30000/u);
    expect(calls.mutations).toEqual([]);
  });

  test('aplicar saldo a favor actualiza las dos pantallas', async ({ page }) => {
    const calls = await setup(page, {
      invoices: [{ total: 89_900, state: 'VENCIDO' }],
      payments: [{ amount: 45_000, free: 45_000 }],
    });
    await page.goto(`${FICHA}?tab=facturacion`);
    await expectFigures(billingGroup(page), formatter(page), [89_900, 45_000, 89_900, 0]);

    await page.getByRole('button', { name: 'Aplicar saldo a favor' }).click();
    const dialog = page.getByRole('dialog', { name: 'Aplicar saldo a favor' });
    await dialog.getByRole('button', { name: 'Aplicar saldo a favor', exact: true }).click();
    await expect(dialog).toBeHidden();

    expect(calls.mutations).toEqual(['saldo']);
    await expectBoth(page, [44_900, 0, 89_900, 45_000]);
  });

  test('otorgar una cortesía actualiza las dos pantallas', async ({ page }) => {
    const calls = await setup(page, {
      invoices: [{ total: 89_900, state: 'PENDIENTE' }],
      payments: [],
    });
    await page.goto(`${FICHA}?tab=facturacion`);
    await expectFigures(billingGroup(page), formatter(page), [89_900, 0, 89_900, 0]);

    await page.getByRole('button', { name: /^Otorgar cortesía en la factura/u }).click();
    const dialog = page.getByRole('dialog', { name: 'Otorgar cortesía' });
    await dialog.getByLabel('Valor de la cortesía (IVA incluido)').fill('20000');
    await chooseSelectOption(page, dialog, /^Motivo/u, 'Promoción comercial');
    await dialog.getByRole('button', { name: 'Otorgar cortesía', exact: true }).click();
    await expect(dialog).toBeHidden();

    expect(calls.mutations).toEqual(['cortesia']);
    await expectFigures(billingGroup(page), formatter(page), [69_900, 0, 89_900, 0]);
    await expect(
      billingGroup(page).getByRole('img', { name: /^Total facturado/u }),
    ).toHaveAttribute('aria-label', /Descontado por cortesías \$\s20\.000/u);
    await expectBoth(page, [69_900, 0, 89_900, 0]);
  });

  test('generar el primer cobro actualiza las dos pantallas', async ({ page }) => {
    const calls = await setup(page, { invoices: [], payments: [], notStarted: true });
    await page.goto(`${FICHA}?tab=facturacion`);
    await expectFigures(billingGroup(page), formatter(page), [0, 0, 0, 0]);

    await page.getByRole('button', { name: 'Generar primer cobro' }).click();
    await page
      .getByRole('dialog', { name: 'Generar primer cobro' })
      .getByRole('button', { name: 'Generar primer cobro', exact: true })
      .click();
    await expect(page.getByText('Se generó el primer cobro')).toBeVisible();

    expect(calls.mutations).toEqual(['primer-cobro']);
    await expectBoth(page, [89_900, 0, 89_900, 0]);
  });
});

// --- 2b. El resto de Facturación de la ficha -------------------------------------------------

/** Centavos en facturas, pagos y libro; los pagos superan lo facturado: el libro queda a favor. */
const WITH_CENTS: World = {
  invoices: [
    { total: 89_900, paid: 89_900, withheld: 1_888.66 },
    { total: 100.6, state: 'VENCIDO' },
    { total: 65_000.25, state: 'PENDIENTE' },
  ],
  payments: [
    {
      amount: 88_011.34,
      free: 0,
      allocations: [{ invoice: 0, amount: 89_900 }],
      withholding: { invoice: 0, base: 75_546.4, rate: '2.5000', amount: 1_888.66 },
    },
    { amount: 200_000.4, free: 200_000.4 },
  ],
};

test.describe('tarjetas de facturación: el mismo formato en el resto de la ficha', () => {
  test('facturas, pagos y detalle, libro mayor y diálogos', async ({ page }) => {
    await setup(page, structuredClone(WITH_CENTS), { withholding: true });
    const noZeroCents = async (scope: Locator) => {
      await expect(scope.getByText(ZERO_CENTS)).toHaveCount(0);
    };
    const tabpanel = page.getByRole('tabpanel', { name: 'Facturación' });

    await page.goto(`${FICHA}?tab=facturacion`);
    await expect(tabpanel.getByRole('cell', { name: '$ 65.000,25' }).first()).toBeVisible();
    await expect(tabpanel.getByRole('cell', { name: '$ 89.900', exact: true })).toBeVisible();
    await noZeroCents(tabpanel);

    await page.getByRole('tab', { name: 'Pagos', exact: true }).click();
    await expect(tabpanel.getByRole('cell', { name: '$ 200.000,40' }).first()).toBeVisible();
    await noZeroCents(tabpanel);
    // A 1280 px la tabla de pagos no tiene ancho para los iconos: la fila ofrece el «⋯».
    await tabpanel
      .getByRole('button', { name: /^Más acciones del pago/u })
      .first()
      .click();
    await page.getByRole('menuitem', { name: 'Ver detalle', exact: true }).click();
    const detail = page.getByRole('dialog');
    await expect(detail.getByText('$ 88.011,34').first()).toBeVisible();
    await expect(detail.getByText('$ 1.888,66').first()).toBeVisible();
    await expect(detail.getByText('$ 89.900', { exact: true }).first()).toBeVisible();
    await noZeroCents(detail);
    await page.keyboard.press('Escape');
    await expect(detail).toBeHidden();

    await page.getByRole('tab', { name: 'Estado de cuenta' }).click();
    await expect(tabpanel.getByText('$ 133.010,89 a favor').first()).toBeVisible();
    await noZeroCents(tabpanel);

    await page.getByRole('button', { name: 'Registrar pago' }).click();
    const pay = page.getByRole('dialog', { name: 'Registrar pago' });
    await pay.getByLabel('Monto del pago (COP)').fill('100.60');
    await pay.getByRole('button', { name: 'Agregar retención' }).click();
    await pay.getByLabel('Base (COP)').fill('1000000');
    await pay.getByLabel('Valor retenido (COP)').fill('1');
    await pay.getByLabel('Valor retenido (COP)').blur();
    await expect(
      pay.getByText(/Valor recibido: \$\s100,60 \+ Retenciones: \$\s1 =/u),
    ).toBeVisible();
    await noZeroCents(pay);
    await page.keyboard.press('Escape');
    await page.goto(`${FICHA}?tab=facturacion`);

    await page
      .getByRole('button', { name: /^Otorgar cortesía en la factura/u })
      .first()
      .click();
    const courtesy = page.getByRole('dialog', { name: 'Otorgar cortesía' });
    await courtesy.getByLabel('Valor de la cortesía (IVA incluido)').fill('100.10');
    await expect(courtesy.getByText(/100,10/u).first()).toBeVisible();
    await noZeroCents(courtesy);
  });
});

// --- 3. Estados -----------------------------------------------------------------------------

const DEBTOR: World = {
  invoices: [{ total: 89_900, state: 'VENCIDO' }],
  payments: [{ amount: 45_000, free: 45_000 }],
};

test.describe('tarjetas de facturación: estados', () => {
  for (const [screen, url] of [
    ['Vista general', FICHA],
    ['Facturación', `${FICHA}?tab=facturacion`],
  ] as const) {
    const group = screen === 'Facturación' ? billingGroup : overviewGroup;

    test(`${screen}: mientras carga no hay tarjetas ni ceros`, async ({ page }) => {
      let release!: () => void;
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      await setup(page, structuredClone(DEBTOR), {
        onStatement: async () => {
          await held;
          return false;
        },
      });
      await page.goto(url);
      await expect(
        page.getByRole('status', { name: 'Cargando información de facturación' }),
      ).toBeVisible();
      await expect(group(page)).toHaveCount(0);
      await expect(page.getByText(/^\$\s0$/u)).toHaveCount(0);
      release();
      await expect(group(page).locator('article').first()).toBeVisible();
    });

    test(`${screen}: el error ofrece reintentar y después muestra las tarjetas`, async ({
      page,
    }) => {
      let fail = true;
      await setup(page, structuredClone(DEBTOR), {
        onStatement: async (route) => {
          if (!fail) return false;
          await route.fulfill({ status: 500, json: { message: 'Fallo sintético' } });
          return true;
        },
      });
      await page.goto(url);
      await expect(page.getByText('No pudimos cargar la información de facturación')).toBeVisible();
      await expect(group(page)).toHaveCount(0);
      await expect(page.getByText(/^\$\s0$/u)).toHaveCount(0);
      fail = false;
      await page.getByRole('button', { name: 'Reintentar' }).click();
      await expect(group(page).locator('article').first()).toBeVisible();
    });
  }

  test('titular protegido: aviso y tarjetas', async ({ page }) => {
    await setup(page, { ...structuredClone(DEBTOR), buyerProtected: true });
    await page.goto(FICHA);
    await expect(page.getByText(/custodia restringida/u)).toBeVisible();
    await expect(overviewGroup(page).locator('article')).toHaveCount(2);
    await page.getByRole('tab', { name: 'Facturación' }).click();
    await expect(
      page.getByRole('tabpanel', { name: 'Facturación' }).getByText(/custodia restringida/u),
    ).toBeVisible();
    await expect(billingGroup(page).locator('article')).toHaveCount(4);
  });

  test('titular anonimizado: aviso, sin tarjetas y sin consultar el estado', async ({ page }) => {
    const calls = await setup(page, { ...structuredClone(DEBTOR), anonymized: true });
    await page.goto(FICHA);
    await expect(page.getByText('Titular anonimizado').first()).toBeVisible();
    await expect(overviewGroup(page)).toHaveCount(0);
    await page.getByRole('tab', { name: 'Facturación' }).click();
    await expect(
      page.getByRole('tabpanel', { name: 'Facturación' }).getByText('Titular anonimizado'),
    ).toBeVisible();
    await expect(billingGroup(page)).toHaveCount(0);
    expect(calls.statement).toBe(0);
  });

  test('retención por suplantación: aviso y tarjetas', async ({ page }) => {
    await setup(page, { ...structuredClone(DEBTOR), impersonationHold: true });
    await page.goto(FICHA);
    await expect(page.getByText(/Cobro suspendido preventivamente/u)).toBeVisible();
    await expect(overviewGroup(page).locator('article')).toHaveCount(2);
    await page.getByRole('tab', { name: 'Facturación' }).click();
    await expect(
      page
        .getByRole('tabpanel', { name: 'Facturación' })
        .getByText(/Cobro suspendido preventivamente/u),
    ).toBeVisible();
    await expect(billingGroup(page).locator('article')).toHaveCount(4);
  });

  test('sin permiso de registrar pagos: tarjetas sin acciones de pago', async ({ page }) => {
    await setup(page, structuredClone(DEBTOR), {
      permissions: [...CRM_SUBSCRIBER_KEYS.ADMIN, 'billing.invoices.read', 'billing.payments.read'],
    });
    await page.goto(`${FICHA}?tab=facturacion`);
    await expect(billingGroup(page).locator('article')).toHaveCount(4);
    await expect(page.getByRole('button', { name: 'Registrar pago' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Aplicar saldo a favor' })).toHaveCount(0);
  });

  test('política en solo lectura: el panel se desplaza con teclado a 375 px', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await setup(page, structuredClone(DEBTOR));
    // Rutas posteriores a `setup`: ganan sobre las genéricas.
    await page.route(`**/api/v1/crm/subscribers/${SUBSCRIBER_ID}/360`, (route) =>
      route.fulfill({
        json: {
          data: {
            subscriber: subscriber(false),
            contacts: [],
            contracts: [{ id: CONTRACT_ID, alias: 'Servicio principal', billingCycleDay: 15 }],
            quotes: [],
            habeasData: [],
            arcoRequests: [],
            privacyMarks: [],
            expedienteSummary: null,
            timelineSeed: [],
          },
        },
      }),
    );
    await page.route(`**/api/v1/billing/contracts/${CONTRACT_ID}/policy`, (route) =>
      route.fulfill({
        json: {
          data: {
            contractId: CONTRACT_ID,
            periodTiming: null,
            generationLeadDays: null,
            paymentTermDays: null,
            graceDays: null,
            cutoffEnabled: null,
            firstPeriodMode: null,
            billingStartDate: null,
            updatedBy: null,
            updatedAt: null,
          },
        },
      }),
    );
    // Sin los valores de la empresa la pantalla solo avisa; no hacen falta para este caso.
    await page.route('**/api/v1/billing/policy', (route) =>
      route.fulfill({ status: 500, json: { message: 'Fallo sintético' } }),
    );
    await page.goto(`${FICHA}?tab=facturacion`);
    await page.getByRole('button', { name: 'Ver política' }).click();

    const dialog = page.getByRole('dialog');
    await expect(dialog.getByLabel('Plazo para pagar (días)')).toBeDisabled();
    const axe = await new AxeBuilder({ page }).include('[role="dialog"]').analyze();
    expect(axe.violations.map((violation) => violation.id)).not.toContain(
      'scrollable-region-focusable',
    );
    const body = dialog.getByRole('region', { name: 'Política de facturación' });
    await expect(dialog.getByRole('button', { name: /^Cerrar/ })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(body).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect.poll(() => body.evaluate((node) => node.scrollTop)).toBeGreaterThan(0);
  });
});

// --- 4. Medidas -----------------------------------------------------------------------------

const WIDTHS = [320, 360, 375, 768, 1024, 1090, 1280, 1440] as const;

/** Las cuatro cifras con `digits` enteros; `withCents` les pone centavos a las cuatro. */
function uniform(digits: number, withCents: boolean): World {
  const base = 10 ** (digits - 1);
  const extra = withCents ? 0.25 : 0;
  return {
    invoices: [
      { total: 5 * base + extra, paid: 5 * base + extra, withheld: base },
      { total: 2 * base + extra, state: 'VENCIDO' },
      { total: base + extra, state: 'PENDIENTE' },
    ],
    payments: [{ amount: 8 * base + extra, free: 8 * base + extra }],
  };
}

/** Límite aceptado (v2.64): nueve cifras con centavos en «Estado de cuenta». Diez no se miden. */
const NINE_WITH_CENTS = 'nueve cifras con centavos';

const MEASURED: [string, World][] = [
  ['seis cifras', uniform(6, false)],
  ['seis cifras con centavos', uniform(6, true)],
  ['siete cifras', uniform(7, false)],
  ['siete cifras con centavos', uniform(7, true)],
  ['ocho cifras', uniform(8, false)],
  ['ocho cifras con centavos', uniform(8, true)],
  ['nueve cifras', uniform(9, false)],
  [NINE_WITH_CENTS, uniform(9, true)],
  // Cifras de largos distintos en la misma rejilla: «$ 0» junto a ocho cifras con centavos.
  ['mezcla', { invoices: [{ total: 88_888_888.6, paid: 88_888_888.6 }], payments: [] }],
  ['mockup grande', CASES.find((item) => item.name === 'importes grandes')!.world],
];

function measure(group: Locator) {
  return group.evaluate((element) => {
    const cards = Array.from(element.querySelectorAll('article'));
    const top = cards[0]!.getBoundingClientRect().top;
    // El segundo hijo es el contenedor de la cifra; dentro va el texto con su talla.
    const figures = cards.map((item) => item.children[1] as HTMLElement);
    const texts = figures.map((figure) => figure.firstElementChild as HTMLElement);
    return {
      container: Math.round(element.getBoundingClientRect().width),
      columns: cards.filter((item) => Math.abs(item.getBoundingClientRect().top - top) < 1).length,
      heights: cards.map((item) => item.getBoundingClientRect().height),
      content: figures.map((figure) => figure.getBoundingClientRect().width),
      fonts: texts.map((text) => parseFloat(getComputedStyle(text).fontSize)),
      longest: Math.max(...texts.map((text) => (text.textContent ?? '').length)),
      // Aire entre el final del importe y el borde exterior de la tarjeta.
      slack: cards.map((item, index) => {
        const range = document.createRange();
        range.selectNodeContents(figures[index]!);
        const rects = Array.from(range.getClientRects());
        const right = Math.max(...rects.map((rect) => rect.right));
        return Math.round((item.getBoundingClientRect().right - right) * 10) / 10;
      }),
      pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    };
  });
}

type Measure = Awaited<ReturnType<typeof measure>> & {
  theme: string;
  data: string;
  screen: string;
  width: number;
};

async function applyTheme(page: Page, theme: 'light' | 'dark') {
  await page.addInitScript((value) => window.localStorage.setItem('iwana-theme', value), theme);
}

async function sweep(page: Page, theme: 'light' | 'dark') {
  const rows: Measure[] = [];
  await applyTheme(page, theme);
  for (const [data, world] of MEASURED) {
    await page.unrouteAll();
    await setup(page, structuredClone(world));
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      for (const screen of ['Facturación', 'Vista general'] as const) {
        const billing = screen === 'Facturación';
        await page.goto(billing ? `${FICHA}?tab=facturacion` : FICHA);
        const group = billing ? billingGroup(page) : overviewGroup(page);
        await expect(group.locator('article').first()).toBeVisible();
        await page.evaluate(() => document.fonts.ready);
        expect(await page.evaluate(() => document.documentElement.classList.contains('dark'))).toBe(
          theme === 'dark',
        );
        rows.push({ theme, data, screen, width, ...(await measure(group)) });
      }
    }
  }
  return rows;
}

const at = (row: Measure) => `${row.theme} ${row.data} ${row.screen} ${row.width}`;

/** Talla de §3.33 según el ancho del contenido y el largo del importe más largo de la rejilla. */
const expectedFont = (content: number, longest: number) => {
  if (longest >= 12 && content < 150) return 16;
  return content < 180 || (longest >= 15 && content < 230) ? 20 : 28;
};

/** Una por fila bajo 18.25rem (solo a 320 px); dos, y cuatro en la pestaña desde 44rem. */
const expectedColumns = (row: Measure) => {
  if (row.width === 320) return 1;
  return row.screen === 'Facturación' && row.container >= 704 ? 4 : 2;
};

test.describe('tarjetas de facturación: medidas', () => {
  for (const theme of ['light', 'dark'] as const) {
    test(`alto, columnas, talla única e importes dentro de la tarjeta (${theme})`, async ({
      page,
    }) => {
      test.setTimeout(420_000);
      const geometry: string[] = [];
      const sizes: string[] = [];
      const overflow: string[] = [];
      for (const row of await sweep(page, theme)) {
        if (row.heights.some((height) => height !== 122)) {
          geometry.push(`${at(row)}: altos ${row.heights.join('/')}`);
        }
        if (row.columns !== expectedColumns(row)) {
          geometry.push(`${at(row)}: ${row.columns} columnas`);
        }
        if (row.pageOverflow > 0) {
          geometry.push(`${at(row)}: desborde de página ${row.pageOverflow} px`);
        }
        const size = expectedFont(Math.min(...row.content), row.longest);
        if (row.fonts.some((font) => font !== size)) {
          sizes.push(`${at(row)}: tallas ${row.fonts.join('/')}, esperada ${size}`);
        }
        const accepted = row.data === NINE_WITH_CENTS && row.screen === 'Vista general';
        if (!accepted && Math.min(...row.slack) < 1) {
          overflow.push(`${at(row)}: aire ${row.slack.join('/')}`);
        }
      }
      expect.soft(geometry).toEqual([]);
      expect.soft(sizes).toEqual([]);
      expect.soft(overflow).toEqual([]);
    });
  }
});

// --- 5. Accesibilidad -----------------------------------------------------------------------

const RICH = CASES.find((item) => item.name === 'con retenciones y cortesías')!.world;
const LATE = CASES.find((item) => item.name === 'con mora')!.world;

test.describe('tarjetas de facturación: accesibilidad', () => {
  for (const theme of ['light', 'dark'] as const) {
    test(`axe WCAG 2.2 AA en las dos pantallas (${theme})`, async ({ page }) => {
      await applyTheme(page, theme);
      await setup(page, structuredClone(LATE));
      const scan = () =>
        new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
          .analyze();
      await page.goto(FICHA);
      await expect(overviewGroup(page).locator('article').first()).toBeVisible();
      expect((await scan()).violations).toEqual([]);
      await page.goto(`${FICHA}?tab=facturacion`);
      await expect(billingGroup(page).locator('article').first()).toBeVisible();
      await expect(page.getByRole('button', { name: /^Otorgar cortesía/u }).first()).toBeVisible();
      expect((await scan()).violations).toEqual([]);
    });
  }

  test('las tarjetas no son botones ni entran en la tabulación', async ({ page }) => {
    await setup(page, structuredClone(RICH));
    await page.goto(`${FICHA}?tab=facturacion`);
    const group = billingGroup(page);
    await expect(group.locator('article')).toHaveCount(4);
    await expect(group.getByRole('button')).toHaveCount(0);
    await expect(group.getByRole('link')).toHaveCount(0);
    await expect(group.locator('[tabindex], article[tabindex]')).toHaveCount(0);

    // Desde la pestaña de la ficha, el siguiente foco salta las tarjetas.
    await page.getByRole('tab', { name: 'Facturación' }).focus();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    const stops: string[] = [];
    for (let index = 0; index < 4; index += 1) {
      stops.push(
        await page.evaluate(() => {
          const active = document.activeElement as HTMLElement | null;
          return active?.closest('[role="group"][aria-label^="Indicadores"]')
            ? 'tarjeta'
            : (active?.textContent ?? '').trim();
        }),
      );
      await page.keyboard.press('Tab');
    }
    expect(stops).not.toContain('tarjeta');
  });
});
