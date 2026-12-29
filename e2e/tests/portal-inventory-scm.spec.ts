/**
 * E2E — Inventario / SCM en el portal empresarial (MOD12 Fase 01 + Compras Fase 02 + Catálogo Fase 02).
 *
 * Cubre el ciclo focalizado con mocks HTTP alineados al contrato real de la API:
 * - Workspace de compras con KPIs, filtros y compositor con líneas
 * - Detalle de solicitud, aprobación, OC, consulta de líneas y recepción precargada
 * - Transferencia de stock y retorno operativo
 */

import { expect, test } from '@playwright/test';
import { mockCompanyZone } from './helpers/company-time';
import { measureContrast } from './helpers/contrast';
import {
  HELD_ASSET_STATUSES,
  stockIndicators,
  stockReadResponse,
} from './helpers/inventory-stock-mock';
import {
  expectControlHeights,
  expectDataListSingleCopy,
  expectTouchTargets,
  type DataListR3Target,
} from './helpers/datalist-r3';
import {
  PORTAL_ACCESS_TOKEN_COOKIE,
  seedPortalSession as seedPortalSessionByCookie,
} from './helpers/portal-session';
import { initialPurchaseOrderStatus } from './helpers/purchase-order-status';
import { expectShellLayerCycle } from './helpers/shell-inert';

const LOCATION_TYPE_PREFIXES: Record<string, string> = {
  MAIN_WAREHOUSE: 'BOD',
  MOBILE_TECHNICIAN: 'MOV',
  MOBILE_CREW: 'CRW',
  CUSTOMER_SITE: 'CLI',
  OFFICE_STOCK: 'OFI',
  NODE_STOCK: 'NOD',
  QUARANTINE: 'CUA',
  REPAIR: 'REP',
  SCRAP: 'SCR',
  INTERNAL_CONSUMPTION: 'INT',
};

function resolveNextLocationCodeInMock(existingCodes: string[], type: string): string {
  const prefix = LOCATION_TYPE_PREFIXES[type] ?? 'BOD';
  const pattern = new RegExp(`^${prefix}-(\\d{3})$`);
  let maxSequence = 0;

  for (const code of existingCodes) {
    const match = code.match(pattern);
    if (match) {
      maxSequence = Math.max(maxSequence, Number.parseInt(match[1] ?? '0', 10));
    }
  }

  return `${prefix}-${String(maxSequence + 1).padStart(3, '0')}`;
}

const MOCK_TENANT_SLUG = 'tenant-inventory-demo';
const NOC_USER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ADMIN_USER_ID = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
const ITEM_ID = 'item-001';
const ITEM_CONSUMABLE_ID = 'item-002';
const CAT_CPE_ID = 'cat-cpe-001';
const LOC_MAIN = '10000000-0000-4000-8000-000000000001';
const LOC_TECH = '10000000-0000-4000-8000-000000000002';
const LOC_MOBILE_CAPPED = '10000000-0000-4000-8000-000000000003';
const MOBILE_RESPONSIBLE_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const MOBILE_RESPONSIBLE_NAME = 'Carlos Garzón';
const PR_SEED_ID = 'pr-seed-001';
const PARTY_REUSE_ID = 'party-reuse-001';
const REUSE_DOCUMENT_NUMBER = '900123456';
const ASSET_ID = 'asset-001';
const SUBSCRIBER_REF_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const CONTRACT_REF_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const EXECUTION_ORDER_REF_ID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const LOC_CUSTOMER = 'loc-customer-001';

function buildToken(role: 'NOC' | 'ADMIN' = 'NOC'): string {
  const sub = role === 'ADMIN' ? ADMIN_USER_ID : NOC_USER_ID;
  return (
    'eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.' +
    btoa(
      JSON.stringify({
        sub,
        email: role === 'ADMIN' ? 'hash-admin' : 'hash-noc',
        role,
        tenantId: 'tenant-inventory-001',
        schemaName: 'tenant_inventory_001',
        jti: role === 'ADMIN' ? 'jti-admin-inventory' : 'jti-noc-inventory',
        type: 'tenant',
        exp: Math.floor(Date.now() / 1000) + 900,
      }),
    ) +
    '.fakesig'
  );
}

function nowIso(offsetMinutes = 0): string {
  return new Date(Date.now() + offsetMinutes * 60_000).toISOString();
}

async function seedPortalSession(
  page: import('@playwright/test').Page,
  options: { role?: 'NOC' | 'ADMIN' } = {},
) {
  const role = options.role ?? 'NOC';
  await seedPortalSessionByCookie(page, {
    token: buildToken(role),
    tenantSlug: MOCK_TENANT_SLUG,
  });
}

async function openPurchaseComposer(main: import('@playwright/test').Locator) {
  await main.getByRole('button', { name: 'Compras' }).click();
  await main.getByRole('button', { name: 'Nueva solicitud' }).click();
  await expect(main.getByText('Nueva solicitud de compra')).toBeVisible();
}

/** Agrega un producto al borrador del composer de compras (búsqueda tipada, no tabs Catálogo). */
async function addCatalogProductToDraft(
  page: import('@playwright/test').Page,
  main: import('@playwright/test').Locator,
  searchText: string,
  optionPattern: RegExp,
) {
  const search = main.getByRole('combobox', { name: /Buscar producto/i });
  await search.fill(searchText);
  await page.getByRole('option', { name: optionPattern }).click();
}

/** Expande el disclosure «Ronda de cotización» cuando no es la sección primaria. */
async function openRfqRoundSection(workbench: import('@playwright/test').Locator) {
  const createButton = workbench.getByRole('button', { name: 'Crear e invitar' });
  if (await createButton.isVisible().catch(() => false)) {
    return;
  }
  await workbench.getByText('Ronda de cotización', { exact: true }).click();
  await expect(createButton).toBeVisible();
}

async function openStockIssueComposer(main: import('@playwright/test').Locator) {
  await main
    .getByRole('navigation', { name: 'Secciones de inventario' })
    .getByRole('button', { name: 'Salidas', exact: true })
    .click();
  await expect(main.getByRole('heading', { name: 'Salidas', exact: true })).toBeVisible();
  await main.getByRole('button', { name: 'Crear salida' }).first().click();
  await expect(main.getByRole('heading', { name: 'Nueva salida' })).toBeVisible();
}

async function revealOptionalJustification(main: import('@playwright/test').Locator) {
  const justification = main.getByLabel('Justificación');
  if (!(await justification.isVisible().catch(() => false))) {
    await main.getByRole('button', { name: 'Agregar justificación (opcional)' }).click();
  }
  await expect(justification).toBeVisible();
}

function extractSkuTokenFromPattern(pattern: RegExp): string {
  const tokens = pattern.source.match(/[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)*/g) ?? [];
  return tokens.at(-1) ?? 'CA';
}

async function waitForIssueSourceMaterial(main: import('@playwright/test').Locator) {
  const composer = main.getByRole('tabpanel', { name: 'Salidas' });
  await composer.getByLabel('Buscar producto').fill('ONT');
  await expect(
    composer
      .getByRole('button')
      .filter({ hasText: /ONT-HG8245/i })
      .first(),
  ).toBeVisible({ timeout: 15_000 });
}

async function addIssueCatalogItemsToDraft(
  page: import('@playwright/test').Page,
  main: import('@playwright/test').Locator,
  productPatterns: RegExp[],
) {
  const composer = main.getByRole('tabpanel', { name: 'Salidas' });
  for (const pattern of productPatterns) {
    const skuToken = extractSkuTokenFromPattern(pattern);
    await composer.getByLabel('Buscar producto').fill(skuToken.slice(0, 6));
    const resultButton = composer
      .getByRole('button')
      .filter({ hasText: new RegExp(skuToken, 'i') })
      .first();
    await expect(resultButton).toBeVisible({ timeout: 10_000 });
    await resultButton.click();

    // El alta abre el panel de captura: con serial exigido, elige el primero.
    const dialog = page.getByRole('dialog').filter({ hasText: new RegExp(skuToken, 'i') });
    await expect(dialog).toBeVisible({ timeout: 10_000 });
    const serialInput = dialog.getByPlaceholder('Buscar serial disponible');
    if (await serialInput.isVisible().catch(() => false)) {
      await serialInput.click();
      await dialog.getByRole('option').first().click();
    }
    await dialog.getByRole('button', { name: 'Agregar al borrador' }).click();
    await expect(dialog).toHaveCount(0);
  }
}

async function dismissOpenListbox(page: import('@playwright/test').Page) {
  const listbox = page.getByRole('listbox');
  if (await listbox.isVisible({ timeout: 300 }).catch(() => false)) {
    await page.keyboard.press('Tab');
    await expect(listbox).toBeHidden({ timeout: 3_000 });
  }
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildPickerSearchQuery(optionLabel: string): string {
  const withoutParens = optionLabel.replace(/\s*\([^)]*\)\s*/g, ' ').trim();
  const tokens = withoutParens
    .split(/\s*[·—]\s*/)
    .map((token) => token.trim())
    .filter((token) => token.length >= 2);
  const preferred =
    tokens.find((token) => /[A-Za-zÁÉÍÓÚáéíóúÑñ]/.test(token)) ?? tokens[0] ?? withoutParens;
  if (preferred.length >= 2) {
    return preferred.slice(0, Math.min(preferred.length, 8));
  }
  return withoutParens.slice(0, 2);
}

function buildPickerOptionMatcher(optionLabel: string): RegExp | string {
  if (!optionLabel.includes('·') && !optionLabel.includes('—') && !optionLabel.includes('(')) {
    return optionLabel;
  }

  const withoutParens = optionLabel.replace(/\s*\([^)]*\)\s*/g, ' ').trim();
  const tokens = withoutParens
    .split(/\s*[·—]\s*/)
    .map((token) => token.trim())
    .filter((token) => token.length > 0);
  if (tokens.length >= 2) {
    const [first, second] = tokens;
    return new RegExp(
      `${escapeRegExp(first)}.*${escapeRegExp(second)}|${escapeRegExp(second)}.*${escapeRegExp(first)}`,
      'i',
    );
  }

  return new RegExp(escapeRegExp(withoutParens), 'i');
}

async function selectComboboxOption(
  page: import('@playwright/test').Page,
  combobox: import('@playwright/test').Locator,
  optionLabel: string,
) {
  const optionMatcher = buildPickerOptionMatcher(optionLabel);
  await combobox.click();

  const optionLocator =
    typeof optionMatcher === 'string'
      ? page.getByRole('option', { name: optionMatcher, exact: true })
      : page.getByRole('option', { name: optionMatcher });

  if (
    await optionLocator
      .first()
      .isVisible({ timeout: 800 })
      .catch(() => false)
  ) {
    await optionLocator.first().click();
  } else {
    await combobox.fill(buildPickerSearchQuery(optionLabel));
    await expect(optionLocator.first()).toBeVisible({ timeout: 10_000 });
    await optionLocator.first().click();
  }
}

async function confirmIssueDispatch(
  page: import('@playwright/test').Page,
  detail: import('@playwright/test').Locator,
  handoffLabel = 'Acta de entrega',
) {
  await selectComboboxOption(
    page,
    detail.getByRole('combobox', { name: 'Método de entrega' }),
    handoffLabel,
  );
  await detail.getByRole('button', { name: 'Confirmar despacho' }).click();
}

type InventoryMockState = {
  purchaseRequests: Array<Record<string, unknown>>;
  purchaseRequestLines: Array<Record<string, unknown>>;
  supplierQuotes: Array<Record<string, unknown>>;
  purchaseAwards: Array<Record<string, unknown>>;
  purchaseOrders: Array<Record<string, unknown>>;
  purchaseOrderLines: Array<Record<string, unknown>>;
  purchaseRfqs: Array<Record<string, unknown>>;
  purchaseRfqInvitations: Array<Record<string, unknown>>;
  catalogItems: Array<Record<string, unknown>>;
  categories: Array<Record<string, unknown>>;
  locations: Array<Record<string, unknown>>;
  balances: Array<Record<string, unknown>>;
  stockIssues: Array<Record<string, unknown>>;
  stockIssueLines: Array<Record<string, unknown>>;
  stockCounts: Array<Record<string, unknown>>;
  stockCountLines: Array<Record<string, unknown>>;
  stockIssueDispatchCount: number;
  transferCount: number;
  /** Claves ya registradas, como la API: huella de lo pedido y respuesta que se repite. */
  idempotency: Map<string, { request: string; response: string; ignored: string[] }>;
  /** La próxima alta queda registrada en el mock y su respuesta no llega. */
  dropNextResponse: 'issue' | 'transfer' | 'return' | 'sale' | 'writeOff' | 'refurbish' | null;
  returnCount: number;
  saleCount: number;
  adjustmentCount: number;
  movements: Array<Record<string, unknown>>;
  supplierProfiles: Array<Record<string, unknown>>;
  supplierCreateCount: number;
  serializedAssets: Array<Record<string, unknown>>;
  /** Eventos que añaden las revisiones, del más antiguo al más reciente. */
  assetEvents: Array<Record<string, unknown>>;
  loans: Array<Record<string, unknown>>;
  writeOffs: Array<Record<string, unknown>>;
};

/** `ignored`: datos que la API no guarda y por eso no compara al repetir una petición. */
function requestFingerprint(
  { idempotencyKey: _key, ...body }: Record<string, unknown>,
  ignored: string[],
) {
  for (const field of ignored) delete body[field];
  return JSON.stringify(body, (_name, value: unknown) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(
          Object.entries(value)
            .filter(([, entry]) => entry !== null)
            .sort(([a], [b]) => a.localeCompare(b)),
        )
      : value,
  );
}

/** Misma clave y mismos datos devuelven lo registrado; con otros datos, 409. */
async function answerRegistered(
  route: import('@playwright/test').Route,
  state: InventoryMockState,
  body: Record<string, unknown>,
  conflictMessage: string,
): Promise<boolean> {
  const record = state.idempotency.get(String(body.idempotencyKey));
  if (!record) return false;
  const same = record.request === requestFingerprint(body, record.ignored);
  await route.fulfill({
    status: same ? 201 : 409,
    contentType: 'application/json',
    body: same ? record.response : JSON.stringify({ message: conflictMessage }),
  });
  return true;
}

async function registerAndAnswer(
  route: import('@playwright/test').Route,
  state: InventoryMockState,
  body: Record<string, unknown>,
  kind: 'issue' | 'transfer' | 'return' | 'sale' | 'refurbish',
  payload: unknown,
  replay: unknown = payload,
  ignored: string[] = [],
) {
  const response = JSON.stringify(payload);
  if (body.idempotencyKey) {
    state.idempotency.set(String(body.idempotencyKey), {
      request: requestFingerprint(body, ignored),
      response: JSON.stringify(replay),
      ignored,
    });
  }
  if (state.dropNextResponse === kind) {
    state.dropNextResponse = null;
    await route.abort('connectionreset');
    return;
  }
  await route.fulfill({ status: 201, contentType: 'application/json', body: response });
}

function buildCategory(overrides: Record<string, unknown> = {}) {
  return {
    id: CAT_CPE_ID,
    tenantId: 'tenant-inventory-001',
    code: 'CPE',
    codePrefix: 'CPE',
    name: 'CPE',
    description: 'Equipos en premisa del cliente',
    status: 'ACTIVE',
    sortOrder: 0,
    productCount: 1,
    createdAt: nowIso(-3000),
    updatedAt: nowIso(-3000),
    ...overrides,
  };
}

function buildCatalogItem(overrides: Record<string, unknown> = {}) {
  return {
    id: ITEM_ID,
    tenantId: 'tenant-inventory-001',
    sku: 'ONT-HG8245',
    name: 'ONT Huawei HG8245',
    description: 'ONT GPON para despliegue residencial',
    brand: 'Huawei',
    model: 'HG8245',
    itemKind: 'SERIALIZED',
    category: 'CPE',
    categoryId: CAT_CPE_ID,
    categoryName: 'CPE',
    categoryCode: 'CPE',
    trackingMode: 'SERIALIZED',
    unitOfMeasure: 'UNIT',
    baseCost: '185000',
    minimumStock: '5',
    purchasable: true,
    inventoryControlled: true,
    assetControlled: true,
    preferredSupplierRefId: 'party-001',
    supplierSku: 'SUP-ONT-HG',
    purchaseUnitOfMeasure: 'BOX',
    purchaseToBaseUomFactor: '10',
    standardCost: '185000',
    lastPurchaseCost: null,
    reorderPoint: '5',
    targetStock: '12',
    minimumOrderQty: null,
    orderMultiple: null,
    leadTimeDays: 7,
    usefulLifeMonths: 36,
    commercialReferenceId: null,
    status: 'ACTIVE',
    createdAt: nowIso(-2000),
    updatedAt: nowIso(-2000),
    ...overrides,
  };
}

function buildPurchaseRequest(overrides: Record<string, unknown> = {}) {
  return {
    id: PR_SEED_ID,
    tenantId: 'tenant-inventory-001',
    requestNumber: 'PR-000099',
    title: 'Reposición ONT aprobada',
    status: 'APPROVED',
    requestType: 'REPLENISHMENT',
    priority: 'NORMAL',
    requestedByUserId: NOC_USER_ID,
    requestingArea: 'Operaciones',
    justification: 'Reposición programada por consumo de campo',
    operationalRefType: null,
    operationalRefId: null,
    exceptionReason: null,
    approvedByUserId: NOC_USER_ID,
    neededByDate: '2026-07-01',
    notes: null,
    // Eje de abastecimiento derivado que emite el API junto a `status`:
    // `status` se detiene en CONVERTED_TO_PO y no distingue mercancía en
    // tránsito de mercancía ya recibida; este campo sí.
    fulfillmentStatus: 'NOT_ORDERED',
    createdAt: nowIso(-5000),
    updatedAt: nowIso(-1000),
    ...overrides,
  };
}

/** Mismas reglas por indicador que `GET /purchasing/requests/summary`. */
function buildPurchaseRequestSummary(requests: Array<Record<string, unknown>>) {
  const count = (matches: (request: Record<string, unknown>) => boolean) =>
    requests.filter(matches).length;
  return {
    pendingQuotes: count((r) => ['DRAFT', 'PENDING_QUOTES'].includes(String(r.status))),
    pendingApproval: count((r) => r.status === 'PENDING_APPROVAL'),
    readyForPo: count((r) => r.status === 'APPROVED'),
    pendingReceipt: count((r) =>
      ['PENDING_RECEIPT', 'PARTIALLY_RECEIVED'].includes(String(r.fulfillmentStatus)),
    ),
    // Solo las que siguen en trámite, como el servidor.
    urgent: count(
      (r) =>
        r.priority === 'URGENT' &&
        !['CANCELLED', 'REJECTED'].includes(String(r.status)) &&
        !(r.status === 'CONVERTED_TO_PO' && r.fulfillmentStatus === 'RECEIVED'),
    ),
    overdue: count(
      (r) =>
        Boolean(r.neededByDate) &&
        new Date(String(r.neededByDate)) < new Date() &&
        !['CONVERTED_TO_PO', 'CANCELLED', 'REJECTED'].includes(String(r.status)),
    ),
  };
}

function getActiveRfqForRequest(state: InventoryMockState, purchaseRequestId: string) {
  return state.purchaseRfqs.find(
    (rfq) =>
      rfq.purchaseRequestId === purchaseRequestId &&
      ['DRAFT', 'SENT', 'RECEIVING'].includes(String(rfq.status)),
  );
}

function resolveSupplierDisplayName(state: InventoryMockState, partyRefId: string): string {
  const profile = state.supplierProfiles.find((entry) => entry.partyRefId === partyRefId);
  const party = profile?.party as { displayName?: string } | undefined;
  return party?.displayName ?? 'Proveedor invitado';
}

function buildRfqDetail(state: InventoryMockState, purchaseRequestId: string) {
  const rfq = getActiveRfqForRequest(state, purchaseRequestId);
  if (!rfq) {
    return null;
  }

  return {
    rfq,
    invitations: state.purchaseRfqInvitations
      .filter((invitation) => invitation.rfqId === rfq.id)
      .map((invitation) => ({
        ...invitation,
        displayName: resolveSupplierDisplayName(state, String(invitation.partyRefId)),
      })),
  };
}

function buildSerializedAsset(overrides: Record<string, unknown> = {}) {
  return {
    id: ASSET_ID,
    tenantId: 'tenant-inventory-001',
    inventoryItemId: ITEM_ID,
    serialNumber: 'SN-001',
    normalizedSerialNumber: 'SN-001',
    macAddress: 'AA:BB:CC:DD:EE:01',
    normalizedMacAddress: 'AA:BB:CC:DD:EE:01',
    assetTag: null,
    currentStatus: 'AVAILABLE',
    condition: 'NEW',
    currentLocationId: LOC_MAIN,
    currentResponsibleType: 'WAREHOUSE',
    currentResponsibleRefId: LOC_MAIN,
    subscriberRefId: null,
    contractRefId: null,
    purchaseOrderRef: null,
    purchaseDate: null,
    usefulLifeMonths: 36,
    warrantyUntil: null,
    createdAt: nowIso(-1000),
    updatedAt: nowIso(-1000),
    ...overrides,
  };
}

function listLoansForMockState(
  state: InventoryMockState,
  filters: {
    status?: string | null;
    subscriberRefId?: string | null;
    contractRefId?: string | null;
    serializedAssetId?: string | null;
    page?: number;
    limit?: number;
  },
) {
  let filtered = [...state.loans];
  if (filters.status) {
    filtered = filtered.filter((loan) => loan.status === filters.status);
  }
  if (filters.subscriberRefId) {
    filtered = filtered.filter((loan) => loan.subscriberRefId === filters.subscriberRefId);
  }
  if (filters.contractRefId) {
    filtered = filtered.filter((loan) => loan.contractRefId === filters.contractRefId);
  }
  if (filters.serializedAssetId) {
    filtered = filtered.filter((loan) => loan.serializedAssetId === filters.serializedAssetId);
  }

  const page = filters.page ?? 1;
  const limit = filters.limit ?? 20;
  const offset = (page - 1) * limit;

  return {
    data: filtered.slice(offset, offset + limit),
    total: filtered.length,
    page,
    limit,
  };
}

function openLoanFromExecutionOrderMock(
  state: InventoryMockState,
  input: {
    executionOrderId: string;
    itemId: string;
    serialNumber?: string | null;
    subscriberId?: string | null;
    contractRefId?: string | null;
  },
) {
  const asset = state.serializedAssets.find(
    (entry) =>
      entry.inventoryItemId === input.itemId &&
      (input.serialNumber ? entry.serialNumber === input.serialNumber : true),
  );
  if (!asset) {
    return null;
  }

  const movementId = `mov-eo-${String(state.loans.length + 1).padStart(3, '0')}`;
  const loanId = `loan-${String(state.loans.length + 1).padStart(3, '0')}`;
  const installedAt = nowIso();

  state.loans.push({
    id: loanId,
    serializedAssetId: String(asset.id),
    subscriberRefId: input.subscriberId ?? SUBSCRIBER_REF_ID,
    contractRefId: input.contractRefId ?? CONTRACT_REF_ID,
    installedAt,
    removedAt: null,
    executionOrderRefId: input.executionOrderId,
    stockMovementId: movementId,
    status: 'abierto',
  });

  moveOnHand(state, input.itemId, String(asset.currentLocationId), -1);
  moveOnHand(state, input.itemId, LOC_CUSTOMER, 1);
  asset.currentStatus = 'INSTALLED_COMODATO';
  asset.currentLocationId = LOC_CUSTOMER;
  asset.subscriberRefId = input.subscriberId ?? SUBSCRIBER_REF_ID;
  asset.contractRefId = input.contractRefId ?? CONTRACT_REF_ID;
  asset.updatedAt = installedAt;

  return { movementId, loanId };
}

function closeOpenLoanForAssetMock(state: InventoryMockState, serializedAssetId: string) {
  const openLoan = state.loans.find(
    (loan) => loan.serializedAssetId === serializedAssetId && loan.status === 'abierto',
  );
  if (!openLoan) {
    return;
  }

  openLoan.removedAt = nowIso();
  openLoan.status = 'cerrado';
}

function buildLocation(overrides: Record<string, unknown> = {}) {
  return {
    id: LOC_MAIN,
    tenantId: 'tenant-inventory-001',
    code: 'BOD-01',
    name: 'Bodega principal',
    type: 'MAIN_WAREHOUSE',
    status: 'ACTIVE',
    responsibleRefId: null,
    maxCapacity: null,
    createdAt: nowIso(-3000),
    updatedAt: nowIso(-3000),
    ...overrides,
  };
}

function searchLocationsForPickerMock(
  state: InventoryMockState,
  query: string,
  status?: string | null,
) {
  const q = query.trim().toLowerCase();
  let filtered = state.locations;
  if (status) {
    filtered = filtered.filter((location) => location.status === status);
  }
  if (q) {
    filtered = filtered.filter(
      (location) =>
        String(location.name).toLowerCase().includes(q) ||
        String(location.code).toLowerCase().includes(q),
    );
  }

  return {
    data: filtered.map((location) => ({
      id: location.id,
      label: location.name,
      sublabel: location.code,
    })),
    total: filtered.length,
  };
}

function searchItemsForPickerMock(
  state: InventoryMockState,
  query: string,
  status?: string | null,
) {
  const q = query.trim().toLowerCase();
  let filtered = state.catalogItems;
  if (status) {
    filtered = filtered.filter((item) => item.status === status);
  }
  if (q) {
    filtered = filtered.filter(
      (item) =>
        String(item.sku).toLowerCase().includes(q) || String(item.name).toLowerCase().includes(q),
    );
  }

  return {
    data: filtered.map((item) => ({
      id: item.id,
      label: item.name,
      sublabel: `SKU ${item.sku}`,
    })),
    total: filtered.length,
  };
}

/** Reglas de serial de la API: el producto controlado exige equipo y el equipo es suyo. */
function serialRejection(
  state: InventoryMockState,
  itemId: unknown,
  asset: { serial: unknown; record: Record<string, unknown> | undefined },
): string | null {
  if (asset.serial) {
    return asset.record && asset.record.inventoryItemId !== itemId
      ? 'El serial indicado no corresponde al ítem seleccionado.'
      : null;
  }
  const trackingMode = state.catalogItems.find((entry) => entry.id === itemId)?.trackingMode;
  return trackingMode === 'SERIALIZED' || trackingMode === 'FIXED_ASSET'
    ? 'Este producto se controla por serial. Indica el serial del equipo.'
    : null;
}

/** La API no mueve un equipo desde una ubicación en la que no figura. */
function locationRejection(
  asset: Record<string, unknown> | undefined,
  locationId: unknown,
): string | null {
  return asset && asset.currentLocationId !== locationId
    ? 'El equipo no figura en la ubicación indicada. Revisa dónde está en Activos.'
    : null;
}

const WRITE_OFF_STATUS_MESSAGE =
  'Este equipo no se puede dar de baja por este motivo en su estado actual. Registra primero su devolución o traslado a bodega.';

/**
 * La API solo admite la baja de un equipo disponible, en pruebas o en reparación. En pérdida y hurto
 * no lo comprueba al solicitar.
 */
function writeOffStatusRejection(
  asset: Record<string, unknown> | undefined,
  reason: unknown,
): string | null {
  if (!asset || reason === 'LOST' || reason === 'STOLEN') return null;
  const admitted = ['AVAILABLE', 'AVAILABLE_REFURBISHED', 'IN_TESTING', 'IN_REPAIR'];
  return admitted.includes(String(asset.currentStatus)) ? null : WRITE_OFF_STATUS_MESSAGE;
}

const SERIAL_NOT_FOUND_MESSAGE =
  'No encontramos un equipo con ese serial. Revisa cómo está escrito.';

/** El equipo de ese serial, comparado como lo normaliza la API. */
function findBySerial(state: InventoryMockState, serial: unknown) {
  const normalized = String(serial ?? '')
    .trim()
    .toUpperCase();
  return state.serializedAssets.find(
    (entry) => String(entry.serialNumber).toUpperCase() === normalized,
  );
}

/** La API no saca de una ubicación más de lo disponible allí, sumando todos los lotes. */
function stockRejection(
  state: InventoryMockState,
  itemId: string,
  locationId: string,
  quantity: number,
  condition = 'NEW',
): string | null {
  const rows = state.balances.filter(
    (balance) =>
      balance.itemId === itemId &&
      balance.locationId === locationId &&
      String(balance.condition ?? 'NEW') === condition,
  );
  const onHand = rows.reduce((sum, row) => sum + parseInventoryQty(row.quantityOnHand), 0);
  const reserved = rows.reduce((sum, row) => sum + parseInventoryQty(row.quantityReserved), 0);
  return quantity > roundQty(onHand - reserved)
    ? formatInsufficientAvailableMessage(onHand, reserved)
    : null;
}

/** Un equipo en una salida abierta solo se mueve al despacharla. */
function reservedRejection(state: InventoryMockState, assetId: unknown): string | null {
  const closed = ['CANCELLED', 'DISPATCHED', 'RECEIVED'];
  const line = state.stockIssueLines.find(
    (entry) =>
      Boolean(assetId) &&
      entry.serializedAssetId === assetId &&
      !closed.includes(
        String(state.stockIssues.find((issue) => issue.id === entry.issueId)?.status),
      ),
  );
  return line
    ? `Este equipo está reservado en la salida ${String(line.issueId).slice(0, 8).toUpperCase()}. Despáchala o cancélala primero.`
    : null;
}

/** La solicitud que ya ocupa la clave; una rechazada la libera. */
function findWriteOffByKey(state: InventoryMockState, key: unknown) {
  return state.writeOffs.find(
    (entry) => Boolean(key) && entry.idempotencyKey === key && entry.status !== 'REJECTED',
  );
}

function isSameWriteOff(entry: Record<string, unknown>, body: Record<string, unknown>) {
  return (
    entry.locationId === body.locationId &&
    (entry.serializedAssetId ?? null) === (body.serializedAssetId ?? null) &&
    (!body.itemId || entry.itemId === body.itemId) &&
    parseInventoryQty(entry.quantity) === parseInventoryQty(body.quantity ?? 1) &&
    entry.reason === (body.reason ?? 'DAMAGED') &&
    (entry.notes ?? null) === (body.notes ?? null)
  );
}

/** Reglas de la baja: se comprueban al solicitarla y otra vez al aprobarla. */
function writeOffRejection(
  state: InventoryMockState,
  request: {
    itemId: unknown;
    serializedAssetId: unknown;
    locationId: unknown;
    quantity: number;
    reason: unknown;
  },
): string | null {
  const { itemId, serializedAssetId, locationId, quantity, reason } = request;
  const asset = state.serializedAssets.find((entry) => entry.id === serializedAssetId);
  // El estado se comprueba antes que la ubicación, como en la API.
  const misplaced =
    writeOffStatusRejection(asset, reason) ??
    reservedRejection(state, serializedAssetId) ??
    locationRejection(asset, locationId);
  if (misplaced) return misplaced;
  const rejection = serialRejection(state, itemId, { serial: serializedAssetId, record: asset });
  if (!rejection || serializedAssetId) return rejection;

  // Excepción de la baja: sin serial solo salen las unidades sin equipo registrado.
  const registered = state.serializedAssets.filter(
    (entry) => entry.inventoryItemId === itemId && entry.currentLocationId === locationId,
  ).length;
  const onHand = state.balances
    .filter((balance) => balance.itemId === itemId && balance.locationId === locationId)
    .reduce((sum, balance) => sum + parseInventoryQty(balance.quantityOnHand), 0);
  return quantity <= roundQty(onHand - registered)
    ? null
    : 'Este producto se controla por serial. Indica el serial del equipo que das de baja.';
}

async function rejectWith(route: import('@playwright/test').Route, message: string, status = 400) {
  await route.fulfill({
    status,
    contentType: 'application/json',
    body: JSON.stringify({ message }),
  });
}

const DAMAGED_MATERIAL_MESSAGE =
  'Este material está dañado: pásalo a reacondicionado o solicita su baja antes de entregarlo.';

/** Lo dañado no se entrega (ADR-055): primero se revisan los equipos y después el material. */
function damagedRejection(
  state: InventoryMockState,
  lines: Array<Record<string, unknown>>,
): string | null {
  for (const line of lines) {
    const ids = (line.serializedAssetIds as string[] | undefined) ?? [line.serializedAssetId];
    const asset = state.serializedAssets.find(
      (entry) => ids.includes(entry.id as string) && entry.condition === 'DAMAGED',
    );
    if (asset) {
      return `El activo ${String(asset.serialNumber)} está dañado: envíalo a reparación o solicita su baja.`;
    }
  }
  return lines.some((line) => line.condition === 'DAMAGED') ? DAMAGED_MATERIAL_MESSAGE : null;
}

function searchAssetsForPickerMock(state: InventoryMockState, query: string) {
  const q = query.trim().toLowerCase();
  let filtered = state.serializedAssets;
  if (q) {
    filtered = filtered.filter((asset) => {
      const item = state.catalogItems.find((entry) => entry.id === asset.inventoryItemId);
      const serial = String(asset.serialNumber ?? '').toLowerCase();
      const sku = String(item?.sku ?? '').toLowerCase();
      const name = String(item?.name ?? '').toLowerCase();
      return serial.includes(q) || sku.includes(q) || name.includes(q);
    });
  }

  return {
    data: filtered.map((asset) => {
      const item = state.catalogItems.find((entry) => entry.id === asset.inventoryItemId);
      return {
        id: asset.id,
        label: asset.serialNumber || asset.assetTag || `Activo ${String(asset.id).slice(0, 8)}`,
        sublabel: item?.sku ? `SKU ${item.sku}` : null,
      };
    }),
    total: filtered.length,
  };
}

function buildBalance(overrides: Record<string, unknown> = {}) {
  return {
    id: 'bal-001',
    tenantId: 'tenant-inventory-001',
    itemId: ITEM_ID,
    locationId: LOC_MAIN,
    lotId: null,
    condition: 'NEW',
    quantityOnHand: '8',
    quantityReserved: '0',
    createdAt: nowIso(-1000),
    updatedAt: nowIso(-1000),
    ...overrides,
  };
}

function parseInventoryQty(value: unknown): number {
  return Number.parseFloat(String(value ?? '0'));
}

function formatInventoryQty(value: number): string {
  return value.toFixed(2);
}

function formatInsufficientAvailableMessage(onHand: number, reserved: number): string {
  return `No hay disponible suficiente: ${formatInventoryQty(onHand)} en existencia, ${formatInventoryQty(reserved)} reservados.`;
}

function findMatchingBalances(
  state: InventoryMockState,
  itemId: string,
  locationId: string,
  lotId: unknown,
  condition = 'NEW',
) {
  return state.balances.filter(
    (balance) =>
      balance.itemId === itemId &&
      balance.locationId === locationId &&
      (balance.lotId ?? null) === (lotId ?? null) &&
      String(balance.condition ?? 'NEW') === condition,
  );
}

function getAggregateBalanceTotals(
  state: InventoryMockState,
  itemId: string,
  locationId: string,
  lotId: unknown,
  condition = 'NEW',
) {
  const matches = findMatchingBalances(state, itemId, locationId, lotId, condition);
  const onHand = matches.reduce(
    (total, balance) => total + parseInventoryQty(balance.quantityOnHand),
    0,
  );
  const reserved = matches.reduce(
    (total, balance) => total + parseInventoryQty(balance.quantityReserved),
    0,
  );

  return { onHand, reserved, available: onHand - reserved, matches };
}

function findPrimaryBalance(
  state: InventoryMockState,
  itemId: string,
  locationId: string,
  lotId: unknown,
  condition = 'NEW',
) {
  return findMatchingBalances(state, itemId, locationId, lotId, condition)[0];
}

function applyReservedDelta(
  state: InventoryMockState,
  itemId: string,
  locationId: string,
  lotId: unknown,
  condition: string,
  delta: number,
) {
  const balance = findPrimaryBalance(state, itemId, locationId, lotId, condition);
  if (!balance) {
    return false;
  }

  const nextReserved = parseInventoryQty(balance.quantityReserved) + delta;
  balance.quantityReserved = formatInventoryQty(nextReserved);
  balance.updatedAt = nowIso();
  return true;
}

function applyOnHandDelta(
  state: InventoryMockState,
  itemId: string,
  locationId: string,
  lotId: unknown,
  condition: string,
  delta: number,
) {
  const balance = findPrimaryBalance(state, itemId, locationId, lotId, condition);
  if (!balance) {
    return false;
  }

  const nextOnHand = parseInventoryQty(balance.quantityOnHand) + delta;
  balance.quantityOnHand = formatInventoryQty(nextOnHand);
  balance.updatedAt = nowIso();
  return true;
}

const roundQty = (value: number) => Math.round(value * 100) / 100;

/**
 * Sin `lotId`, la API elige el lote: el del equipo si hay serial, o un reparto por vencimiento.
 */
function allocateLots(
  state: InventoryMockState,
  itemId: string,
  locationId: string,
  condition: string,
  quantity: number,
  assetLotId?: unknown,
) {
  const candidates = state.balances
    .filter(
      (balance) =>
        balance.itemId === itemId &&
        balance.locationId === locationId &&
        String(balance.condition ?? 'NEW') === condition &&
        (assetLotId === undefined || (balance.lotId ?? null) === assetLotId),
    )
    .sort((a, b) =>
      String(a.lotExpiresAt ?? '9999').localeCompare(String(b.lotExpiresAt ?? '9999')),
    );
  const parts: Array<{ lotId: unknown; quantity: number }> = [];
  let pending = quantity;

  for (const balance of candidates) {
    const free =
      parseInventoryQty(balance.quantityOnHand) - parseInventoryQty(balance.quantityReserved);
    const taken = roundQty(Math.min(pending, free));
    if (taken <= 0) continue;
    parts.push({ lotId: balance.lotId ?? null, quantity: taken });
    pending = roundQty(pending - taken);
  }

  return parts;
}

/** Suma o crea el saldo del lote en una ubicación. */
function addOnHand(
  state: InventoryMockState,
  itemId: string,
  locationId: string,
  lotId: unknown,
  condition: string,
  delta: number,
) {
  if (!applyOnHandDelta(state, itemId, locationId, lotId, condition, delta) && delta > 0) {
    state.balances.push(
      buildBalance({
        id: `bal-${itemId}-${locationId}-${String(lotId)}`,
        itemId,
        locationId,
        lotId,
        condition,
        quantityOnHand: formatInventoryQty(delta),
      }),
    );
  }
}

/** Existencia de un movimiento de venta, devolución o baja; el destino sin saldo lo estrena. */
function moveOnHand(
  state: InventoryMockState,
  itemId: string,
  locationId: string,
  delta: number,
  assetLotId?: unknown,
) {
  if (delta > 0) {
    addOnHand(state, itemId, locationId, null, 'NEW', delta);
    return;
  }
  for (const part of allocateLots(state, itemId, locationId, 'NEW', -delta, assetLotId)) {
    addOnHand(state, itemId, locationId, part.lotId, 'NEW', -part.quantity);
  }
}

function seedReservationsMockState(state: InventoryMockState) {
  const cabBalance = state.balances.find((balance) => balance.id === 'bal-003');
  if (cabBalance) {
    cabBalance.quantityOnHand = '20.00';
    cabBalance.quantityReserved = '2.00';
  }
}

/** Fila del producto en la tabla de Existencias. */
function stockRow(main: import('@playwright/test').Locator, text: string) {
  return main
    .getByRole('table', { name: 'Existencias por producto' })
    .getByRole('row')
    .filter({ hasText: text });
}

async function openStockAction(
  page: import('@playwright/test').Page,
  main: import('@playwright/test').Locator,
  productName: string,
  action: string,
) {
  await main.getByRole('button', { name: `Más acciones de ${productName}` }).click();
  await page.getByRole('menuitem', { name: action }).click();
}

async function createConsumableSaleIssue(
  page: import('@playwright/test').Page,
  main: import('@playwright/test').Locator,
  quantity: string,
) {
  await openStockIssueComposer(main);
  await selectComboboxOption(
    page,
    main.getByRole('combobox', { name: 'Tipo' }),
    'Salida por venta',
  );
  await expect(main.getByLabel(/Referencia comercial/i)).toBeVisible();
  await selectComboboxOption(
    page,
    main.getByRole('combobox', { name: 'Origen' }),
    'BOD-01 · Bodega principal (Bodega principal)',
  );
  await addIssueCatalogItemsToDraft(page, main, [/Seleccionar .*CAB-DROP/i]);
  await main.getByLabel(/Cantidad Cable drop/i).fill(quantity);
  await main.getByLabel('Referencia comercial (opcional)').fill('REF-RESERVA-E2E');
  await main.getByRole('button', { name: 'Crear salida' }).click();
}

function buildTenantUser(overrides: Record<string, unknown> = {}) {
  return {
    id: MOBILE_RESPONSIBLE_ID,
    email: 'carlos.garzon@inventory.local',
    role: 'TECHNICIAN',
    status: 'ACTIVE',
    tenantId: 'tenant-inventory-001',
    mfaEnabled: false,
    mfaRequired: false,
    isOperationalResource: true,
    emailVerified: true,
    passwordResetRequired: false,
    lastLoginAt: null,
    createdAt: nowIso(-4000),
    updatedAt: nowIso(-4000),
    deletedAt: null,
    firstName: 'Carlos',
    lastName: 'Garzón',
    phone: null,
    jobTitle: 'Técnico de campo',
    documentType: null,
    documentNumber: null,
    avatarUrl: null,
    ...overrides,
  };
}

function buildTenantUsersList() {
  return [
    buildTenantUser(),
    buildTenantUser({
      id: ADMIN_USER_ID,
      firstName: 'Admin',
      lastName: 'Inventario',
      email: 'admin@inventory.local',
      role: 'ADMIN',
      isOperationalResource: false,
      jobTitle: 'Administrador',
    }),
    buildTenantUser({
      id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      firstName: 'Ana',
      lastName: 'Pérez',
      email: 'ana.perez@inventory.local',
    }),
  ];
}

/**
 * Resuelve el JWT de sesión desde el request, priorizando el header `Authorization`
 * y cayendo a la cookie httpOnly `portalAccessToken` (contrato OLA1-b C-5). El
 * cliente real ya no envía el header: la sesión viaja por cookie, así que el mock
 * debe decodificar el token de la cookie para resolver actor y rol reales.
 */
function resolveMockSessionPayload(request: {
  headers: () => Record<string, string>;
}): { sub?: string; role?: 'NOC' | 'ADMIN' } | null {
  const headers = request.headers();
  let token: string | undefined;

  const authHeader = headers['authorization'];
  if (authHeader?.startsWith('Bearer ')) {
    token = authHeader.slice(7);
  } else {
    const cookieHeader = headers['cookie'];
    const cookieMatch = cookieHeader?.match(
      new RegExp(`(?:^|;)\\s*${PORTAL_ACCESS_TOKEN_COOKIE}=([^;]+)`),
    );
    token = cookieMatch?.[1] ? decodeURIComponent(cookieMatch[1]) : undefined;
  }

  if (!token) {
    return null;
  }

  try {
    const payloadPart = token.split('.')[1];
    if (!payloadPart) {
      return null;
    }
    return JSON.parse(atob(payloadPart)) as { sub?: string; role?: 'NOC' | 'ADMIN' };
  } catch {
    return null;
  }
}

function resolveMockActorUserId(
  request: { headers: () => Record<string, string> },
  sessionRole: 'NOC' | 'ADMIN',
): string {
  const payload = resolveMockSessionPayload(request);
  if (payload?.sub) {
    return payload.sub;
  }

  return sessionRole === 'ADMIN' ? ADMIN_USER_ID : NOC_USER_ID;
}

/** Lo pedido de una línea de solicitud en órdenes no canceladas. */
function orderedForRequestLine(state: InventoryMockState, requestLineId: unknown): number {
  return state.purchaseOrderLines
    .filter(
      (line) =>
        line.purchaseRequestLineId === requestLineId &&
        state.purchaseOrders.find((order) => order.id === line.purchaseOrderId)?.status !==
          'CANCELLED',
    )
    .reduce((total, line) => total + parseInventoryQty(line.quantity), 0);
}

function mapWriteOffRecord(state: InventoryMockState, writeOff: Record<string, unknown>) {
  const location = state.locations.find((entry) => entry.id === writeOff.locationId);
  const item = writeOff.itemId
    ? state.catalogItems.find((entry) => entry.id === writeOff.itemId)
    : null;
  const asset = writeOff.serializedAssetId
    ? state.serializedAssets.find((entry) => entry.id === writeOff.serializedAssetId)
    : null;
  const movement = writeOff.stockMovementId
    ? state.movements.find((entry) => entry.id === writeOff.stockMovementId)
    : null;

  return {
    ...writeOff,
    // Otra baja pendiente del mismo material: producto, ubicación, cantidad y motivo iguales.
    possibleDuplicate:
      writeOff.status === 'PENDING_APPROVAL' &&
      !writeOff.serializedAssetId &&
      state.writeOffs.some(
        (other) =>
          other !== writeOff &&
          other.status === 'PENDING_APPROVAL' &&
          !other.serializedAssetId &&
          ['itemId', 'locationId', 'quantity', 'reason'].every(
            (key) => other[key] === writeOff[key],
          ),
      ),
    location: location ? { id: location.id, name: location.name, code: location.code } : null,
    item: item ? { id: item.id, sku: item.sku, name: item.name } : null,
    serializedAsset: asset
      ? {
          id: asset.id,
          serialNumber: asset.serialNumber,
          inventoryItemId: asset.inventoryItemId,
        }
      : null,
    movement: movement ? { id: movement.id, movementNumber: movement.movementNumber } : null,
  };
}

function buildSupplierProfile(overrides: Record<string, unknown> = {}) {
  const partyRefId = String(overrides.partyRefId ?? 'party-001');
  const displayName = String(overrides.displayName ?? 'Proveedor Demo');

  return {
    id: 'sp-001',
    supplierCode: 'PROV-001',
    partyRefId,
    status: 'ACTIVE',
    paymentTermsDays: 30,
    currency: 'COP',
    incoterm: null,
    defaultLeadTimeDays: 7,
    purchasingContactName: 'Compras Demo',
    purchasingContactEmail: 'compras@demo.test',
    purchasingContactPhone: '3001112233',
    notes: null,
    createdAt: nowIso(-2000),
    updatedAt: nowIso(-2000),
    party: {
      partyRefId,
      displayName,
      primaryContact: 'Contacto operativo',
      phone: '3001234567',
      email: 'proveedor@demo.test',
      city: 'Bogotá',
      status: 'ACTIVE',
    },
    ...overrides,
  };
}

function createInventoryMockState(): InventoryMockState {
  return {
    purchaseRequests: [buildPurchaseRequest()],
    purchaseRequestLines: [],
    supplierQuotes: [],
    purchaseAwards: [],
    purchaseOrders: [],
    purchaseOrderLines: [],
    purchaseRfqs: [],
    purchaseRfqInvitations: [],
    catalogItems: [
      buildCatalogItem(),
      buildCatalogItem({
        id: ITEM_CONSUMABLE_ID,
        sku: 'CAB-DROP',
        name: 'Cable drop',
        itemKind: 'CONSUMABLE',
        trackingMode: 'CONSUMABLE',
      }),
    ],
    categories: [buildCategory()],
    locations: [
      buildLocation(),
      buildLocation({
        id: LOC_TECH,
        code: 'TEC-01',
        name: 'Custodia técnico',
        type: 'MOBILE_TECHNICIAN',
        responsibleRefId: MOBILE_RESPONSIBLE_ID,
        maxCapacity: null,
        createdAt: nowIso(-2500),
        updatedAt: nowIso(-2500),
      }),
      buildLocation({
        id: LOC_MOBILE_CAPPED,
        code: 'MOV-03',
        name: 'Móvil con tope',
        type: 'MOBILE_TECHNICIAN',
        responsibleRefId: MOBILE_RESPONSIBLE_ID,
        maxCapacity: '5',
        createdAt: nowIso(-2400),
        updatedAt: nowIso(-2400),
      }),
      buildLocation({
        id: LOC_CUSTOMER,
        code: 'CLI-01',
        name: 'Sitio cliente',
        type: 'CUSTOMER_SITE',
        responsibleRefId: null,
        maxCapacity: null,
        createdAt: nowIso(-2300),
        updatedAt: nowIso(-2300),
      }),
    ],
    balances: [
      buildBalance(),
      buildBalance({
        id: 'bal-002',
        locationId: LOC_MOBILE_CAPPED,
        quantityOnHand: '4.5',
      }),
      buildBalance({
        id: 'bal-003',
        itemId: ITEM_CONSUMABLE_ID,
        quantityOnHand: '8',
      }),
    ],
    stockIssues: [],
    stockIssueLines: [],
    stockCounts: [],
    stockCountLines: [],
    stockIssueDispatchCount: 0,
    transferCount: 0,
    idempotency: new Map(),
    dropNextResponse: null,
    returnCount: 0,
    saleCount: 0,
    adjustmentCount: 0,
    movements: [
      {
        id: 'mov-seed-001',
        movementNumber: 'MOV-000100',
        origin: 'PURCHASE_RECEIPT',
        originContext: 'inventory.goods-receipt',
        originRefId: 'gr-seed-001',
        adjustmentReason: null,
        notes: 'Recepción de OC seed',
        actorUserId: NOC_USER_ID,
        isReversal: false,
        createdAt: nowIso(-120),
        lines: [
          {
            id: 'mov-seed-001-line-1',
            itemId: ITEM_CONSUMABLE_ID,
            itemName: 'Cable drop',
            itemSku: 'CAB-DROP',
            locationId: LOC_MAIN,
            locationName: 'Bodega principal',
            lotId: null,
            lotNumber: null,
            serializedAssetId: null,
            quantity: '8.00',
            unitCost: '1200.00',
          },
        ],
      },
    ],
    supplierProfiles: [buildSupplierProfile()],
    supplierCreateCount: 0,
    serializedAssets: [buildSerializedAsset()],
    assetEvents: [],
    loans: [],
    writeOffs: [],
  };
}

function mapStockCountDetail(state: InventoryMockState, countId: string) {
  const count = state.stockCounts.find((entry) => entry.id === countId);
  if (!count) {
    return null;
  }

  const catalogById = new Map(state.catalogItems.map((item) => [String(item.id), item]));
  const lines = state.stockCountLines
    .filter((line) => line.countId === countId)
    .map((line) => {
      const item = catalogById.get(String(line.itemId));
      const countedQty = line.countedQty == null ? null : String(line.countedQty);
      const expectedQty = String(line.expectedQty ?? '0');
      const variance =
        countedQty == null
          ? null
          : (Number.parseFloat(countedQty) - Number.parseFloat(expectedQty)).toFixed(2);

      return {
        ...line,
        expectedQty,
        countedQty,
        variance,
        itemSku: item?.sku ?? null,
        itemName: item?.name ?? null,
      };
    });

  return { ...count, lines };
}

async function setupInventoryMocks(
  page: import('@playwright/test').Page,
  state: InventoryMockState,
  options: { role?: 'NOC' | 'ADMIN' } = {},
) {
  const sessionRole = options.role ?? 'NOC';

  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const pathname = url.pathname;
    const method = request.method();

    if (pathname.endsWith('/tenants/public-branding') && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            displayName: 'ISP Inventario Demo',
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

    if (pathname.endsWith('/auth/me') && method === 'GET') {
      const sessionPayload = resolveMockSessionPayload(request);
      const actorId =
        sessionPayload?.sub ?? (sessionRole === 'ADMIN' ? ADMIN_USER_ID : NOC_USER_ID);
      const role: 'NOC' | 'ADMIN' = sessionPayload?.role ?? sessionRole;

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            sub: actorId,
            email: role === 'ADMIN' ? 'hash-admin' : 'hash-noc',
            role,
            tenantId: 'tenant-inventory-001',
            schemaName: 'tenant_inventory_001',
            jti: role === 'ADMIN' ? 'jti-admin-inventory' : 'jti-noc-inventory',
            type: 'tenant',
          },
        }),
      });
      return;
    }

    if (pathname.endsWith('/access-control/me/effective-permissions') && method === 'GET') {
      expect((await request.allHeaders())['x-tenant-slug']).toBe(MOCK_TENANT_SLUG);
      const sessionPayload = resolveMockSessionPayload(request);
      const role: 'NOC' | 'ADMIN' = sessionPayload?.role ?? sessionRole;
      const userId = sessionPayload?.sub ?? (role === 'ADMIN' ? ADMIN_USER_ID : NOC_USER_ID);

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            userId,
            role,
            effectivePermissions: [
              'inventory.stock.read',
              'inventory.stock.manage',
              'inventory.purchasing.read',
              'inventory.purchasing.manage',
              'inventory.costs.read',
              // ADR-120 D-1: ajustar, cerrar conteos y aprobar bajas exigen la clave nueva; el mock de API
              // ya responde 403 a quien no es ADMIN.
              ...(role === 'ADMIN' ? ['inventory.stock.adjust'] : []),
            ],
            recoveryPermissions: [],
            profileSources: [],
          },
        }),
      });
      return;
    }

    if (pathname.endsWith('/tenants/me') && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            id: 'tenant-inventory-001',
            name: 'ISP Inventario Demo',
            slug: MOCK_TENANT_SLUG,
            status: 'ACTIVE',
            contactEmail: 'tenant@inventory.local',
            brandingProductName: 'iWana Empresa',
          },
        }),
      });
      return;
    }

    if (pathname.endsWith('/users') && method === 'GET') {
      const users = buildTenantUsersList();
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            data: users,
            meta: { nextCursor: null, total: users.length },
          },
        }),
      });
      return;
    }

    const stockRead = method === 'GET' ? stockReadResponse(url, state) : null;
    if (stockRead) {
      await route.fulfill({
        status: stockRead.status,
        contentType: 'application/json',
        body: JSON.stringify(stockRead.body),
      });
      return;
    }

    if (pathname.endsWith('/inventory/dashboard') && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          itemsCount: 12,
          locationsCount: 4,
          serializedAssetsCount: 28,
          balancesCount: 16,
          totalOnHand: 142,
          estimatedTotalValue: 2_500_000,
          stockIndicators: stockIndicators(state),
          balancesByLocation: [
            {
              locationId: LOC_MAIN,
              locationCode: 'BOD-01',
              locationName: 'Bodega principal',
              totalOnHand: 8,
              uniqueItems: 1,
            },
          ],
          balancesByCategory: [
            {
              categoryId: CAT_CPE_ID,
              categoryCodePrefix: 'CPE',
              categoryName: 'CPE',
              totalOnHand: 8,
              uniqueItems: 1,
              estimatedValue: 1_480_000,
            },
          ],
          serializedAssetsByStatus: [
            {
              status: 'AVAILABLE',
              count: 1,
            },
          ],
          serializedAssetsByResponsibleType: [
            {
              responsibleType: 'WAREHOUSE',
              count: 1,
            },
          ],
        }),
      });
      return;
    }

    if (pathname.endsWith('/inventory/replenishment/suggestions') && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([
          {
            itemId: ITEM_CONSUMABLE_ID,
            itemSku: 'CAB-DROP',
            itemName: 'Cable drop',
            unitOfMeasure: 'METER',
            purchaseUnitOfMeasure: 'METER',
            available: '0.00',
            pendingPurchase: '0.00',
            minimumStock: '10.00',
            reorderPoint: '20.00',
            targetStock: '40.00',
            suggestedQty: '40.00',
            suggestedPurchaseQty: '40.00',
            orderMultiple: null,
            minimumOrderQty: null,
            leadTimeDays: 5,
            preferredSupplier: {
              partyRefId: 'party-001',
              displayName: 'Proveedor Demo',
            },
            estimatedUnitCost: '1200.00',
            estimatedLineValue: '48000.00',
            criticality: 'out',
          },
          {
            itemId: ITEM_ID,
            itemSku: 'ONT-HG8245',
            itemName: 'ONT Huawei HG8245',
            unitOfMeasure: 'UNIT',
            purchaseUnitOfMeasure: 'UNIT',
            available: '3.00',
            pendingPurchase: '0.00',
            minimumStock: '5.00',
            reorderPoint: '5.00',
            targetStock: '12.00',
            suggestedQty: '9.00',
            suggestedPurchaseQty: '9.00',
            orderMultiple: null,
            minimumOrderQty: null,
            leadTimeDays: 7,
            preferredSupplier: {
              partyRefId: 'party-001',
              displayName: 'Proveedor Demo',
            },
            estimatedUnitCost: '185000.00',
            estimatedLineValue: '1665000.00',
            criticality: 'below-minimum',
          },
        ]),
      });
      return;
    }

    if (pathname.endsWith('/inventory/items/catalog/options') && method === 'GET') {
      const search = (url.searchParams.get('search') ?? '').toLowerCase();
      const options = state.catalogItems
        .filter((item) => item.status === 'ACTIVE' && item.purchasable === true)
        .filter((item) => {
          if (!search) return true;
          return (
            String(item.sku).toLowerCase().includes(search) ||
            String(item.name).toLowerCase().includes(search)
          );
        })
        .map((item) => ({
          id: item.id,
          sku: item.sku,
          name: item.name,
          categoryId: item.categoryId,
          categoryName: item.categoryName,
          categoryCode: item.categoryCode,
          category: item.category,
          itemKind: item.itemKind,
          unitOfMeasure: item.unitOfMeasure,
          purchaseUnitOfMeasure: item.purchaseUnitOfMeasure ?? null,
          standardCost: item.standardCost ?? item.baseCost,
          preferredSupplierRefId: item.preferredSupplierRefId ?? null,
          preferredSupplierName: item.preferredSupplierRefId ? 'Proveedor Demo' : null,
          supplierSku: item.supplierSku ?? null,
        }));

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(options),
      });
      return;
    }

    if (pathname.endsWith('/inventory/issues/pickable-items') && method === 'GET') {
      const sourceLocationId = url.searchParams.get('sourceLocationId') ?? '';
      const search = (url.searchParams.get('q') ?? '').trim().toLowerCase();
      const scope = url.searchParams.get('scope') ?? 'with-stock';
      const items = state.catalogItems
        .filter((item) => item.status === 'ACTIVE')
        .filter((item) => {
          if (!search) return true;
          return (
            String(item.sku).toLowerCase().includes(search) ||
            String(item.name).toLowerCase().includes(search)
          );
        })
        .map((item) => {
          // Lo dañado no figura entre lo elegible (ADR-055).
          const balances = state.balances.filter(
            (balance) =>
              balance.itemId === item.id &&
              balance.locationId === sourceLocationId &&
              balance.condition !== 'DAMAGED',
          );
          // Los equipos retenidos salen del disponible, de lo nuevo antes que de lo demás.
          let held = state.serializedAssets.filter(
            (asset) =>
              asset.inventoryItemId === item.id &&
              asset.currentLocationId === sourceLocationId &&
              HELD_ASSET_STATUSES.includes(String(asset.currentStatus)),
          ).length;
          const availability = balances.map((balance) => {
            const quantityOnHand = Number.parseFloat(String(balance.quantityOnHand ?? '0'));
            const quantityReserved = Number.parseFloat(String(balance.quantityReserved ?? '0'));
            const free = Math.max(0, quantityOnHand - quantityReserved);
            const taken = Math.min(held, free);
            held -= taken;
            return {
              condition: balance.condition,
              quantityOnHand: String(balance.quantityOnHand ?? '0'),
              quantityReserved: String(balance.quantityReserved ?? '0'),
              available: String(free - taken),
            };
          });
          const totalAvailable = availability.reduce(
            (sum, balance) => sum + Number.parseFloat(balance.available),
            0,
          );
          const availableSerialCount = state.serializedAssets.filter(
            (asset) =>
              asset.inventoryItemId === item.id &&
              asset.currentLocationId === sourceLocationId &&
              asset.condition !== 'DAMAGED' &&
              ['AVAILABLE', 'AVAILABLE_REFURBISHED'].includes(String(asset.currentStatus)),
          ).length;
          return {
            itemId: item.id,
            sku: item.sku,
            name: item.name,
            categoryId: item.categoryId ?? null,
            categoryName: item.categoryName ?? null,
            unitOfMeasure: item.unitOfMeasure,
            trackingMode: item.trackingMode,
            assetControlled: item.assetControlled === true,
            availability,
            totalAvailable: totalAvailable.toFixed(2),
            lots: [],
            availableSerialCount,
          };
        })
        .filter((item) => scope === 'catalog' || Number.parseFloat(item.totalAvailable) > 0);
      const page = Number.parseInt(url.searchParams.get('page') ?? '1', 10);
      const limit = Number.parseInt(url.searchParams.get('limit') ?? '20', 10);
      const offset = (page - 1) * limit;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: items.slice(offset, offset + limit),
          meta: {
            nextCursor: null,
            total: items.length,
            totalIsEstimate: false,
            page,
            limit,
            totalPages: Math.ceil(items.length / limit),
            hasMore: offset + limit < items.length,
            mode: 'page',
            capabilities: { randomAccess: true, sortableFields: [] },
            sort: null,
          },
        }),
      });
      return;
    }

    if (pathname.endsWith('/inventory/categories') && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: state.categories,
          meta: { nextCursor: null, total: state.categories.length },
        }),
      });
      return;
    }

    if (pathname.endsWith('/inventory/categories') && method === 'POST') {
      const body = JSON.parse(request.postData() ?? '{}') as Record<string, unknown>;
      const codePrefix = String(
        body.codePrefix ?? String(body.code ?? `CAT${state.categories.length + 1}`).slice(0, 3),
      ).toUpperCase();
      const code = String(body.code ?? codePrefix);
      const created = buildCategory({
        id: `cat-${state.categories.length + 1}`,
        code,
        codePrefix,
        name: body.name ?? 'Categoría nueva',
        description: body.description ?? null,
        status: body.status ?? 'ACTIVE',
        sortOrder: body.sortOrder ?? state.categories.length,
        productCount: 0,
        createdAt: nowIso(),
        updatedAt: nowIso(),
      });
      state.categories.unshift(created);
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify(created),
      });
      return;
    }

    if (pathname.endsWith('/inventory/items') && method === 'POST') {
      const body = JSON.parse(request.postData() ?? '{}') as Record<string, unknown>;
      const categoryId = String(body.categoryId ?? CAT_CPE_ID);
      const category = state.categories.find((entry) => entry.id === categoryId);
      const created = buildCatalogItem({
        id: `item-${state.catalogItems.length + 1}`,
        sku: body.sku ?? `SKU-${state.catalogItems.length + 1}`,
        name: body.name ?? 'Artículo nuevo',
        categoryId,
        categoryName: category?.name ?? 'CPE',
        categoryCode: category?.code ?? 'CPE',
        purchasable: body.purchasable ?? true,
        status: body.status ?? 'ACTIVE',
        createdAt: nowIso(),
        updatedAt: nowIso(),
      });
      state.catalogItems.unshift(created);
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify(created),
      });
      return;
    }

    if (pathname.endsWith('/inventory/items') && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: state.catalogItems,
          meta: { nextCursor: null, total: state.catalogItems.length },
        }),
      });
      return;
    }

    if (pathname.endsWith('/inventory/locations') && method === 'GET') {
      let rows = state.locations;
      const custody = url.searchParams.get('custody');
      if (custody === 'mobile') {
        rows = rows.filter(
          (location) => location.type === 'MOBILE_TECHNICIAN' || location.type === 'MOBILE_CREW',
        );
      }
      const type = url.searchParams.get('type');
      if (type) {
        rows = rows.filter((location) => location.type === type);
      }
      const status = url.searchParams.get('status');
      if (status) {
        rows = rows.filter((location) => location.status === status);
      }
      const search = url.searchParams.get('search')?.trim().toLowerCase();
      if (search) {
        rows = rows.filter(
          (location) =>
            String(location.name).toLowerCase().includes(search) ||
            String(location.code).toLowerCase().includes(search),
        );
      }
      if (url.searchParams.get('withStock') === 'true') {
        const locationIdsWithStock = new Set(
          state.balances
            .filter((balance) => Number.parseFloat(String(balance.quantityOnHand ?? '0')) > 0)
            .map((balance) => balance.locationId),
        );
        rows = rows.filter((location) => locationIdsWithStock.has(String(location.id)));
      }

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: rows,
          meta: { nextCursor: null, total: rows.length },
        }),
      });
      return;
    }

    if (pathname.endsWith('/inventory/locations/search') && method === 'GET') {
      const status = url.searchParams.get('status');
      const q = url.searchParams.get('q') ?? '';
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(searchLocationsForPickerMock(state, q, status)),
      });
      return;
    }

    if (pathname.endsWith('/inventory/items/search') && method === 'GET') {
      const status = url.searchParams.get('status');
      const q = url.searchParams.get('q') ?? '';
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(searchItemsForPickerMock(state, q, status)),
      });
      return;
    }

    const itemDetailId = /\/inventory\/items\/([^/]+)$/.exec(pathname)?.[1];
    const itemDetail = state.catalogItems.find((item) => item.id === itemDetailId);
    if (itemDetail && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(itemDetail),
      });
      return;
    }

    if (pathname.endsWith('/inventory/assets/search') && method === 'GET') {
      const q = url.searchParams.get('q') ?? '';
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(searchAssetsForPickerMock(state, q)),
      });
      return;
    }

    if (pathname.endsWith('/inventory/locations') && method === 'POST') {
      const body = JSON.parse(request.postData() ?? '{}') as Record<string, unknown>;
      const type = typeof body.type === 'string' ? body.type : 'MAIN_WAREHOUSE';
      const manualCode = typeof body.code === 'string' ? body.code.trim() : '';
      const code =
        manualCode.length > 0
          ? manualCode
          : resolveNextLocationCodeInMock(
              state.locations.map((location) => String(location.code ?? '')),
              type,
            );
      const created = buildLocation({
        id: `loc-${state.locations.length + 1}`,
        code,
        name: body.name ?? 'Bodega nueva',
        type,
        status: body.status ?? 'ACTIVE',
        responsibleRefId: body.responsibleRefId ?? null,
        maxCapacity: body.maxCapacity ?? null,
        createdAt: nowIso(),
        updatedAt: nowIso(),
      });
      state.locations.unshift(created);
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify(created),
      });
      return;
    }

    const locationUpdateMatch = pathname.match(/\/inventory\/locations\/([^/]+)$/);
    if (locationUpdateMatch && method === 'PATCH') {
      const locationId = locationUpdateMatch[1];
      const body = JSON.parse(request.postData() ?? '{}') as Record<string, unknown>;
      const entry = state.locations.find((item) => item.id === locationId);
      if (!entry) {
        await route.fulfill({ status: 404, contentType: 'application/json', body: '{}' });
        return;
      }

      if (body.name !== undefined) entry.name = body.name;
      if (body.status !== undefined) entry.status = body.status;
      if (body.responsibleRefId !== undefined) entry.responsibleRefId = body.responsibleRefId;
      if (body.maxCapacity !== undefined) entry.maxCapacity = body.maxCapacity;
      entry.updatedAt = nowIso();

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(entry),
      });
      return;
    }

    if (/^\/api\/v\d+\/inventory\/assets\/useful-life-alerts$/.test(pathname) && method === 'GET') {
      const statusFilter = url.searchParams.get('status');
      const pageParam = Number.parseInt(url.searchParams.get('page') ?? '1', 10);
      const pageSizeParam = Number.parseInt(url.searchParams.get('pageSize') ?? '20', 10);
      const alerts = state.serializedAssets
        .map((asset) => {
          const monthsRemaining = 2;
          const status = monthsRemaining <= 0 ? 'vencida' : 'por-vencer';
          return {
            id: asset.id,
            serialNumber: asset.serialNumber,
            assetTag: asset.assetTag,
            sku: 'ONT-HG8245',
            itemName: 'ONT Huawei HG8245',
            status,
            monthsRemaining,
            monthsTotal: asset.usefulLifeMonths,
            purchaseDate: asset.purchaseDate,
            warrantyUntil: asset.warrantyUntil,
          };
        })
        .filter((alert) => !statusFilter || alert.status === statusFilter);
      const start = Math.max(0, (pageParam - 1) * pageSizeParam);
      const data = alerts.slice(start, start + pageSizeParam);
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data,
          total: alerts.length,
          page: pageParam,
          pageSize: pageSizeParam,
          limit: pageSizeParam,
        }),
      });
      return;
    }

    const reviewMatch = pathname.match(/\/inventory\/assets\/([^/]+)\/finish-(testing|repair)$/);
    if (reviewMatch && method === 'POST') {
      const asset = state.serializedAssets.find((entry) => entry.id === reviewMatch[1]);
      const testing = reviewMatch[2] === 'testing';
      const body = request.postDataJSON() as { outcome?: string; notes?: string };
      const notes = body.notes?.trim() || null;
      const needsRepair = body.outcome === 'NEEDS_REPAIR';
      if (!asset) return rejectWith(route, 'No encontramos ese equipo.', 404);
      if (testing && !needsRepair && body.outcome !== 'WORKS') {
        return rejectWith(route, 'Resultado no válido.');
      }
      if (needsRepair && !notes) return rejectWith(route, 'Describe qué hay que reparar.');
      if ((notes?.length ?? 0) > 500) return rejectWith(route, 'La nota es demasiado larga.');
      const damaged = asset.condition === 'DAMAGED';
      // Uno disponible, dañado o no, va directo a reparación.
      const direct =
        testing &&
        needsRepair &&
        ['AVAILABLE', 'AVAILABLE_REFURBISHED'].includes(String(asset.currentStatus));
      if (asset.currentStatus !== (testing ? 'IN_TESTING' : 'IN_REPAIR') && !direct) {
        return rejectWith(
          route,
          `Este equipo no está en ${testing ? 'pruebas' : 'reparación'}. Actualiza la ficha para ver su estado.`,
          409,
        );
      }
      const reserved = direct ? reservedRejection(state, asset.id) : null;
      if (reserved) return rejectWith(route, reserved);
      const pending = state.writeOffs.some(
        (entry) => entry.serializedAssetId === asset.id && entry.status === 'PENDING_APPROVAL',
      );
      if (pending) {
        return rejectWith(route, 'Este equipo tiene una baja pendiente. Resuélvela primero.', 409);
      }

      const fromStatus = asset.currentStatus;
      asset.currentStatus = needsRepair ? 'IN_REPAIR' : 'AVAILABLE_REFURBISHED';
      if (damaged && !needsRepair) {
        // El saldo pasa de dañado a reacondicionado en el mismo movimiento.
        const itemId = String(asset.inventoryItemId);
        const locationId = String(asset.currentLocationId);
        const lotId = asset.lotId ?? null;
        addOnHand(state, itemId, locationId, lotId, 'DAMAGED', -1);
        addOnHand(state, itemId, locationId, lotId, 'REFURBISHED', 1);
        asset.condition = 'REFURBISHED';
      }
      const location = state.locations.find((entry) => entry.id === asset.currentLocationId);
      state.assetEvents.push({
        assetId: asset.id,
        id: `evt-review-${state.assetEvents.length + 1}`,
        eventType: !testing ? 'REPAIRED' : needsRepair ? 'STATUS_CHANGED' : 'REFURBISHED',
        fromStatus,
        toStatus: asset.currentStatus,
        locationId: asset.currentLocationId,
        locationName: location?.name ?? null,
        responsibleRefId: asset.currentResponsibleRefId,
        actorUserId: resolveMockActorUserId(request, sessionRole),
        notes,
        occurredAt: nowIso(),
      });
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          id: asset.id,
          currentStatus: asset.currentStatus,
          currentLocationId: asset.currentLocationId,
        }),
      });
      return;
    }

    if (/^\/api\/v\d+\/inventory\/assets\/[^/]+$/.test(pathname) && method === 'GET') {
      const assetId = pathname.split('/').pop() ?? ASSET_ID;
      const asset =
        state.serializedAssets.find((entry) => entry.id === assetId) ?? buildSerializedAsset();
      const assetLoans = state.loans.filter((loan) => loan.serializedAssetId === assetId);
      // En tránsito no figura en ninguna ubicación.
      const location =
        asset.currentLocationId === null
          ? null
          : (state.locations.find((entry) => entry.id === asset.currentLocationId) ??
            state.locations[0]);
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ...asset,
          item: {
            id: ITEM_ID,
            sku: 'ONT-HG8245',
            name: 'ONT Huawei HG8245',
            categoryName: 'CPE',
          },
          currentLocation: location
            ? {
                id: location.id,
                code: location.code,
                name: location.name,
                type: location.type,
              }
            : null,
          purchaseOrigin: {
            purchaseOrderId: 'po-001',
            purchaseOrderNumber: 'OC-0001',
            goodsReceiptId: 'gr-001',
            receivedAt: nowIso(-2000),
            supplierPartyRefId: 'supplier-001',
            supplierDisplayName: 'Proveedor Demo',
            unitCost: '120000',
          },
          usefulLife: {
            monthsTotal: 36,
            monthsElapsed: 6,
            monthsRemaining: 30,
            warrantyUntil: null,
            status: 'vigente',
          },
          lifecycle: {
            data: [
              ...state.assetEvents.filter((event) => event.assetId === assetId).reverse(),
              {
                id: 'evt-001',
                eventType: 'RECEIVED',
                fromStatus: 'IN_RECEIVING',
                toStatus: 'AVAILABLE',
                locationId: LOC_MAIN,
                locationName: 'Bodega principal',
                responsibleRefId: null,
                actorUserId: null,
                notes: null,
                occurredAt: nowIso(-2000),
              },
            ],
            total: 1 + state.assetEvents.filter((event) => event.assetId === assetId).length,
            page: 1,
            limit: 20,
          },
          movements: {
            data: state.movements.slice(0, 1),
            total: state.movements.length,
            page: 1,
            limit: 20,
          },
          loans: { data: assetLoans, total: assetLoans.length },
        }),
      });
      return;
    }

    if (pathname.endsWith('/inventory/assets') && method === 'GET') {
      const statuses = url.searchParams.get('status')?.split(',');
      const itemId = url.searchParams.get('itemId');
      const locationId = url.searchParams.get('locationId');
      const serialNumber = url.searchParams.get('serialNumber')?.trim().toUpperCase();
      const excludeDamaged = url.searchParams.get('excludeDamaged') === 'true';
      const matches = state.serializedAssets.filter(
        (asset) =>
          (!serialNumber || asset.normalizedSerialNumber === serialNumber) &&
          (!excludeDamaged || asset.condition !== 'DAMAGED') &&
          (!statuses || statuses.includes(String(asset.currentStatus))) &&
          (!itemId || asset.inventoryItemId === itemId) &&
          (!locationId || asset.currentLocationId === locationId),
      );
      const limit = Number(url.searchParams.get('limit') ?? '20');
      const page = Number(url.searchParams.get('page') ?? '1');
      await route.fulfill({
        // El servidor rechaza más de 100 por página.
        status: limit > 100 ? 400 : 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: matches.slice((page - 1) * limit, page * limit),
          meta: {
            total: matches.length,
            totalIsEstimate: false,
            page,
            limit,
            totalPages: Math.ceil(matches.length / limit),
            hasMore: page * limit < matches.length,
            nextCursor: null,
            mode: 'page',
            capabilities: { randomAccess: false, sortableFields: [] },
            sort: null,
          },
        }),
      });
      return;
    }

    if (pathname.endsWith('/inventory/loans') && method === 'GET') {
      const pageParam = Number.parseInt(url.searchParams.get('page') ?? '1', 10);
      const limitParam = Number.parseInt(url.searchParams.get('limit') ?? '20', 10);
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          listLoansForMockState(state, {
            status: url.searchParams.get('status'),
            subscriberRefId: url.searchParams.get('subscriberRefId'),
            contractRefId: url.searchParams.get('contractRefId'),
            serializedAssetId: url.searchParams.get('serializedAssetId'),
            page: pageParam,
            limit: limitParam,
          }),
        ),
      });
      return;
    }

    if (pathname.endsWith('/inventory/balances') && method === 'GET') {
      const locationId = url.searchParams.get('locationId');
      const itemId = url.searchParams.get('itemId');
      const condition = url.searchParams.get('condition');
      let filtered = state.balances;
      if (condition) {
        filtered = filtered.filter((balance) => balance.condition === condition);
      }
      if (locationId) {
        filtered = filtered.filter((balance) => balance.locationId === locationId);
      }
      if (itemId) {
        filtered = filtered.filter((balance) => balance.itemId === itemId);
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: filtered,
          meta: { nextCursor: null, total: filtered.length },
        }),
      });
      return;
    }

    const itemDetailMatch = pathname.match(/\/inventory\/items\/([^/]+)$/);
    if (itemDetailMatch && method === 'GET') {
      const item = state.catalogItems.find((entry) => entry.id === itemDetailMatch[1]);
      await route.fulfill({
        status: item ? 200 : 404,
        contentType: 'application/json',
        body: JSON.stringify(
          item ?? { message: 'El articulo de inventario solicitado no existe.' },
        ),
      });
      return;
    }

    if (pathname.endsWith('/inventory/movements') && method === 'GET') {
      const itemId = url.searchParams.get('itemId');
      const locationId = url.searchParams.get('locationId');
      const serializedAssetId = url.searchParams.get('serializedAssetId');
      const origin = url.searchParams.get('origin');
      const search = url.searchParams.get('search');
      const pageParam = Number.parseInt(url.searchParams.get('page') ?? '1', 10);
      const limitParam = Number.parseInt(url.searchParams.get('limit') ?? '20', 10);

      let filtered = [...state.movements];
      if (itemId) {
        filtered = filtered.filter((movement) =>
          (movement.lines as Array<Record<string, unknown>>).some((line) => line.itemId === itemId),
        );
      }
      if (locationId) {
        filtered = filtered.filter((movement) =>
          (movement.lines as Array<Record<string, unknown>>).some(
            (line) => line.locationId === locationId,
          ),
        );
      }
      if (serializedAssetId) {
        filtered = filtered.filter((movement) =>
          (movement.lines as Array<Record<string, unknown>>).some(
            (line) => line.serializedAssetId === serializedAssetId,
          ),
        );
      }
      if (origin) {
        filtered = filtered.filter((movement) => movement.origin === origin);
      }
      if (search) {
        filtered = filtered.filter((movement) =>
          String(movement.movementNumber ?? '')
            .toUpperCase()
            .startsWith(search.toUpperCase()),
        );
      }

      const start = (pageParam - 1) * limitParam;
      const data = filtered.slice(start, start + limitParam);
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data,
          total: filtered.length,
          page: pageParam,
          limit: limitParam,
        }),
      });
      return;
    }

    const movementDetailMatch = pathname.match(/\/inventory\/movements\/([^/]+)$/);
    if (movementDetailMatch && method === 'GET') {
      const movement = state.movements.find((entry) => entry.id === movementDetailMatch[1]);
      await route.fulfill({
        status: movement ? 200 : 404,
        contentType: 'application/json',
        body: JSON.stringify(movement ?? { message: 'Movimiento de stock no encontrado.' }),
      });
      return;
    }

    if (pathname.endsWith('/inventory/adjustments') && method === 'POST') {
      const body = JSON.parse(request.postData() ?? '{}') as Record<string, unknown>;
      const quantityDelta = Number(body.quantityDelta);
      const itemId = String(body.itemId ?? '');
      const locationId = String(body.locationId ?? '');
      const condition = String(body.condition ?? 'NEW');

      const balance = state.balances.find(
        (entry) =>
          entry.itemId === itemId &&
          entry.locationId === locationId &&
          (entry.condition ?? 'NEW') === condition &&
          (entry.lotId ?? null) === (body.lotId ?? null),
      );
      const currentOnHand = Number.parseFloat(String(balance?.quantityOnHand ?? '0'));
      if (currentOnHand + quantityDelta < 0) {
        await route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: JSON.stringify({ message: 'El movimiento dejaría saldo negativo.' }),
        });
        return;
      }

      const catalogItem = state.catalogItems.find((entry) => entry.id === itemId);
      if (catalogItem?.trackingMode === 'SERIALIZED') {
        await route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: JSON.stringify({
            message:
              'Los ítems serializados no admiten ajuste manual. Use retorno o baja según el caso.',
          }),
        });
        return;
      }

      if (balance) {
        balance.quantityOnHand = (currentOnHand + quantityDelta).toFixed(2);
      } else if (quantityDelta > 0) {
        state.balances.push(
          buildBalance({
            id: `bal-adj-${state.adjustmentCount + 1}`,
            itemId,
            locationId,
            quantityOnHand: quantityDelta.toFixed(2),
            condition,
          }),
        );
      }

      state.adjustmentCount += 1;
      const movementNumber = `MOV-${String(100 + state.adjustmentCount).padStart(6, '0')}`;
      const location = state.locations.find((entry) => entry.id === locationId);
      const movement = {
        id: `mov-adj-${state.adjustmentCount}`,
        movementNumber,
        origin: 'ADJUSTMENT',
        originContext: 'inventory.adjustment',
        originRefId: body.reason ?? 'OTHER',
        adjustmentReason: body.reason ?? 'OTHER',
        notes: body.notes ?? null,
        actorUserId: NOC_USER_ID,
        isReversal: false,
        createdAt: nowIso(),
        lines: [
          {
            id: `mov-adj-${state.adjustmentCount}-line-1`,
            itemId,
            itemName: catalogItem?.name ?? null,
            itemSku: catalogItem?.sku ?? null,
            locationId,
            locationName: location?.name ?? null,
            lotId: body.lotId ?? null,
            lotNumber: null,
            serializedAssetId: null,
            quantity: quantityDelta.toFixed(2),
            unitCost: null,
          },
        ],
      };
      state.movements.unshift(movement);

      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({
          movement: {
            id: movement.id,
            movementNumber,
            origin: 'ADJUSTMENT',
            originContext: 'inventory.adjustment',
            originRefId: body.reason ?? 'OTHER',
            notes: body.notes ?? null,
            actorUserId: NOC_USER_ID,
            isReversal: false,
            createdAt: movement.createdAt,
            updatedAt: movement.createdAt,
            tenantId: 'tenant-inventory-001',
            idempotencyKey: body.idempotencyKey,
            reversedByMovementId: null,
          },
          lines: movement.lines,
        }),
      });
      return;
    }

    if (pathname.endsWith('/inventory/refurbishments') && method === 'POST') {
      const body = request.postDataJSON() as Record<string, unknown>;
      const conflict =
        'Este cambio ya se registró como MOV-000030 con otros datos. Revisa el Kardex antes de registrar otro.';
      if (await answerRegistered(route, state, body, conflict)) return;

      const itemId = String(body.itemId ?? '');
      const locationId = String(body.locationId ?? '');
      const quantity = Number(body.quantity);
      const reason = String(body.reason ?? '').trim();
      // El esquema de la API es estricto: no admite datos de más.
      const allowed = ['itemId', 'locationId', 'lotId', 'quantity', 'reason', 'idempotencyKey'];
      if (
        Object.keys(body).some((key) => !allowed.includes(key)) ||
        !(quantity > 0) ||
        String(body.idempotencyKey ?? '').length < 8
      ) {
        return rejectWith(route, 'Datos no válidos.');
      }
      if (!reason) return rejectWith(route, 'Escribe por qué el material queda utilizable.');
      const item = state.catalogItems.find((entry) => entry.id === itemId);
      if (!item) return rejectWith(route, 'El ítem de inventario no existe.', 404);
      if (item.trackingMode === 'SERIALIZED') {
        return rejectWith(
          route,
          'Este producto se controla por serial. Envía a reparación el equipo dañado.',
        );
      }
      const location = state.locations.find((entry) => entry.id === locationId);
      if (!location) return rejectWith(route, 'La bodega indicada no existe.', 404);
      const lots = state.balances.filter(
        (balance) =>
          balance.itemId === itemId &&
          balance.locationId === locationId &&
          balance.condition === 'DAMAGED' &&
          (!body.lotId || balance.lotId === body.lotId),
      );
      const sum = (field: string) =>
        lots.reduce((total, balance) => total + parseInventoryQty(balance[field]), 0);
      if (quantity > roundQty(sum('quantityOnHand') - sum('quantityReserved'))) {
        return rejectWith(
          route,
          formatInsufficientAvailableMessage(sum('quantityOnHand'), sum('quantityReserved')),
        );
      }

      const parts = allocateLots(state, itemId, locationId, 'DAMAGED', quantity);
      for (const part of parts) {
        addOnHand(state, itemId, locationId, part.lotId, 'DAMAGED', -part.quantity);
        addOnHand(state, itemId, locationId, part.lotId, 'REFURBISHED', part.quantity);
      }
      const lines = parts.flatMap((part, index) =>
        [-part.quantity, part.quantity].map((signed, side) => ({
          id: `mov-refurbish-line-${index}-${side}`,
          itemId,
          itemName: item.name,
          itemSku: item.sku,
          locationId,
          locationName: location.name,
          lotId: part.lotId,
          lotNumber: null,
          serializedAssetId: null,
          quantity: signed.toFixed(2),
          unitCost: null,
        })),
      );
      const movement = {
        id: 'mov-refurbish',
        movementNumber: 'MOV-000030',
        origin: 'REFURBISH',
        originContext: 'inventory.refurbishment',
        originRefId: itemId,
        adjustmentReason: null,
        notes: reason,
        actorUserId: NOC_USER_ID,
        isReversal: false,
        createdAt: nowIso(),
      };
      state.movements.unshift({ ...movement, lines });
      await registerAndAnswer(
        route,
        state,
        body,
        'refurbish',
        { movement, lines, created: true },
        { movement, lines, created: false },
      );
      return;
    }

    if (pathname.endsWith('/inventory/issues/summary') && method === 'GET') {
      const count = (status: string) =>
        state.stockIssues.filter((issue) => issue.status === status).length;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          REQUESTED: count('REQUESTED'),
          APPROVED: count('APPROVED'),
          PICKING: count('PICKING'),
          READY_TO_DISPATCH: count('READY_TO_DISPATCH'),
        }),
      });
      return;
    }

    if (pathname.endsWith('/inventory/issues') && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: state.stockIssues,
          meta: { nextCursor: null, total: state.stockIssues.length },
        }),
      });
      return;
    }

    if (pathname.endsWith('/inventory/issues') && method === 'POST') {
      const body = JSON.parse(request.postData() ?? '{}') as Record<string, unknown>;
      const conflict =
        'Esta salida ya se registró con otros datos. Ciérrala y revisa la lista de Salidas antes de crear otra.';
      if (await answerRegistered(route, state, body, conflict)) return;
      if (
        body.type === 'WAREHOUSE_TO_WAREHOUSE' &&
        body.sourceLocationId &&
        body.sourceLocationId === body.destinationLocationId
      ) {
        await route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: JSON.stringify({
            message: 'La ubicación destino debe ser distinta del origen.',
          }),
        });
        return;
      }

      const lines = (body.lines as Array<Record<string, unknown>> | undefined) ?? [];
      const sourceLocationId = String(body.sourceLocationId ?? LOC_MAIN);
      const damagedOnCreate = damagedRejection(state, lines);
      if (damagedOnCreate) return rejectWith(route, damagedOnCreate);

      for (const line of lines) {
        const requestedQty = parseInventoryQty(line.requestedQty ?? '1');
        const itemId = String(line.itemId ?? ITEM_ID);
        const condition = String(line.condition ?? 'NEW');
        const { onHand, reserved, available } = getAggregateBalanceTotals(
          state,
          itemId,
          sourceLocationId,
          line.lotId ?? null,
          condition,
        );

        if (requestedQty > available) {
          await route.fulfill({
            status: 400,
            contentType: 'application/json',
            body: JSON.stringify({
              message: formatInsufficientAvailableMessage(onHand, reserved),
            }),
          });
          return;
        }
      }

      const id = `issue-${String(state.stockIssues.length + 1).padStart(3, '0')}`;
      const created = {
        id,
        tenantId: 'tenant-inventory-001',
        type: body.type ?? 'TECHNICIAN_CUSTODY',
        status: 'REQUESTED',
        sourceLocationId,
        destinationLocationId: body.destinationLocationId ?? LOC_TECH,
        destinationRefId: body.destinationRefId ?? null,
        originRefId: body.originRefId ?? null,
        commercialRefId: body.commercialRefId ?? null,
        reason: body.reason ?? null,
        costCenter: body.costCenter ?? null,
        handoffMethod: null,
        handoffNotes: null,
        handoffAttachments: null,
        createdByUserId: NOC_USER_ID,
        dispatchedByUserId: null,
        closedAt: null,
        stockMovementId: null,
        createdAt: nowIso(),
        updatedAt: nowIso(),
      };
      state.stockIssues.unshift(created);

      lines.forEach((line, index) => {
        const requestedQty = parseInventoryQty(line.requestedQty ?? '1');
        const itemId = String(line.itemId ?? ITEM_ID);
        const condition = String(line.condition ?? 'NEW');

        applyReservedDelta(
          state,
          itemId,
          sourceLocationId,
          line.lotId ?? null,
          condition,
          requestedQty,
        );

        state.stockIssueLines.push({
          id: `${id}-line-${index + 1}`,
          tenantId: 'tenant-inventory-001',
          issueId: id,
          itemId,
          requestedQty: formatInventoryQty(requestedQty),
          dispatchedQty: null,
          lotId: line.lotId ?? null,
          serializedAssetId: line.serializedAssetId ?? null,
          condition,
          createdAt: nowIso(),
          updatedAt: nowIso(),
        });
      });

      await registerAndAnswer(route, state, body, 'issue', {
        ...created,
        lines: state.stockIssueLines.filter((line) => line.issueId === id),
      });
      return;
    }

    const issueDetailMatch = pathname.match(/\/inventory\/issues\/([^/]+)$/);
    if (issueDetailMatch && method === 'GET') {
      const issueId = issueDetailMatch[1];
      const issue = state.stockIssues.find((entry) => entry.id === issueId);
      const lines = state.stockIssueLines.filter((line) => line.issueId === issueId);
      await route.fulfill({
        status: issue ? 200 : 404,
        contentType: 'application/json',
        body: JSON.stringify(issue ? { ...issue, lines } : {}),
      });
      return;
    }

    if (issueDetailMatch && method === 'PATCH') {
      const issueId = issueDetailMatch[1];
      const issue = state.stockIssues.find((entry) => entry.id === issueId);
      if (!issue) {
        await route.fulfill({ status: 404, contentType: 'application/json', body: '{}' });
        return;
      }

      const body = JSON.parse(request.postData() ?? '{}') as Record<string, unknown>;
      const damagedOnEdit = damagedRejection(
        state,
        (body.lines as Array<Record<string, unknown>> | undefined) ?? [],
      );
      if (damagedOnEdit) return rejectWith(route, damagedOnEdit);
      if (body.sourceLocationId) issue.sourceLocationId = String(body.sourceLocationId);
      if (body.destinationLocationId !== undefined) {
        issue.destinationLocationId = (body.destinationLocationId as string | null) ?? null;
      }
      if (body.type) issue.type = body.type as typeof issue.type;
      issue.updatedAt = nowIso();

      if (Array.isArray(body.lines)) {
        state.stockIssueLines = state.stockIssueLines.filter((line) => line.issueId !== issueId);
        (body.lines as Array<Record<string, unknown>>).forEach((line, index) => {
          state.stockIssueLines.push({
            id: `${issueId}-line-${index + 1}`,
            tenantId: 'tenant-inventory-001',
            issueId,
            itemId: line.itemId ?? ITEM_ID,
            requestedQty: String(line.requestedQty ?? '1.00'),
            dispatchedQty: null,
            lotId: line.lotId ?? null,
            serializedAssetId: line.serializedAssetId ?? null,
            condition: line.condition ?? 'NEW',
            createdAt: nowIso(),
            updatedAt: nowIso(),
          });
        });
      }

      const lines = state.stockIssueLines.filter((line) => line.issueId === issueId);
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ...issue, lines }),
      });
      return;
    }

    const issueCancelMatch = pathname.match(/\/inventory\/issues\/([^/]+)\/cancel$/);
    if (issueCancelMatch && method === 'POST') {
      const issueId = issueCancelMatch[1];
      const issue = state.stockIssues.find((entry) => entry.id === issueId);
      if (!issue) {
        await route.fulfill({ status: 404, contentType: 'application/json', body: '{}' });
        return;
      }
      const lines = state.stockIssueLines.filter((line) => line.issueId === issueId);

      for (const line of lines) {
        const requestedQty = parseInventoryQty(line.requestedQty ?? '0');
        applyReservedDelta(
          state,
          String(line.itemId),
          String(issue.sourceLocationId),
          line.lotId ?? null,
          String(line.condition ?? 'NEW'),
          -requestedQty,
        );
      }

      issue.status = 'CANCELLED';
      issue.updatedAt = nowIso();
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({ ...issue, lines }),
      });
      return;
    }

    const issueDispatchMatch = pathname.match(/\/inventory\/issues\/([^/]+)\/dispatch$/);
    if (issueDispatchMatch && method === 'POST') {
      const issueId = issueDispatchMatch[1];
      const issue = state.stockIssues.find((entry) => entry.id === issueId);
      if (!issue) {
        await route.fulfill({ status: 404, contentType: 'application/json', body: '{}' });
        return;
      }
      const body = JSON.parse(request.postData() ?? '{}') as Record<string, unknown>;
      const destination = state.locations.find(
        (location) => location.id === issue.destinationLocationId,
      );
      const lines = state.stockIssueLines.filter((line) => line.issueId === issueId);
      const damagedOnDispatch = damagedRejection(state, lines);
      if (damagedOnDispatch) return rejectWith(route, damagedOnDispatch);

      for (const line of lines) {
        const dispatchedQty = parseInventoryQty(line.requestedQty ?? '0');
        const { onHand } = getAggregateBalanceTotals(
          state,
          String(line.itemId),
          String(issue.sourceLocationId),
          line.lotId ?? null,
          String(line.condition ?? 'NEW'),
        );

        if (onHand < dispatchedQty) {
          await route.fulfill({
            status: 400,
            contentType: 'application/json',
            body: JSON.stringify({
              message: 'La cantidad solicitada excede el saldo disponible en la ubicación origen.',
            }),
          });
          return;
        }
      }

      // Validación mock: capacidad de bodegas móviles.
      if (destination && ['MOBILE_TECHNICIAN', 'MOBILE_CREW'].includes(String(destination.type))) {
        const maxCapacityRaw = destination.maxCapacity;
        if (maxCapacityRaw != null) {
          const maxCapacity = Number.parseFloat(String(maxCapacityRaw));
          const currentOnHand = state.balances
            .filter((bal) => bal.locationId === destination.id)
            .reduce(
              (total, bal) => total + Number.parseFloat(String(bal.quantityOnHand ?? '0')),
              0,
            );
          const incoming = lines.reduce(
            (total, line) => total + Number.parseFloat(String(line.requestedQty ?? '0')),
            0,
          );
          if (currentOnHand + incoming > maxCapacity) {
            await route.fulfill({
              status: 400,
              contentType: 'application/json',
              body: JSON.stringify({
                message: 'La bodega móvil destino supera su capacidad máxima.',
              }),
            });
            return;
          }
        }
      }

      issue.status = 'DISPATCHED';
      issue.dispatchedByUserId = NOC_USER_ID;
      issue.handoffMethod = body.handoffMethod ?? 'ACTA';
      issue.handoffNotes = body.handoffNotes ?? null;
      issue.stockMovementId = issue.stockMovementId ?? `mov-issue-${issueId}`;
      issue.closedAt = nowIso();
      issue.updatedAt = nowIso();

      state.stockIssueLines.forEach((line) => {
        if (line.issueId === issueId) {
          const dispatchedQty = parseInventoryQty(line.requestedQty ?? '0');
          line.dispatchedQty = formatInventoryQty(dispatchedQty);
          applyReservedDelta(
            state,
            String(line.itemId),
            String(issue.sourceLocationId),
            line.lotId ?? null,
            String(line.condition ?? 'NEW'),
            -dispatchedQty,
          );
          applyOnHandDelta(
            state,
            String(line.itemId),
            String(issue.sourceLocationId),
            line.lotId ?? null,
            String(line.condition ?? 'NEW'),
            -dispatchedQty,
          );
        }
      });
      state.stockIssueDispatchCount += 1;

      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({ ...issue, lines }),
      });
      return;
    }

    if (pathname.endsWith('/purchasing/requests/summary') && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(buildPurchaseRequestSummary(state.purchaseRequests)),
      });
      return;
    }

    if (pathname.endsWith('/purchasing/requests') && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: state.purchaseRequests,
          meta: { nextCursor: null, total: state.purchaseRequests.length },
        }),
      });
      return;
    }

    if (pathname.endsWith('/purchasing/requests') && method === 'POST') {
      const body = JSON.parse(request.postData() ?? '{}') as Record<string, unknown>;
      const createdId = `pr-${state.purchaseRequests.length + 1}`;
      const created = buildPurchaseRequest({
        id: createdId,
        requestNumber: `PR-${String(state.purchaseRequests.length + 1).padStart(4, '0')}`,
        title: body.title ?? 'Solicitud sin título',
        status: 'DRAFT',
        requestType: body.requestType ?? 'REPLENISHMENT',
        priority: body.priority ?? 'NORMAL',
        requestingArea: body.requestingArea ?? 'Operaciones',
        justification: body.justification ?? 'Solicitud creada desde prueba E2E',
        neededByDate: body.neededByDate ?? null,
        notes: body.notes ?? null,
        approvedByUserId: null,
        createdAt: nowIso(),
        updatedAt: nowIso(),
      });
      state.purchaseRequests.unshift(created);

      const bodyLines = Array.isArray(body.lines) ? body.lines : [];
      for (const [index, rawLine] of bodyLines.entries()) {
        const line = rawLine as Record<string, unknown>;
        state.purchaseRequestLines.push({
          id: `prl-${createdId}-${index + 1}`,
          tenantId: 'tenant-inventory-001',
          purchaseRequestId: createdId,
          inventoryItemId: line.inventoryItemId ?? null,
          freeTextDescription: line.freeTextDescription ?? null,
          quantityRequested: String(line.quantityRequested ?? '1'),
          unitOfMeasure: String(line.unitOfMeasure ?? 'UND'),
          lineStatus: 'OPEN',
          sourceKind: line.sourceKind ?? 'INVENTORY_ITEM',
          suggestedPartyRefId: line.suggestedPartyRefId ?? null,
          notes: line.notes ?? null,
          createdAt: nowIso(),
          updatedAt: nowIso(),
        });
      }

      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify(created),
      });
      return;
    }

    const requestDetailMatch = pathname.match(/\/purchasing\/requests\/([^/]+)$/);
    if (requestDetailMatch && method === 'GET') {
      const requestId = requestDetailMatch[1];
      const request = state.purchaseRequests.find((item) => item.id === requestId);
      const lines = state.purchaseRequestLines.filter(
        (line) => line.purchaseRequestId === requestId,
      );
      const quotes = state.supplierQuotes.filter((quote) => quote.purchaseRequestId === requestId);
      const lineIds = new Set(lines.map((line) => line.id));
      const awards = state.purchaseAwards.filter((award) =>
        lineIds.has(award.purchaseRequestLineId),
      );
      const estimatedAmount = quotes.reduce((total, quote) => total + Number(quote.amount ?? 0), 0);
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          request,
          lines: lines.map((line) => ({
            ...line,
            orderedQuantity: orderedForRequestLine(state, line.id).toFixed(2),
          })),
          quotes,
          awards,
          orders: state.purchaseOrders.filter((order) => order.purchaseRequestId === requestId),
          estimatedAmount,
          approvalPolicy: {
            canApprove:
              request?.status === 'PENDING_APPROVAL' ||
              (request?.requestType === 'URGENT_OPERATION' && Boolean(request?.exceptionReason)),
            requiresException: request?.requestType === 'URGENT_OPERATION',
            blockingReason:
              request?.requestType === 'URGENT_OPERATION' && !request?.exceptionReason
                ? 'Requiere excepción justificada'
                : null,
            approvalLevel: 'SUPERVISOR',
          },
          rfq: buildRfqDetail(state, requestId),
        }),
      });
      return;
    }

    const createRfqMatch = pathname.match(/\/purchasing\/requests\/([^/]+)\/rfq$/);
    if (createRfqMatch && method === 'POST') {
      const requestId = createRfqMatch[1];
      const body = JSON.parse(request.postData() ?? '{}') as Record<string, unknown>;
      const rfq = {
        id: `rfq-${state.purchaseRfqs.length + 1}`,
        tenantId: 'tenant-inventory-001',
        purchaseRequestId: requestId,
        rfqNumber: `RFQ-${String(state.purchaseRfqs.length + 1).padStart(6, '0')}`,
        status: 'DRAFT',
        currency: body.currency ?? 'COP',
        responseDeadline: body.responseDeadline ?? null,
        sentAt: null,
        closedAt: null,
        createdByUserId: NOC_USER_ID,
        notes: body.notes ?? null,
        createdAt: nowIso(),
        updatedAt: nowIso(),
      };
      state.purchaseRfqs.push(rfq);
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify(rfq),
      });
      return;
    }

    const inviteSuppliersMatch = pathname.match(/\/purchasing\/rfqs\/([^/]+)\/invitations$/);
    if (inviteSuppliersMatch && method === 'POST') {
      const rfqId = inviteSuppliersMatch[1];
      const body = JSON.parse(request.postData() ?? '{}') as { partyRefIds?: string[] };

      // Enforcement RF-PROV-08 (paridad con SupplierProfileService.assertEligibleForPurchasing):
      // un proveedor BLOCKED/INACTIVE no puede invitarse a un RFQ.
      const blockedInvite = (body.partyRefIds ?? []).find((partyRefId) => {
        const profile = state.supplierProfiles.find((entry) => entry.partyRefId === partyRefId);
        return profile?.status === 'BLOCKED' || profile?.status === 'INACTIVE';
      });
      if (blockedInvite) {
        const profile = state.supplierProfiles.find((entry) => entry.partyRefId === blockedInvite);
        const label = profile?.status === 'BLOCKED' ? 'bloqueado' : 'inactivo';
        await route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: JSON.stringify({
            statusCode: 400,
            message: `El proveedor está ${label} y no puede usarse en nuevas operaciones de compra.`,
          }),
        });
        return;
      }

      const created = (body.partyRefIds ?? []).map((partyRefId, index) => {
        const existing = state.purchaseRfqInvitations.find(
          (invitation) => invitation.rfqId === rfqId && invitation.partyRefId === partyRefId,
        );
        if (existing) {
          return existing;
        }

        const invitation = {
          id: `rfq-inv-${state.purchaseRfqInvitations.length + index + 1}`,
          tenantId: 'tenant-inventory-001',
          rfqId,
          partyRefId,
          status: 'INVITED',
          invitedAt: null,
          respondedAt: null,
          declinedAt: null,
          declineReason: null,
          createdAt: nowIso(),
          updatedAt: nowIso(),
        };
        state.purchaseRfqInvitations.push(invitation);
        return invitation;
      });

      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify(created),
      });
      return;
    }

    const sendRfqMatch = pathname.match(/\/purchasing\/rfqs\/([^/]+)\/send$/);
    if (sendRfqMatch && method === 'POST') {
      const rfqId = sendRfqMatch[1];
      const rfq = state.purchaseRfqs.find((entry) => entry.id === rfqId);
      if (rfq) {
        rfq.status = 'SENT';
        rfq.sentAt = nowIso();
        rfq.updatedAt = nowIso();
        const requestEntry = state.purchaseRequests.find(
          (entry) => entry.id === rfq.purchaseRequestId,
        );
        if (requestEntry) {
          requestEntry.status = 'PENDING_QUOTES';
          requestEntry.updatedAt = nowIso();
        }
        state.purchaseRfqInvitations
          .filter((invitation) => invitation.rfqId === rfqId)
          .forEach((invitation) => {
            invitation.invitedAt = nowIso();
            invitation.updatedAt = nowIso();
          });
      }
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify(rfq ?? {}),
      });
      return;
    }

    const closeRfqMatch = pathname.match(/\/purchasing\/rfqs\/([^/]+)\/close$/);
    if (closeRfqMatch && method === 'POST') {
      const rfqId = closeRfqMatch[1];
      const rfq = state.purchaseRfqs.find((entry) => entry.id === rfqId);
      if (rfq) {
        rfq.status = 'CLOSED';
        rfq.closedAt = nowIso();
        rfq.updatedAt = nowIso();
        const requestEntry = state.purchaseRequests.find(
          (entry) => entry.id === rfq.purchaseRequestId,
        );
        if (requestEntry) {
          requestEntry.status = 'PENDING_APPROVAL';
          requestEntry.updatedAt = nowIso();
        }
        state.purchaseRfqInvitations
          .filter((invitation) => invitation.rfqId === rfqId && invitation.status === 'INVITED')
          .forEach((invitation) => {
            invitation.status = 'EXPIRED';
            invitation.updatedAt = nowIso();
          });
      }
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify(rfq ?? {}),
      });
      return;
    }

    const rfqPdfMatch = pathname.match(/\/purchasing\/rfqs\/([^/]+)\/pdf$/);
    if (rfqPdfMatch && method === 'GET') {
      const rfq = state.purchaseRfqs.find((entry) => entry.id === rfqPdfMatch[1]);
      await route.fulfill({
        status: 200,
        contentType: 'application/pdf',
        headers: {
          'Content-Disposition': `attachment; filename="${String(rfq?.rfqNumber ?? 'RFQ-000001')}.pdf"`,
        },
        body: Buffer.from('%PDF-1.4\n% mock rfq pdf\n'),
      });
      return;
    }

    const rfqInvitationPdfMatch = pathname.match(
      /\/purchasing\/rfqs\/([^/]+)\/invitations\/([^/]+)\/pdf$/,
    );
    if (rfqInvitationPdfMatch && method === 'GET') {
      const rfq = state.purchaseRfqs.find((entry) => entry.id === rfqInvitationPdfMatch[1]);
      await route.fulfill({
        status: 200,
        contentType: 'application/pdf',
        headers: {
          'Content-Disposition': `attachment; filename="${String(rfq?.rfqNumber ?? 'RFQ-000001')}-Proveedor-Demo.pdf"`,
        },
        body: Buffer.from('%PDF-1.4\n% mock rfq invitation pdf\n'),
      });
      return;
    }

    const providerListMatch = pathname.endsWith('/purchasing/providers') && method === 'GET';
    if (providerListMatch) {
      const search = url.searchParams.get('search') ?? '';
      const catalog = [
        {
          partyRefId: 'party-001',
          displayName: 'Proveedor Demo',
          status: 'ACTIVE',
        },
        {
          partyRefId: PARTY_REUSE_ID,
          displayName: 'Distribuidora Andina SAS',
          status: 'ACTIVE',
        },
      ];
      const filtered =
        search === REUSE_DOCUMENT_NUMBER
          ? catalog.filter((item) => item.partyRefId === PARTY_REUSE_ID)
          : catalog.filter((item) => {
              if (!search) {
                return true;
              }

              const normalizedSearch = search.toLowerCase();
              return item.displayName.toLowerCase().includes(normalizedSearch);
            });

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: filtered,
          total: filtered.length,
          page: 1,
          limit: 20,
        }),
      });
      return;
    }

    if (pathname.endsWith('/purchasing/suppliers/lookup') && method === 'GET') {
      const documentNumber = url.searchParams.get('documentNumber') ?? '';
      const documentType = url.searchParams.get('documentType') ?? 'NIT';
      if (documentNumber === REUSE_DOCUMENT_NUMBER) {
        const hasSupplierProfile = state.supplierProfiles.some(
          (entry) => entry.partyRefId === PARTY_REUSE_ID,
        );
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            match: {
              partyRefId: PARTY_REUSE_ID,
              partyType: 'ORGANIZATION',
              documentType,
              displayName: 'Distribuidora Andina SAS',
              legalName: 'Distribuidora Andina S.A.S.',
              summary: {
                partyRefId: PARTY_REUSE_ID,
                displayName: 'Distribuidora Andina SAS',
                primaryContact: 'contacto@andina.test',
                phone: '3009998877',
                email: 'contacto@andina.test',
                city: 'Barranquilla',
                status: 'ACTIVE',
              },
            },
            hasSupplierProfile,
          }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ match: null, hasSupplierProfile: false }),
      });
      return;
    }

    if (pathname.endsWith('/purchasing/suppliers') && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: state.supplierProfiles,
          total: state.supplierProfiles.length,
          page: 1,
          limit: 100,
        }),
      });
      return;
    }

    const supplierDetailMatch = pathname.match(/\/purchasing\/suppliers\/([^/]+)$/);
    if (supplierDetailMatch && method === 'GET') {
      const partyRefId = supplierDetailMatch[1];
      const profile = state.supplierProfiles.find((entry) => entry.partyRefId === partyRefId);
      await route.fulfill({
        status: profile ? 200 : 404,
        contentType: 'application/json',
        body: JSON.stringify(profile ?? { message: 'Perfil de proveedor no encontrado.' }),
      });
      return;
    }

    if (pathname.endsWith('/purchasing/suppliers') && method === 'POST') {
      const body = JSON.parse(request.postData() ?? '{}') as Record<string, unknown>;
      state.supplierCreateCount += 1;
      const partyRefId =
        body.documentNumber === REUSE_DOCUMENT_NUMBER
          ? PARTY_REUSE_ID
          : `party-new-${state.supplierCreateCount}`;
      const profile = buildSupplierProfile({
        id: `sp-${state.supplierProfiles.length + 1}`,
        supplierCode: `PROV-${String(state.supplierProfiles.length + 1).padStart(3, '0')}`,
        partyRefId,
        displayName: body.displayName ?? 'Proveedor nuevo',
        paymentTermsDays: body.paymentTermsDays ?? null,
        currency: body.currency ?? 'COP',
        incoterm: body.incoterm ?? null,
        defaultLeadTimeDays: body.defaultLeadTimeDays ?? null,
        purchasingContactName: body.purchasingContactName ?? null,
        purchasingContactEmail: body.purchasingContactEmail ?? null,
        purchasingContactPhone: body.purchasingContactPhone ?? null,
        notes: body.notes ?? null,
        createdAt: nowIso(),
        updatedAt: nowIso(),
        party: {
          partyRefId,
          displayName: body.displayName ?? 'Proveedor nuevo',
          primaryContact: body.purchasingContactName ?? null,
          phone: body.purchasingContactPhone ?? null,
          email: body.purchasingContactEmail ?? null,
          city: 'Bogotá',
          status: 'ACTIVE',
        },
      });
      state.supplierProfiles.unshift(profile);
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify(profile),
      });
      return;
    }

    const supplierUpdateMatch = pathname.match(/\/purchasing\/suppliers\/([^/]+)$/);
    if (supplierUpdateMatch && method === 'PATCH') {
      const partyRefId = supplierUpdateMatch[1];
      const body = JSON.parse(request.postData() ?? '{}') as Record<string, unknown>;
      const profile = state.supplierProfiles.find((entry) => entry.partyRefId === partyRefId);
      if (profile) {
        Object.assign(profile, body, { updatedAt: nowIso() });
      }
      await route.fulfill({
        status: profile ? 200 : 404,
        contentType: 'application/json',
        body: JSON.stringify(profile ?? { message: 'Perfil de proveedor no encontrado.' }),
      });
      return;
    }

    const supplierStatusMatch = pathname.match(/\/purchasing\/suppliers\/([^/]+)\/status$/);
    if (supplierStatusMatch && method === 'POST') {
      const partyRefId = supplierStatusMatch[1];
      const body = JSON.parse(request.postData() ?? '{}') as Record<string, unknown>;
      const profile = state.supplierProfiles.find((entry) => entry.partyRefId === partyRefId);
      if (profile) {
        profile.status = body.status;
        profile.updatedAt = nowIso();
      }
      await route.fulfill({
        status: profile ? 200 : 404,
        contentType: 'application/json',
        body: JSON.stringify(profile ?? { message: 'Perfil de proveedor no encontrado.' }),
      });
      return;
    }

    const providerSummaryMatch = pathname.match(/\/purchasing\/providers\/([^/]+)\/summary$/);
    if (providerSummaryMatch && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          partyRefId: providerSummaryMatch[1],
          displayName: 'Proveedor Demo',
          primaryContact: 'Contacto operativo',
          phone: '3001234567',
          email: 'proveedor@demo.test',
          city: 'Bogotá',
          status: 'Activo',
        }),
      });
      return;
    }

    const approveMatch = pathname.match(/\/purchasing\/requests\/([^/]+)\/approve$/);
    if (approveMatch && method === 'POST') {
      const requestId = approveMatch[1];
      const body = JSON.parse(request.postData() ?? '{}') as Record<string, unknown>;
      const entry = state.purchaseRequests.find((item) => item.id === requestId);
      const actorId = resolveMockActorUserId(request, sessionRole);
      if (entry?.requestedByUserId === actorId) {
        return rejectWith(
          route,
          'El aprobador no puede ser el mismo usuario que solicitó la compra.',
        );
      }
      if (entry?.lastEditedByUserId === actorId) {
        return rejectWith(
          route,
          'El aprobador no puede ser el último usuario que editó la solicitud.',
        );
      }
      if (entry) {
        entry.status = 'APPROVED';
        entry.approvedByUserId = actorId;
        if (body.exceptionReason) {
          entry.exceptionReason = body.exceptionReason;
        }
        entry.updatedAt = nowIso();
      }
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify(entry ?? {}),
      });
      return;
    }

    const awardsMatch = pathname.match(/\/purchasing\/requests\/([^/]+)\/awards$/);
    if (awardsMatch && method === 'POST') {
      const requestId = awardsMatch[1];
      const body = JSON.parse(request.postData() ?? '{}') as {
        awards?: Array<Record<string, unknown>>;
      };
      const created = (body.awards ?? []).map((awardInput, index) => {
        const quote = state.supplierQuotes.find((item) => item.id === awardInput.supplierQuoteId);
        const quoteLine = ((quote?.lines as Array<Record<string, unknown>>) ?? []).find(
          (item) => item.purchaseRequestLineId === awardInput.purchaseRequestLineId,
        );
        const award = {
          id: `award-${state.purchaseAwards.length + index + 1}`,
          tenantId: 'tenant-inventory-001',
          purchaseRequestLineId: awardInput.purchaseRequestLineId,
          supplierQuoteId: awardInput.supplierQuoteId ?? null,
          awardedPartyRefId: awardInput.awardedPartyRefId,
          awardedQuantity: String(awardInput.awardedQuantity ?? '0'),
          unitCost: quoteLine?.unitCost ?? awardInput.unitCost ?? null,
          awardNotes: awardInput.awardNotes ?? null,
          createdAt: nowIso(),
          updatedAt: nowIso(),
        };
        state.purchaseAwards.push(award);
        const line = state.purchaseRequestLines.find(
          (entry) => entry.id === awardInput.purchaseRequestLineId,
        );
        if (line) {
          line.lineStatus = 'AWARDED';
          line.updatedAt = nowIso();
        }
        return award;
      });
      const requestEntry = state.purchaseRequests.find((item) => item.id === requestId);
      if (requestEntry) {
        requestEntry.updatedAt = nowIso();
      }
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify(created),
      });
      return;
    }

    const rejectMatch = pathname.match(/\/purchasing\/requests\/([^/]+)\/reject$/);
    if (rejectMatch && method === 'POST') {
      const requestId = rejectMatch[1];
      const body = JSON.parse(request.postData() ?? '{}') as { reason?: string };
      const entry = state.purchaseRequests.find((item) => item.id === requestId);
      if (!entry || !['PENDING_QUOTES', 'PENDING_APPROVAL'].includes(String(entry.status))) {
        await route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: JSON.stringify({
            statusCode: 400,
            message: 'La solicitud no está en un estado que permita rechazarla.',
          }),
        });
        return;
      }
      entry.status = 'REJECTED';
      entry.resolutionReason = body.reason ?? null;
      entry.resolvedByUserId = NOC_USER_ID;
      entry.updatedAt = nowIso();
      const activeRfq = getActiveRfqForRequest(state, requestId);
      if (activeRfq) {
        activeRfq.status = 'CANCELLED';
        activeRfq.closedAt = nowIso();
        activeRfq.closedByUserId = NOC_USER_ID;
        state.purchaseRfqInvitations.forEach((invitation) => {
          if (invitation.rfqId === activeRfq.id && invitation.status === 'INVITED') {
            invitation.status = 'CANCELLED';
          }
        });
      }
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify(entry),
      });
      return;
    }

    const cancelMatch = pathname.match(/\/purchasing\/requests\/([^/]+)\/cancel$/);
    if (cancelMatch && method === 'POST') {
      const requestId = cancelMatch[1];
      const body = JSON.parse(request.postData() ?? '{}') as { reason?: string };
      const entry = state.purchaseRequests.find((item) => item.id === requestId);
      if (!entry || ['REJECTED', 'CANCELLED', 'CONVERTED_TO_PO'].includes(String(entry.status))) {
        await route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: JSON.stringify({
            statusCode: 400,
            message: 'La solicitud no está en un estado que permita cancelarla.',
          }),
        });
        return;
      }
      entry.status = 'CANCELLED';
      entry.resolutionReason = body.reason ?? null;
      entry.resolvedByUserId = NOC_USER_ID;
      entry.updatedAt = nowIso();
      const activeRfq = getActiveRfqForRequest(state, requestId);
      if (activeRfq) {
        activeRfq.status = 'CANCELLED';
        activeRfq.closedAt = nowIso();
        activeRfq.closedByUserId = NOC_USER_ID;
        state.purchaseRfqInvitations.forEach((invitation) => {
          if (invitation.rfqId === activeRfq.id && invitation.status === 'INVITED') {
            invitation.status = 'CANCELLED';
          }
        });
      }
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify(entry),
      });
      return;
    }

    if (pathname.endsWith('/purchasing/orders') && method === 'POST') {
      // Usar `httpRequest` — no sombrear el `request` del route handler (TDZ con `const request` abajo).
      const httpRequest = route.request();
      const body = JSON.parse(httpRequest.postData() ?? '{}') as Record<string, unknown>;

      // Enforcement RF-PROV-08: una OC no puede emitirse a un proveedor BLOCKED/INACTIVE.
      const orderPartyRefs = [
        body.partyRefId,
        ...(((body.orders as Array<Record<string, unknown>> | undefined) ?? []).map(
          (entry) => entry.partyRefId,
        ) ?? []),
      ].filter((value): value is string => typeof value === 'string');
      const blockedOrderParty = orderPartyRefs.find((partyRefId) => {
        const profile = state.supplierProfiles.find((entry) => entry.partyRefId === partyRefId);
        return profile?.status === 'BLOCKED' || profile?.status === 'INACTIVE';
      });
      if (blockedOrderParty) {
        const profile = state.supplierProfiles.find(
          (entry) => entry.partyRefId === blockedOrderParty,
        );
        const label = profile?.status === 'BLOCKED' ? 'bloqueado' : 'inactivo';
        await route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: JSON.stringify({
            statusCode: 400,
            message: `El proveedor está ${label} y no puede usarse en nuevas operaciones de compra.`,
          }),
        });
        return;
      }

      const actorId = resolveMockActorUserId(request, sessionRole);
      const requestApproverId =
        state.purchaseRequests.find((entry) => entry.id === body.purchaseRequestId)
          ?.approvedByUserId ?? null;
      const batchOrders = (body.orders as Array<Record<string, unknown>> | undefined) ?? [];
      if (batchOrders.length > 0) {
        const created = batchOrders.map((orderInput, orderIndex) => {
          const lines = (orderInput.lines as Array<Record<string, unknown>> | undefined) ?? [];
          const status = initialPurchaseOrderStatus(
            state,
            body.purchaseRequestId,
            orderInput.partyRefId,
            lines,
          );
          const order = {
            id: `po-${state.purchaseOrders.length + orderIndex + 1}`,
            tenantId: 'tenant-inventory-001',
            orderNumber: `PO-${String(state.purchaseOrders.length + orderIndex + 1).padStart(4, '0')}`,
            purchaseRequestId: body.purchaseRequestId,
            partyRefId: orderInput.partyRefId,
            status,
            expectedDeliveryDate:
              orderInput.expectedDeliveryDate ?? body.expectedDeliveryDate ?? null,
            createdByUserId: actorId,
            approvedByUserId: status === 'APPROVED' ? requestApproverId : null,
            notes: orderInput.notes ?? body.notes ?? null,
            createdAt: nowIso(),
            updatedAt: nowIso(),
          };
          state.purchaseOrders.push(order);

          lines.forEach((line, lineIndex) => {
            state.purchaseOrderLines.push({
              id: `pol-${order.id}-${lineIndex + 1}`,
              tenantId: 'tenant-inventory-001',
              purchaseOrderId: order.id,
              itemId: line.itemId,
              purchaseRequestLineId: line.purchaseRequestLineId ?? null,
              quantity: String(line.quantity ?? '0'),
              unitCost: String(line.unitCost ?? '0'),
              receivedQuantity: '0',
              createdAt: nowIso(),
              updatedAt: nowIso(),
            });
          });

          return order;
        });

        const request = state.purchaseRequests.find((entry) => entry.id === body.purchaseRequestId);
        if (request) {
          request.status = 'CONVERTED_TO_PO';
          // Orden recien emitida (APPROVED): mercancia en transito.
          request.fulfillmentStatus = 'PENDING_RECEIPT';
          request.updatedAt = nowIso();
        }

        await route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify({ orders: created }),
        });
        return;
      }

      const lines = (body.lines as Array<Record<string, unknown>> | undefined) ?? [];
      const fromRequest = lines.every((line) => line.purchaseRequestLineId);
      // Sin adjudicación, el tope es lo solicitado menos lo ya ordenado.
      const exceeds = lines.some((line) => {
        const requested = state.purchaseRequestLines.find(
          (entry) => entry.id === line.purchaseRequestLineId,
        );
        const awarded = state.purchaseAwards.some(
          (award) => award.purchaseRequestLineId === line.purchaseRequestLineId,
        );
        return (
          requested !== undefined &&
          !awarded &&
          orderedForRequestLine(state, requested.id) + parseInventoryQty(line.quantity) >
            parseInventoryQty(requested.quantityRequested)
        );
      });
      if (exceeds) {
        return rejectWith(
          route,
          'La cantidad supera lo que falta por ordenar de este producto en la solicitud.',
        );
      }
      const status = initialPurchaseOrderStatus(
        state,
        body.purchaseRequestId,
        body.partyRefId,
        lines,
      );
      const order = {
        id: `po-${state.purchaseOrders.length + 1}`,
        tenantId: 'tenant-inventory-001',
        orderNumber: `PO-${String(state.purchaseOrders.length + 1).padStart(4, '0')}`,
        purchaseRequestId: body.purchaseRequestId,
        partyRefId: body.partyRefId,
        status,
        expectedDeliveryDate: body.expectedDeliveryDate ?? null,
        createdByUserId: actorId,
        approvedByUserId: status === 'APPROVED' ? requestApproverId : null,
        notes: body.notes ?? null,
        createdAt: nowIso(),
        updatedAt: nowIso(),
      };
      state.purchaseOrders.push(order);

      lines.forEach((line, index) => {
        state.purchaseOrderLines.push({
          id: `pol-${index + 1}`,
          tenantId: 'tenant-inventory-001',
          purchaseOrderId: order.id,
          itemId: line.itemId,
          purchaseRequestLineId: line.purchaseRequestLineId ?? null,
          quantity: String(line.quantity ?? '0'),
          unitCost: String(line.unitCost ?? '0'),
          receivedQuantity: '0',
          createdAt: nowIso(),
          updatedAt: nowIso(),
        });
      });

      // Las líneas manuales no atienden líneas de la solicitud: esta sigue como estaba.
      const purchaseRequest = state.purchaseRequests.find(
        (entry) => entry.id === body.purchaseRequestId,
      );
      if (purchaseRequest && fromRequest) {
        purchaseRequest.status = 'CONVERTED_TO_PO';
        // Orden recien emitida (APPROVED): mercancia en transito.
        purchaseRequest.fulfillmentStatus = 'PENDING_RECEIPT';
        purchaseRequest.updatedAt = nowIso();
      }

      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify(order),
      });
      return;
    }

    if (pathname.endsWith('/purchasing/orders') && method === 'GET') {
      const purchaseRequestId = url.searchParams.get('purchaseRequestId');
      const filtered = purchaseRequestId
        ? state.purchaseOrders.filter((order) => order.purchaseRequestId === purchaseRequestId)
        : state.purchaseOrders;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(filtered),
      });
      return;
    }

    const approveOrderMatch = pathname.match(/\/purchasing\/orders\/([^/]+)\/approve$/);
    if (approveOrderMatch && method === 'POST') {
      const order = state.purchaseOrders.find((entry) => entry.id === approveOrderMatch[1]);
      const actorId = resolveMockActorUserId(request, sessionRole);
      if (!order || order.status !== 'PENDING_APPROVAL') {
        return rejectWith(
          route,
          'La orden de compra debe estar en estado "Pendiente de aprobación" para ser aprobada.',
        );
      }
      if (order.createdByUserId === actorId) {
        return rejectWith(
          route,
          'El aprobador no puede ser el mismo usuario que creó la orden de compra.',
        );
      }
      order.status = 'APPROVED';
      order.approvedByUserId = actorId;
      order.updatedAt = nowIso();
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify(order),
      });
      return;
    }

    const orderDetailMatch = pathname.match(/\/purchasing\/orders\/([^/]+)$/);
    if (orderDetailMatch && method === 'GET') {
      const orderId = orderDetailMatch[1];
      const order = state.purchaseOrders.find((entry) => entry.id === orderId);
      const lines = state.purchaseOrderLines.filter((line) => line.purchaseOrderId === orderId);
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ...(order ?? {}), lines }),
      });
      return;
    }

    const receiptMatch = pathname.match(/\/purchasing\/orders\/([^/]+)\/receipts$/);
    if (receiptMatch && method === 'POST') {
      const orderId = receiptMatch[1];
      const receipt = {
        receipt: {
          id: 'gr-001',
          tenantId: 'tenant-inventory-001',
          receiptNumber: 'GR-000001',
          purchaseOrderId: orderId,
          status: 'COMPLETED',
          receivedAt: nowIso(),
          receivedByUserId: NOC_USER_ID,
          notes: null,
          createdAt: nowIso(),
          updatedAt: nowIso(),
        },
        movement: {
          id: 'mov-001',
          tenantId: 'tenant-inventory-001',
          movementNumber: 'MOV-000001',
          origin: 'PURCHASE_RECEIPT',
          originContext: 'purchasing.receipt',
          originRefId: 'gr-001',
          idempotencyKey: 'receipt-001',
          notes: null,
          actorUserId: NOC_USER_ID,
          reversedByMovementId: null,
          isReversal: false,
          createdAt: nowIso(),
          updatedAt: nowIso(),
        },
        lines: [],
      };

      state.purchaseOrderLines.forEach((line) => {
        if (line.purchaseOrderId === orderId) {
          line.receivedQuantity = line.quantity;
        }
      });

      // Recepcion completa: la orden queda FULLY_RECEIVED y la solicitud pasa a
      // RECEIVED en el eje de abastecimiento. El `status` administrativo sigue
      // en CONVERTED_TO_PO —el API real tampoco lo mueve— y por eso el listado
      // depende de `fulfillmentStatus` para no mostrar como pendiente algo ya
      // recibido.
      const receivedOrder = state.purchaseOrders.find((entry) => entry.id === orderId);
      if (receivedOrder) {
        receivedOrder.status = 'FULLY_RECEIVED';
        const receivedRequest = state.purchaseRequests.find(
          (entry) => entry.id === receivedOrder.purchaseRequestId,
        );
        if (receivedRequest) {
          receivedRequest.fulfillmentStatus = 'RECEIVED';
          receivedRequest.updatedAt = nowIso();
        }
      }

      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify(receipt),
      });
      return;
    }

    if (pathname.endsWith('/inventory/transfers') && method === 'POST') {
      const body = JSON.parse(request.postData() ?? '{}') as Record<string, unknown>;
      const itemId = String(body.itemId ?? '');
      const sourceLocationId = String(body.sourceLocationId ?? '');
      const destinationLocationId = String(body.destinationLocationId ?? '');
      const quantity = parseInventoryQty(body.quantity ?? '0');
      const condition = String(body.condition ?? 'NEW');
      const conflict =
        'Este traslado ya se registró como MOV-000010 con otros datos. Ciérralo y revisa el Kardex antes de registrar otro.';
      if (await answerRegistered(route, state, body, conflict)) return;

      if (!itemId || !sourceLocationId || !destinationLocationId || quantity <= 0) {
        await route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: JSON.stringify({ message: 'Datos de transferencia incompletos.' }),
        });
        return;
      }

      const moved = body.serialNumber ? findBySerial(state, body.serialNumber) : undefined;
      if (body.serialNumber && !moved) {
        return rejectWith(route, SERIAL_NOT_FOUND_MESSAGE, 404);
      }
      const rejection = serialRejection(state, itemId, {
        serial: body.serialNumber,
        record: moved,
      });
      if (rejection) return rejectWith(route, rejection);
      if (moved?.currentStatus === 'INSTALLED_COMODATO') {
        return rejectWith(
          route,
          'Este equipo está instalado en un cliente. Registra su devolución en Movimientos.',
        );
      }
      const reserved = reservedRejection(state, moved?.id);
      if (reserved) return rejectWith(route, reserved);

      const short = stockRejection(state, itemId, sourceLocationId, quantity, condition);
      if (short) return rejectWith(route, short);
      if (moved && moved.currentLocationId !== sourceLocationId) {
        return rejectWith(route, 'El activo serializado no está disponible en la bodega origen.');
      }

      const parts = allocateLots(
        state,
        itemId,
        sourceLocationId,
        condition,
        quantity,
        moved ? (moved.lotId ?? null) : undefined,
      );
      for (const part of parts) {
        addOnHand(state, itemId, sourceLocationId, part.lotId, condition, -part.quantity);
        addOnHand(state, itemId, destinationLocationId, part.lotId, condition, part.quantity);
      }
      if (moved) moved.currentLocationId = destinationLocationId;
      state.transferCount += 1;

      const result = {
        movement: {
          id: 'mov-transfer',
          movementNumber: 'MOV-000010',
          origin: 'TRANSFER',
        },
        lines: parts.flatMap((part) => [
          { lotId: part.lotId, locationId: sourceLocationId, quantity: String(-part.quantity) },
          { lotId: part.lotId, locationId: destinationLocationId, quantity: String(part.quantity) },
        ]),
      };
      await registerAndAnswer(
        route,
        state,
        body,
        'transfer',
        { ...result, created: true },
        { ...result, created: false },
        ['condition'],
      );
      return;
    }

    if (pathname.endsWith('/inventory/movements/sale') && method === 'POST') {
      const body = request.postDataJSON() as Record<string, unknown>;
      const conflict =
        'Esta venta ya se registró como MOV-000021 con otros datos. Revisa el Kardex antes de registrar otra.';
      if (await answerRegistered(route, state, body, conflict)) return;

      const sold = body.serialNumber ? findBySerial(state, body.serialNumber) : undefined;
      if (body.serialNumber && !sold) return rejectWith(route, SERIAL_NOT_FOUND_MESSAGE, 404);
      const rejection =
        serialRejection(state, body.itemId, { serial: body.serialNumber, record: sold }) ??
        reservedRejection(state, sold?.id) ??
        locationRejection(sold, body.locationId) ??
        stockRejection(
          state,
          String(body.itemId),
          String(body.locationId),
          body.serialNumber ? 1 : parseInventoryQty(body.quantity),
        );
      if (rejection) return rejectWith(route, rejection);

      moveOnHand(
        state,
        String(body.itemId),
        String(body.locationId),
        -(body.serialNumber ? 1 : parseInventoryQty(body.quantity)),
        sold ? (sold.lotId ?? null) : undefined,
      );
      state.saleCount += 1;
      const movementNumber = `MOV-${String(20 + state.saleCount).padStart(6, '0')}`;
      const result = {
        movement: { id: `mov-sale-${state.saleCount}`, movementNumber, origin: 'SALE' },
        lines: [],
      };
      await registerAndAnswer(
        route,
        state,
        body,
        'sale',
        { ...result, created: true },
        { ...result, created: false },
      );
      return;
    }

    if (pathname.endsWith('/inventory/returns') && method === 'POST') {
      const body = request.postDataJSON() as Record<string, unknown>;
      const conflict =
        'Esta devolución ya se registró como MOV-000011 con otros datos. Revisa el Kardex antes de registrar otra.';
      if (await answerRegistered(route, state, body, conflict)) return;

      const hasSerial = Boolean(body.serialNumber);
      const trackingMode = state.catalogItems.find(
        (entry) => entry.id === body.itemId,
      )?.trackingMode;
      if (!hasSerial && (trackingMode === 'SERIALIZED' || trackingMode === 'FIXED_ASSET')) {
        await route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: JSON.stringify({
            message:
              'Este producto se controla por serial. Indica el serial del equipo que devuelves.',
          }),
        });
        return;
      }
      if (hasSerial && !body.targetStatus) {
        await route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: JSON.stringify({ message: 'Indica el estado de llegada del equipo con serial.' }),
        });
        return;
      }
      const asset = hasSerial ? findBySerial(state, body.serialNumber) : undefined;
      if (hasSerial && !asset) return rejectWith(route, SERIAL_NOT_FOUND_MESSAGE, 404);
      if (asset && asset.inventoryItemId !== body.itemId) {
        return rejectWith(route, 'El serial indicado no corresponde al ítem seleccionado.');
      }
      const staysInTransit = hasSerial && body.targetStatus === 'IN_TRANSIT';
      const locationAfter = staysInTransit ? null : String(body.destinationLocationId);
      if (
        asset &&
        asset.currentStatus === body.targetStatus &&
        asset.currentLocationId === locationAfter
      ) {
        await route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: JSON.stringify({
            message:
              'Este equipo ya figura devuelto. Revisa el Kardex antes de registrar otra devolución.',
          }),
        });
        return;
      }

      // El retiro a tránsito ya descontó el origen: la recepción solo suma en el destino y no
      // comprueba dónde estaba el equipo ni qué hay en el origen.
      const receivesFromTransit = asset?.currentStatus === 'IN_TRANSIT';
      const itemId = String(body.itemId);
      const moved = hasSerial ? 1 : parseInventoryQty(body.quantity);
      if (!receivesFromTransit) {
        const rejection =
          locationRejection(asset, body.sourceLocationId) ??
          stockRejection(state, itemId, String(body.sourceLocationId), moved);
        if (rejection) return rejectWith(route, rejection);
      }
      // En tránsito no hay línea de destino, y la recepción no guarda el origen.
      const ignored = [
        ...(staysInTransit ? ['destinationLocationId'] : []),
        ...(receivesFromTransit ? ['sourceLocationId'] : []),
      ];
      if (!receivesFromTransit) {
        moveOnHand(
          state,
          itemId,
          String(body.sourceLocationId),
          -moved,
          asset ? (asset.lotId ?? null) : undefined,
        );
      }
      if (locationAfter) {
        moveOnHand(state, itemId, locationAfter, moved);
      }
      if (asset) {
        closeOpenLoanForAssetMock(state, String(asset.id));
        asset.currentStatus = body.targetStatus;
        asset.currentLocationId = locationAfter;
        asset.subscriberRefId = null;
        asset.contractRefId = null;
        asset.updatedAt = nowIso();
      }

      state.returnCount += 1;
      const movementNumber = `MOV-${String(10 + state.returnCount).padStart(6, '0')}`;
      const result = {
        movement: { id: `mov-return-${state.returnCount}`, movementNumber, origin: 'RETURN' },
        lines: [],
      };
      await registerAndAnswer(
        route,
        state,
        body,
        'return',
        { ...result, created: true },
        { ...result, created: false },
        ignored,
      );
      return;
    }

    if (pathname.endsWith('/inventory/write-offs') && method === 'GET') {
      const status = url.searchParams.get('status');
      const itemId = url.searchParams.get('itemId');
      const serializedAssetId = url.searchParams.get('serializedAssetId');
      const reason = url.searchParams.get('reason');
      let rows = [...state.writeOffs];

      if (status) {
        rows = rows.filter((entry) => entry.status === status);
      }
      if (itemId) {
        rows = rows.filter((entry) => entry.itemId === itemId);
      }
      if (serializedAssetId) {
        rows = rows.filter((entry) => entry.serializedAssetId === serializedAssetId);
      }
      if (reason) {
        rows = rows.filter((entry) => entry.reason === reason);
      }

      const page = Number(url.searchParams.get('page') || '1');
      const limit = Number(url.searchParams.get('limit') || '20');
      if (!(page >= 1 && limit >= 1 && limit <= 100)) {
        return rejectWith(route, 'Los datos enviados no cumplen con las reglas de validación.');
      }
      const slice = rows.slice((page - 1) * limit, page * limit);

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: slice.map((entry) => mapWriteOffRecord(state, entry)),
          meta: {
            total: rows.length,
            totalIsEstimate: false,
            page,
            limit,
            totalPages: Math.ceil(rows.length / limit),
            hasMore: page * limit < rows.length,
            nextCursor: null,
            mode: 'page',
            capabilities: { randomAccess: false, sortableFields: [] },
            sort: null,
          },
        }),
      });
      return;
    }

    if (pathname.endsWith('/inventory/write-offs') && method === 'POST') {
      const body = request.postDataJSON() as {
        serializedAssetId?: string | null;
        itemId?: string | null;
        locationId?: string | null;
        quantity?: number;
        reason?: string;
        notes?: string | null;
        idempotencyKey?: string | null;
      };
      const lostInTransit =
        ['LOST', 'STOLEN'].includes(String(body.reason)) &&
        state.serializedAssets.some(
          (entry) => entry.id === body.serializedAssetId && entry.currentStatus === 'IN_TRANSIT',
        );
      if (!body.locationId && !lostInTransit) {
        return rejectWith(route, 'La solicitud de baja requiere bodega origen.');
      }
      const registered = findWriteOffByKey(state, body.idempotencyKey);
      if (registered) {
        if (!isSameWriteOff(registered, body)) {
          return rejectWith(
            route,
            'Esta baja ya se registró con otros datos. Ciérrala y revisa la lista de Bajas antes de solicitar otra.',
            409,
          );
        }
        await route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify(mapWriteOffRecord(state, registered)),
        });
        return;
      }
      const written = state.serializedAssets.find((entry) => entry.id === body.serializedAssetId);
      // Solo con el equipo, el producto es el del equipo.
      body.itemId ??= (written?.inventoryItemId as string | undefined) ?? null;
      const rejection = writeOffRejection(state, {
        itemId: body.itemId,
        serializedAssetId: body.serializedAssetId,
        locationId: body.locationId,
        quantity: body.serializedAssetId ? 1 : (body.quantity ?? 1),
        reason: body.reason ?? 'DAMAGED',
      });
      if (rejection) return rejectWith(route, rejection);

      const actorId = resolveMockActorUserId(request, sessionRole);
      const writeOffId = `wo-${String(state.writeOffs.length + 1).padStart(3, '0')}`;
      const writeOff = {
        id: writeOffId,
        tenantId: 'tenant-inventory-001',
        serializedAssetId: body.serializedAssetId ?? null,
        itemId: body.itemId ?? null,
        locationId: body.locationId ?? null,
        quantity: String(body.quantity ?? 1),
        reason: body.reason ?? 'DAMAGED',
        status: 'PENDING_APPROVAL',
        requestedByUserId: actorId,
        approvedByUserId: null,
        approvedAt: null,
        rejectedByUserId: null,
        rejectedAt: null,
        rejectionNotes: null,
        stockMovementId: null,
        notes: body.notes ?? null,
        idempotencyKey: body.idempotencyKey ?? null,
        createdAt: nowIso(),
        updatedAt: nowIso(),
      };

      state.writeOffs.push(writeOff);
      if (state.dropNextResponse === 'writeOff') {
        state.dropNextResponse = null;
        await route.abort('connectionreset');
        return;
      }
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify(mapWriteOffRecord(state, writeOff)),
      });
      return;
    }

    const writeOffIdMatch = pathname.match(/\/inventory\/write-offs\/([^/]+)$/);
    if (writeOffIdMatch && method === 'GET') {
      const writeOff = state.writeOffs.find((entry) => entry.id === writeOffIdMatch[1]);
      if (!writeOff) {
        await route.fulfill({ status: 404, body: JSON.stringify({ message: 'Not found' }) });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(mapWriteOffRecord(state, writeOff)),
      });
      return;
    }

    const writeOffApproveMatch = pathname.match(/\/inventory\/write-offs\/([^/]+)\/approve$/);
    if (writeOffApproveMatch && method === 'POST') {
      const writeOff = state.writeOffs.find((entry) => entry.id === writeOffApproveMatch[1]);
      if (!writeOff) {
        await route.fulfill({ status: 404, body: JSON.stringify({ message: 'Not found' }) });
        return;
      }

      const actorId = resolveMockActorUserId(request, sessionRole);

      if (writeOff.status === 'COMPLETED') {
        const movement = state.movements.find((entry) => entry.id === writeOff.stockMovementId);
        await route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify({
            writeOff: mapWriteOffRecord(state, writeOff),
            movementResult: {
              movement: movement ?? { id: writeOff.stockMovementId, movementNumber: 'MOV-000000' },
              lines: [],
            },
          }),
        });
        return;
      }

      if (writeOff.status !== 'PENDING_APPROVAL') {
        await route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: JSON.stringify({ message: 'La solicitud no está pendiente de aprobación.' }),
        });
        return;
      }

      if (writeOff.requestedByUserId === actorId) {
        await route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: JSON.stringify({
            message: 'El aprobador debe ser distinto del solicitante.',
          }),
        });
        return;
      }

      const approved = parseInventoryQty(writeOff.quantity ?? '1');
      const rejection =
        writeOffRejection(state, {
          itemId: writeOff.itemId,
          serializedAssetId: writeOff.serializedAssetId,
          locationId: writeOff.locationId,
          quantity: approved,
          reason: writeOff.reason,
        }) ??
        (writeOff.locationId
          ? stockRejection(state, String(writeOff.itemId), String(writeOff.locationId), approved)
          : null);
      if (rejection) return rejectWith(route, rejection);

      const writtenAsset = state.serializedAssets.find(
        (entry) => entry.id === writeOff.serializedAssetId,
      );
      // En tránsito el origen ya se descontó al retirarlo: la baja no mueve saldo.
      if (writeOff.locationId) {
        moveOnHand(
          state,
          String(writeOff.itemId),
          String(writeOff.locationId),
          -approved,
          writtenAsset ? (writtenAsset.lotId ?? null) : undefined,
        );
      }
      if (writtenAsset) {
        writtenAsset.currentStatus = ['LOST', 'STOLEN'].includes(String(writeOff.reason))
          ? 'LOST'
          : 'WRITTEN_OFF';
        writtenAsset.currentLocationId = null;
      }

      const movementId = `mov-wo-${state.movements.length + 1}`;
      const movementNumber = `MOV-${String(200 + state.movements.length).padStart(6, '0')}`;
      state.movements.push({
        id: movementId,
        movementNumber,
        origin: 'WRITE_OFF',
        originContext: 'inventory.write-off',
        originRefId: writeOff.serializedAssetId ?? writeOff.itemId,
        adjustmentReason: null,
        notes: writeOff.notes,
        actorUserId: actorId,
        isReversal: false,
        createdAt: nowIso(),
        lines: writeOff.locationId
          ? []
          : [
              {
                id: `${movementId}-1`,
                itemId: writeOff.itemId,
                itemSku: state.catalogItems.find((entry) => entry.id === writeOff.itemId)?.sku,
                locationId: LOC_MAIN,
                locationName: 'Bodega principal',
                serializedAssetId: writeOff.serializedAssetId,
                quantity: '0.00',
              },
            ],
      });

      writeOff.status = 'COMPLETED';
      writeOff.approvedByUserId = actorId;
      writeOff.approvedAt = nowIso();
      writeOff.stockMovementId = movementId;
      writeOff.updatedAt = nowIso();

      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({
          writeOff: mapWriteOffRecord(state, writeOff),
          movementResult: {
            movement: { id: movementId, movementNumber },
            lines: [],
          },
        }),
      });
      return;
    }

    const writeOffRejectMatch = pathname.match(/\/inventory\/write-offs\/([^/]+)\/reject$/);
    if (writeOffRejectMatch && method === 'POST') {
      const writeOff = state.writeOffs.find((entry) => entry.id === writeOffRejectMatch[1]);
      if (!writeOff) {
        await route.fulfill({ status: 404, body: JSON.stringify({ message: 'Not found' }) });
        return;
      }

      const actorId = resolveMockActorUserId(request, sessionRole);
      if (writeOff.requestedByUserId === actorId) {
        await route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: JSON.stringify({
            message: 'El aprobador debe ser distinto del solicitante.',
          }),
        });
        return;
      }

      const body = request.postDataJSON() as { notes?: string | null };
      writeOff.status = 'REJECTED';
      writeOff.rejectedByUserId = actorId;
      writeOff.rejectedAt = nowIso();
      writeOff.rejectionNotes = body.notes ?? null;
      writeOff.updatedAt = nowIso();

      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify(mapWriteOffRecord(state, writeOff)),
      });
      return;
    }

    if (pathname.endsWith('/inventory/counts/summary') && method === 'GET') {
      // «En conteo» incluye los abiertos, como en el servidor.
      const by = (...statuses: string[]) =>
        state.stockCounts.filter((entry) => statuses.includes(entry.status)).length;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          COUNTING: by('COUNTING', 'OPEN'),
          CLOSED: by('CLOSED'),
          CANCELLED: by('CANCELLED'),
          total: state.stockCounts.length,
        }),
      });
      return;
    }

    if (pathname.endsWith('/inventory/counts') && method === 'GET') {
      const status = url.searchParams.get('status');
      const locationId = url.searchParams.get('locationId');
      const rows = state.stockCounts.filter((entry) => {
        // `status=COUNTING` incluye los abiertos, como el servidor.
        const statuses = status === 'COUNTING' ? ['COUNTING', 'OPEN'] : [status];
        if (status && !statuses.includes(entry.status)) {
          return false;
        }
        if (locationId && entry.locationId !== locationId) {
          return false;
        }
        return true;
      });
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: rows,
          meta: { nextCursor: null, total: rows.length },
        }),
      });
      return;
    }

    if (pathname.endsWith('/inventory/counts') && method === 'POST') {
      const body = request.postDataJSON() as {
        locationId: string;
        categoryId?: string | null;
        notes?: string | null;
      };
      const countId = `cnt-${String(state.stockCounts.length + 1).padStart(3, '0')}`;
      const countNumber = `CNT-${String(state.stockCounts.length + 1).padStart(6, '0')}`;
      const consumableIds = new Set(
        state.catalogItems
          .filter((item) => {
            if (item.trackingMode !== 'CONSUMABLE') {
              return false;
            }
            if (body.categoryId && item.categoryId !== body.categoryId) {
              return false;
            }
            return true;
          })
          .map((item) => String(item.id)),
      );

      const lines: Array<Record<string, unknown>> = [];
      for (const balance of state.balances) {
        if (balance.locationId !== body.locationId) {
          continue;
        }
        if (!consumableIds.has(String(balance.itemId))) {
          continue;
        }
        const onHand = Number.parseFloat(String(balance.quantityOnHand ?? '0'));
        if (onHand === 0) {
          continue;
        }
        lines.push({
          id: `${countId}-line-${lines.length + 1}`,
          tenantId: 'tenant-inventory-001',
          countId,
          itemId: balance.itemId,
          lotId: balance.lotId ?? null,
          condition: balance.condition ?? 'NEW',
          expectedQty: onHand.toFixed(2),
          countedQty: null,
          createdAt: nowIso(),
        });
      }

      const count = {
        id: countId,
        tenantId: 'tenant-inventory-001',
        countNumber,
        status: 'COUNTING',
        locationId: body.locationId,
        categoryId: body.categoryId ?? null,
        notes: body.notes ?? null,
        createdByUserId: NOC_USER_ID,
        closedByUserId: null,
        closedAt: null,
        stockMovementId: null,
        createdAt: nowIso(),
        updatedAt: nowIso(),
      };
      state.stockCounts.unshift(count);
      state.stockCountLines.push(...lines);

      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify(mapStockCountDetail(state, countId)),
      });
      return;
    }

    const countActionMatch = pathname.match(/\/inventory\/counts\/([^/]+)\/(close|cancel)$/);
    if (countActionMatch && method === 'POST') {
      const countId = countActionMatch[1]!;
      const action = countActionMatch[2]!;
      const count = state.stockCounts.find((entry) => entry.id === countId);
      if (!count) {
        await route.fulfill({ status: 404, body: JSON.stringify({ message: 'Not found' }) });
        return;
      }

      if (action === 'close') {
        if (sessionRole !== 'ADMIN') {
          await route.fulfill({
            status: 403,
            contentType: 'application/json',
            body: JSON.stringify({ message: 'Forbidden' }),
          });
          return;
        }

        count.status = 'CLOSED';
        count.closedByUserId = NOC_USER_ID;
        count.closedAt = nowIso();
        count.updatedAt = nowIso();
        count.stockMovementId = `mov-count-${countId}`;
        state.adjustmentCount += 1;
        state.movements.unshift({
          id: String(count.stockMovementId),
          movementNumber: `MOV-${String(100 + state.adjustmentCount).padStart(6, '0')}`,
          origin: 'ADJUSTMENT',
          originContext: 'inventory.cycle-count',
          originRefId: countId,
          adjustmentReason: 'CYCLE_COUNT',
          notes: `Cierre conteo ${String(count.countNumber)}`,
          actorUserId: NOC_USER_ID,
          isReversal: false,
          createdAt: nowIso(),
          lines: [],
        });

        await route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify(mapStockCountDetail(state, countId)),
        });
        return;
      }

      count.status = 'CANCELLED';
      count.updatedAt = nowIso();
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify(count),
      });
      return;
    }

    const countIdMatch = pathname.match(/\/inventory\/counts\/([^/]+)$/);
    if (countIdMatch && method === 'GET') {
      const detail = mapStockCountDetail(state, countIdMatch[1]!);
      if (!detail) {
        await route.fulfill({ status: 404, body: JSON.stringify({ message: 'Not found' }) });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(detail),
      });
      return;
    }

    if (countIdMatch && method === 'PATCH') {
      const countId = countIdMatch[1]!;
      const count = state.stockCounts.find((entry) => entry.id === countId);
      if (!count || count.status === 'CLOSED' || count.status === 'CANCELLED') {
        await route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: JSON.stringify({ message: 'El conteo no admite cambios.' }),
        });
        return;
      }

      const body = request.postDataJSON() as {
        lines: Array<{ id?: string; countedQty: number | null }>;
      };
      for (const lineInput of body.lines ?? []) {
        const line = state.stockCountLines.find(
          (entry) => entry.id === lineInput.id && entry.countId === countId,
        );
        if (line) {
          // `null` es «sin contar»: convertirlo en 0 ajustaría la existencia a cero al cerrar.
          line.countedQty =
            lineInput.countedQty == null ? null : Number(lineInput.countedQty).toFixed(2);
        }
      }
      count.updatedAt = nowIso();

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(mapStockCountDetail(state, countId)),
      });
      return;
    }

    await route.fulfill({
      status: 404,
      contentType: 'application/json',
      body: JSON.stringify({ code: 'E2E_UNMOCKED', message: route.request().url() }),
    });
  });
  await mockCompanyZone(page);
}

test.describe('Portal Inventario / SCM', () => {
  test.beforeEach(async ({ page }) => {
    const state = createInventoryMockState();
    await setupInventoryMocks(page, state);
    await seedPortalSession(page);
    (page as unknown as { inventoryMockState: InventoryMockState }).inventoryMockState = state;
  });

  test('crea producto comprable en catalogo y lo usa en solicitud de compra', async ({ page }) => {
    const state = (page as unknown as { inventoryMockState: InventoryMockState })
      .inventoryMockState;

    await page.goto('/dashboard/inventory');
    const main = page.locator('main');

    await main.getByRole('button', { name: 'Catálogo' }).click();
    await main.getByRole('tab', { name: 'Productos' }).click();
    await expect(main.getByText('Catálogo de productos')).toBeVisible();

    await main.getByRole('button', { name: 'Nuevo producto' }).click();
    const drawer = page.getByRole('dialog');
    await drawer.getByLabel('Nombre').fill('Patch cord 24m');
    // Las categorías llegan al activar «Catálogo»: sin la categoría por defecto el drawer
    // rechaza el envío (CI 45021428513).
    await expect(drawer.getByRole('combobox', { name: 'Categoría' })).toContainText('CPE');
    // Tres fases separadas para que el fallo diga cuál: alta, cierre del drawer y lista.
    const created = page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' &&
        new URL(response.url()).pathname.endsWith('/inventory/items'),
    );
    await drawer.getByRole('button', { name: 'Crear producto' }).click();
    expect((await created).status(), 'alta: POST /inventory/items').toBe(201);
    await expect(drawer, 'cierre del drawer tras el alta').toBeHidden();

    await expect(
      main.getByText('Patch cord 24m').first(),
      'lista: el catálogo muestra el producto creado',
    ).toBeVisible();

    await openPurchaseComposer(main);
    await addCatalogProductToDraft(page, main, 'Patch cord', /Patch cord 24m/i);
    await main.getByLabel('Título').fill('Compra patch cord');
    const requestingArea = main.getByRole('textbox', {
      name: 'Área solicitante',
      exact: true,
    });
    await requestingArea.fill('Operaciones');
    await expect(requestingArea).toHaveValue('Operaciones');
    await expect(main.getByRole('textbox', { name: /Cantidad .*Patch cord 24m/ })).toHaveValue('1');
    await revealOptionalJustification(main);
    await main
      .getByLabel('Justificación')
      .fill('Reposición de patch cords para cuadrillas de campo');
    await main.getByRole('button', { name: 'Crear solicitud' }).click();

    await expect(main.getByText('PR-0002').filter({ visible: true })).toBeVisible();
    expect(state.catalogItems.some((item) => item.name === 'Patch cord 24m')).toBe(true);
  });

  test('crea categoria, producto y lo usa en solicitud de compra', async ({ page }) => {
    const state = (page as unknown as { inventoryMockState: InventoryMockState })
      .inventoryMockState;

    await page.goto('/dashboard/inventory');
    const main = page.locator('main');
    await expect(main.getByRole('heading', { name: 'Inventario' })).toBeVisible();

    await main.getByRole('button', { name: 'Catálogo' }).click();
    await main.getByRole('tab', { name: 'Categorías' }).click();
    await main.getByRole('button', { name: 'Nueva categoría' }).click();

    const categoryDrawer = page.getByRole('dialog');
    await categoryDrawer.getByLabel('Nombre').fill('Fibra óptica');
    await categoryDrawer.getByLabel('Prefijo de código').fill('FIB');
    await categoryDrawer.getByRole('button', { name: 'Crear categoría' }).click();

    await expect(main.getByText('Fibra óptica').filter({ visible: true })).toBeVisible();

    const createdCategory = state.categories.find((category) => category.name === 'Fibra óptica');
    expect(createdCategory).toBeDefined();

    await main.getByRole('tab', { name: 'Productos' }).click();
    await main.getByRole('button', { name: 'Nuevo producto' }).click();

    const productDrawer = page.getByRole('dialog');
    await selectComboboxOption(
      page,
      productDrawer.getByRole('combobox', { name: 'Categoría' }),
      'Fibra óptica',
    );
    const productName = productDrawer.getByLabel('Nombre');
    await productName.fill('Cable fibra 12 hilos');
    await expect(productName).toHaveValue('Cable fibra 12 hilos');
    await productDrawer.getByRole('button', { name: 'Crear producto' }).click();

    await expect(main.getByText('Cable fibra 12 hilos').first()).toBeVisible();

    await openPurchaseComposer(main);
    await addCatalogProductToDraft(page, main, 'Cable fibra', /Cable fibra 12 hilos/i);
    await main.getByLabel('Título').fill('Compra fibra proyecto norte');
    await main.getByLabel('Área solicitante').fill('Ingeniería');
    await revealOptionalJustification(main);
    await main
      .getByLabel('Justificación')
      .fill('Material de fibra para ampliación de red troncal en zona norte');
    await main.getByRole('button', { name: 'Crear solicitud' }).click();

    await expect(main.getByText('PR-0002').filter({ visible: true })).toBeVisible();
    expect(state.catalogItems.some((item) => item.name === 'Cable fibra 12 hilos')).toBe(true);
    expect(
      state.catalogItems.find((item) => item.name === 'Cable fibra 12 hilos')?.categoryName,
    ).toBe('Fibra óptica');
  });

  test('muestra workspace de compras y permite crear solicitud con líneas', async ({ page }) => {
    await page.goto('/dashboard/inventory');

    const main = page.locator('main');
    await expect(main.getByRole('heading', { name: 'Inventario', level: 1 })).toBeVisible();
    await expect(main.getByRole('button', { name: 'Vista general' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(main.getByText('Catálogo de productos')).toHaveCount(0);
    await expect(
      main.getByRole('group', { name: 'Indicadores del inventario' }).getByText('De 2 productos'),
    ).toBeVisible();

    await main.getByRole('button', { name: 'Compras' }).click();
    await expect(
      main
        .getByRole('group', { name: 'Indicadores de compras' })
        .getByRole('button', { name: /Por cotizar/ }),
    ).toBeVisible();

    await main.getByRole('button', { name: 'Nueva solicitud' }).click();
    await addCatalogProductToDraft(page, main, 'ONT', /ONT-HG8245 - ONT Huawei HG8245/i);
    await main.getByLabel('Título').fill('Compra ONT marzo');
    await main.getByLabel('Área solicitante').fill('Operaciones');
    await revealOptionalJustification(main);
    await main
      .getByLabel('Justificación')
      .fill('Reposición programada por consumo de campo en zona norte');
    await main.getByRole('button', { name: 'Crear solicitud' }).click();

    await expect(main.getByText('PR-0002').filter({ visible: true })).toBeVisible();
  });

  // Defecto P1 de Compras: la rejilla de «Datos de la solicitud» se partía por la ventana y no por su columna.
  for (const zoom of [1, 1.5]) {
    test(`Nueva solicitud a 1280 px con el menú abierto y texto al ${zoom * 100} %: los campos se leen y no entran en el resumen ni entre sí`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.addInitScript((px) => {
        document.addEventListener('DOMContentLoaded', () => {
          document.documentElement.style.fontSize = `${px}px`;
        });
      }, 16 * zoom);
      await page.goto('/dashboard/inventory');
      const main = page.locator('main');
      await expect(main.getByRole('heading', { name: 'Inventario', level: 1 })).toBeVisible();
      await openPurchaseComposer(main);

      const campos = [
        ['Título', '#purchase-title'],
        ['Tipo de compra', '#purchase-type'],
        ['Prioridad', '#purchase-priority'],
        ['Área solicitante', '#purchase-area'],
        ['Fecha requerida', '#purchase-needed-by'],
      ];
      const cajas = (
        await Promise.all(campos.map(([, s]) => main.locator(s!).boundingBox()))
      ).filter((c) => c !== null);
      const resumen = await main
        .getByRole('complementary', { name: 'Resumen de la solicitud' })
        .boundingBox();
      const fecha = await main
        .locator('#purchase-needed-by')
        .getByText('Seleccionar fecha')
        .boundingBox();
      if (cajas.length !== campos.length || !resumen || !fecha) throw new Error('Falta una caja');

      // 140 px ≈ 12 caracteres de 14 px más 24 px de relleno, y crece con el texto; el defecto dejaba 56 px.
      const problems: string[] = [];
      cajas.forEach((a, i) => {
        const nombre = campos[i]![0];
        if (a.width < 140 * zoom)
          problems.push(`«${nombre}» mide ${Math.round(a.width)} px: no se lee`);
        if (a.x + a.width > resumen.x) {
          problems.push(
            `«${nombre}» termina en x=${Math.round(a.x + a.width)} y el resumen empieza en x=${Math.round(resumen.x)}`,
          );
        }
        for (const [j, b] of cajas.entries()) {
          const dx = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
          const dy = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
          if (j > i && dx > 1 && dy > 1)
            problems.push(`«${nombre}» y «${campos[j]![0]}» se solapan`);
        }
      });
      const campoFecha = cajas[4]!;
      if (fecha.x + fecha.width > campoFecha.x + campoFecha.width + 1) {
        problems.push('El texto de «Fecha requerida» sale de su campo');
      }
      expect(problems).toEqual([]);
    });
  }

  test('navega entre pestañas de bodegas y activos', async ({ page }) => {
    await page.goto('/dashboard/inventory');
    const main = page.locator('main');

    await main.getByRole('button', { name: 'Bodegas' }).click();
    await expect(main.getByText('BOD-01').first()).toBeVisible();

    await main.getByRole('button', { name: 'Salidas' }).click();
    await expect(main.getByRole('heading', { name: 'Salidas', exact: true })).toBeVisible();

    await main.getByRole('button', { name: 'Activos', exact: true }).click();
    await expect(main.getByText('SN-001').first()).toBeVisible();
    await expect(main.getByRole('cell', { name: 'Disponible' }).first()).toBeVisible();
  });

  test('abre ficha 360 del activo con timeline y origen de compra', async ({ page }) => {
    await page.goto('/dashboard/inventory');
    const main = page.locator('main');

    await main.getByRole('button', { name: 'Activos', exact: true }).click();
    await main.getByRole('button', { name: 'Ver detalle' }).click();

    const drawer = page.getByTestId('serialized-asset-detail-drawer');
    await expect(drawer.getByRole('heading', { name: 'Ficha 360 del activo' })).toBeVisible();
    await expect(drawer.getByTestId('asset-detail-section-purchase-origin')).toContainText(
      'OC-0001',
    );
    await expect(drawer.getByTestId('asset-detail-section-purchase-origin')).toContainText(
      'Proveedor Demo',
    );
    await expect(drawer.getByTestId('asset-detail-section-lifecycle')).toContainText('Recepción');
  });

  test('muestra panel de vida útil bajo Activos con alerta y ficha 360', async ({ page }) => {
    await page.goto('/dashboard/inventory');
    const main = page.locator('main');

    await main.getByRole('button', { name: 'Activos', exact: true }).click();
    await main.getByRole('tab', { name: 'Vida útil' }).click();

    const panel = main.getByTestId('useful-life-alerts-panel');
    await expect(panel).toBeVisible();
    await expect(panel.getByTestId(/useful-life-alert-row-/)).toBeVisible();
    await expect(panel.getByText(/ONT-HG8245/).filter({ visible: true })).toBeVisible();
    await expect(
      panel.getByTestId(/useful-life-alert-row-/).getByText('Por vencer', { exact: true }),
    ).toBeVisible();

    await panel.getByRole('button', { name: 'Ver ficha 360' }).click();
    const drawer = page.getByTestId('serialized-asset-detail-drawer');
    await expect(drawer.getByRole('heading', { name: 'Ficha 360 del activo' })).toBeVisible();
  });

  test('instala vía OT, muestra comodato abierto y lo cierra al retornar', async ({ page }) => {
    const state = (page as unknown as { inventoryMockState: InventoryMockState })
      .inventoryMockState;

    await page.goto('/dashboard/inventory');

    // Instalar por OT ya no tiene ruta en Inventario: el comodato lo abre el consumo de la orden.
    openLoanFromExecutionOrderMock(state, {
      executionOrderId: EXECUTION_ORDER_REF_ID,
      itemId: ITEM_ID,
      serialNumber: 'SN-001',
      subscriberId: SUBSCRIBER_REF_ID,
      contractRefId: CONTRACT_REF_ID,
    });

    expect(state.loans.some((loan) => loan.status === 'abierto')).toBe(true);

    const main = page.locator('main');

    await main.getByRole('button', { name: 'Activos', exact: true }).click();
    await main.getByRole('tab', { name: 'Comodatos' }).click();

    const loansPanel = main.getByTestId('asset-loans-panel');
    await expect(loansPanel.getByRole('cell', { name: 'Abierto' })).toBeVisible();
    await expect(
      loansPanel.getByText('ONT-HG8245 · SN-001').filter({ visible: true }),
    ).toBeVisible();

    await main.getByRole('button', { name: 'Movimientos' }).click();
    const returnPanel = main.getByTestId('movements-workspace').getByText('Recibir devolución', {
      exact: true,
    });
    await expect(returnPanel).toBeVisible();
    await selectComboboxOption(
      page,
      main.getByRole('combobox', { name: 'Producto' }).nth(1),
      'ONT-HG8245 · ONT Huawei HG8245',
    );
    await selectComboboxOption(
      page,
      main.getByRole('combobox', { name: 'Bodega de origen' }),
      'CLI-01 · Sitio cliente',
    );
    await selectComboboxOption(
      page,
      main.getByRole('combobox', { name: 'Bodega de destino' }),
      'BOD-01 · Bodega principal',
    );
    await main.getByRole('textbox', { name: 'Serial', exact: true }).fill('SN-001');
    await main.getByRole('button', { name: 'Registrar devolución' }).click();

    await expect(main.getByText(/Devolución registrada/i)).toBeVisible();
    expect(state.loans.some((loan) => loan.status === 'cerrado')).toBe(true);

    await main.getByRole('button', { name: 'Activos', exact: true }).click();
    await main.getByRole('tab', { name: 'Comodatos' }).click();
    await main.getByTestId('asset-loans-panel').getByRole('button', { name: 'Actualizar' }).click();

    await expect(loansPanel.getByRole('cell', { name: 'Cerrado' })).toBeVisible();
  });

  test('solicita baja de consumible y la aprueba un segundo usuario', async ({ page }) => {
    const state = (page as unknown as { inventoryMockState: InventoryMockState })
      .inventoryMockState;

    await page.goto('/dashboard/inventory');
    const main = page.locator('main');

    await main.getByRole('button', { name: 'Bajas' }).click();
    await expect(main.getByRole('heading', { name: 'Solicitar baja' })).toBeVisible();

    await selectComboboxOption(
      page,
      main.getByRole('combobox', { name: 'Producto' }),
      'CAB-DROP · Cable drop',
    );
    await selectComboboxOption(
      page,
      main.getByRole('combobox', { name: 'Ubicación' }),
      'BOD-01 · Bodega principal',
    );
    await main.getByLabel('Cantidad').fill('2');
    await selectComboboxOption(page, main.getByRole('combobox', { name: 'Motivo' }), 'Daño');
    await main.getByRole('button', { name: 'Solicitar baja' }).click();

    await expect(main.getByText('Solicitud registrada — pendiente de aprobación')).toBeVisible();
    expect(state.writeOffs).toHaveLength(1);
    expect(state.writeOffs[0]?.status).toBe('PENDING_APPROVAL');

    const writeOffId = String(state.writeOffs[0]?.id);
    const panel = main.getByTestId('write-offs-panel');
    const pendingRow = panel.getByTestId(`write-off-pending-row-${writeOffId}`);
    await expect(pendingRow).toContainText('CAB-DROP · Cable drop');
    await expect(pendingRow).toContainText('BOD-01 · Bodega principal');

    await seedPortalSession(page, { role: 'ADMIN' });
    await page.goto('/dashboard/inventory');
    const adminMain = page.locator('main');
    await adminMain.getByRole('button', { name: 'Bajas' }).click();

    const adminPanel = adminMain.getByTestId('write-offs-panel');
    await adminPanel
      .getByTestId(`write-off-pending-row-${writeOffId}`)
      .getByRole('button', { name: 'Aprobar' })
      .click();
    await expect(adminMain.getByText(/Baja aprobada/i)).toBeVisible();
    expect(state.writeOffs[0]?.status).toBe('COMPLETED');

    await selectComboboxOption(
      page,
      adminPanel.getByRole('combobox', { name: 'Estado' }),
      'Completada',
    );
    await expect(adminPanel.getByTestId(`write-off-history-row-${writeOffId}`)).toBeVisible();
  });

  test('da de baja por daño un equipo disponible y la aprueba otra persona', async ({ page }) => {
    const state = (page as unknown as { inventoryMockState: InventoryMockState })
      .inventoryMockState;
    await page.goto('/dashboard/inventory?tab=writeoffs');
    const main = page.locator('main');
    await selectComboboxOption(
      page,
      main.getByRole('combobox', { name: 'Ubicación' }),
      'BOD-01 · Bodega principal',
    );
    await main.getByRole('combobox', { name: 'Equipo con serial (opcional)' }).fill('SN-001');
    await page.getByRole('option', { name: /SN-001/ }).click();
    await expect(main.getByLabel('Cantidad')).toHaveValue('1');
    const sent = page.waitForRequest(
      (request) => request.url().includes('/inventory/write-offs') && request.method() === 'POST',
    );
    expect(state.serializedAssets[0]?.currentStatus).toBe('AVAILABLE');
    await main.getByRole('button', { name: 'Solicitar baja' }).click();

    expect((await sent).postDataJSON()).toMatchObject({
      itemId: null,
      quantity: 1,
      reason: 'DAMAGED',
    });
    await expect(main.getByText('Solicitud registrada — pendiente de aprobación')).toBeVisible();
    expect(state.writeOffs[0]).toMatchObject({ itemId: ITEM_ID, quantity: '1' });

    await seedPortalSession(page, { role: 'ADMIN' });
    await page.goto('/dashboard/inventory?tab=writeoffs');
    await main
      .getByTestId(`write-off-pending-row-${String(state.writeOffs[0]?.id)}`)
      .getByRole('button', { name: 'Aprobar' })
      .click();

    await expect(main.getByText(/Baja aprobada/i)).toBeVisible();
    expect(state.writeOffs[0]?.status).toBe('COMPLETED');
    expect(state.writeOffs[0]?.approvedByUserId).not.toBe(state.writeOffs[0]?.requestedByUserId);
    expect(state.serializedAssets[0]?.currentStatus).toBe('WRITTEN_OFF');
  });

  test('el estado del equipo que no admite la baja se explica sin perder lo escrito', async ({
    page,
  }) => {
    const state = (page as unknown as { inventoryMockState: InventoryMockState })
      .inventoryMockState;
    state.serializedAssets[0]!.currentStatus = 'IN_TRANSIT';
    await page.goto('/dashboard/inventory?tab=writeoffs');
    const main = page.locator('main');
    await selectComboboxOption(
      page,
      main.getByRole('combobox', { name: 'Ubicación' }),
      'BOD-01 · Bodega principal',
    );
    const equipment = main.getByRole('combobox', { name: 'Equipo con serial (opcional)' });
    await equipment.fill('SN-001');
    await page.getByRole('option', { name: /SN-001/ }).click();
    await main.getByLabel('Notas').fill('Llegó golpeado');

    await main.getByRole('button', { name: 'Solicitar baja' }).click();

    await expect(
      main.getByText(
        'Este equipo no se puede dar de baja por este motivo en su estado actual. Registra primero su devolución o traslado a bodega.',
      ),
    ).toBeVisible();
    await expect(main.getByLabel('Notas')).toHaveValue('Llegó golpeado');
    await expect(equipment).toHaveValue(/SN-001/);
    expect(state.writeOffs).toHaveLength(0);
  });

  test('crea salida a técnico y despacha generando movimiento', async ({ page }) => {
    await page.goto('/dashboard/inventory');
    const main = page.locator('main');

    await openStockIssueComposer(main);
    await selectComboboxOption(
      page,
      main.getByRole('combobox', { name: 'Tipo' }),
      'Entrega a técnico',
    );
    await selectComboboxOption(
      page,
      main.getByRole('combobox', { name: 'Origen' }),
      'BOD-01 · Bodega principal (Bodega principal)',
    );
    await selectComboboxOption(
      page,
      main.getByRole('combobox', { name: 'Destino' }),
      'TEC-01 · Custodia técnico (Técnico en campo)',
    );
    await addIssueCatalogItemsToDraft(page, main, [/Seleccionar .*ONT-HG8245/i]);
    await main.getByRole('button', { name: 'Crear salida' }).click();

    await expect(
      main.getByText('Salida creada. Puedes despacharla cuando esté lista.'),
    ).toBeVisible();

    await main.getByRole('button', { name: 'Despachar', exact: true }).first().click();
    const detail = page.getByRole('dialog', { name: 'Detalle de salida' });
    await expect(detail).toBeVisible();
    await confirmIssueDispatch(page, detail);

    await expect(main.getByText(/Salida despachada/i)).toBeVisible();
  });

  test('pedir más de lo solicitado se rechaza y conserva lo escrito', async ({ page }) => {
    const state = (page as unknown as { inventoryMockState: InventoryMockState })
      .inventoryMockState;
    state.purchaseRequestLines.push({
      id: 'prl-tope',
      tenantId: 'tenant-inventory-001',
      purchaseRequestId: PR_SEED_ID,
      inventoryItemId: ITEM_ID,
      freeTextDescription: null,
      quantityRequested: '2',
      unitOfMeasure: 'UND',
      lineStatus: 'OPEN',
      sourceKind: 'INVENTORY_ITEM',
      suggestedPartyRefId: null,
      createdAt: nowIso(-1000),
      updatedAt: nowIso(-1000),
    });
    await page.goto('/dashboard/inventory');
    const main = page.locator('main');
    await main.getByRole('button', { name: 'Compras' }).click();
    await main.getByRole('button', { name: 'Abrir' }).first().click();
    const workbench = page.getByRole('dialog').filter({ hasText: 'Trabajar solicitud' });
    // Sin adjudicación la pantalla sugiere adjudicar; la orden manual está en «Abastecer».
    await workbench.getByRole('button', { name: 'Abastecer' }).click();
    await workbench.getByRole('tab', { name: 'Órdenes' }).click();
    await workbench.getByRole('button', { name: 'Generar orden de compra' }).click();

    const orderDrawer = page.getByRole('dialog', { name: 'Orden de compra' });
    const supplier = orderDrawer.getByRole('combobox', { name: 'Proveedor' });
    await supplier.fill('Demo');
    await orderDrawer.getByRole('option', { name: /Proveedor Demo/i }).click();
    const quantity = orderDrawer.getByRole('spinbutton', { name: 'Cantidad' });
    await expect(quantity).toHaveValue('2');
    await quantity.fill('3');
    await orderDrawer.getByRole('button', { name: 'Generar orden de compra' }).click();

    await expect(
      orderDrawer.getByText('La cantidad supera lo que falta por ordenar de este producto'),
    ).toBeVisible();
    await expect(quantity).toHaveValue('3');
    await expect(supplier).toHaveValue(/Demo/);
    expect(state.purchaseOrders).toHaveLength(0);

    await quantity.fill('2');
    await orderDrawer.getByRole('button', { name: 'Generar orden de compra' }).click();
    await expect(orderDrawer.getByText(/Orden de compra PO-.* generada/i)).toBeVisible();
    expect(state.purchaseOrderLines.at(-1)).toMatchObject({ purchaseRequestLineId: 'prl-tope' });
  });

  test('completa OC, recepción precargada, transferencia y retorno', async ({ page }) => {
    const state = (page as unknown as { inventoryMockState: InventoryMockState })
      .inventoryMockState;

    await page.goto('/dashboard/inventory');
    const main = page.locator('main');

    await main.getByRole('button', { name: 'Compras' }).click();
    await main.getByRole('button', { name: 'Abrir' }).first().click();

    const workbench = page.getByRole('dialog').filter({ hasText: 'Trabajar solicitud' });
    await expect(workbench.getByRole('heading', { name: 'Trabajar solicitud' })).toBeVisible();
    await workbench.getByRole('button', { name: 'Ir a órdenes' }).click();
    await workbench.getByRole('button', { name: 'Generar orden de compra' }).click();

    const orderDrawer = page.getByRole('dialog', { name: 'Orden de compra' });
    await expect(orderDrawer.getByRole('heading', { name: 'Orden de compra' })).toBeVisible();
    await orderDrawer.getByRole('combobox', { name: 'Proveedor' }).fill('Demo');
    await orderDrawer.getByRole('option', { name: /Proveedor Demo/i }).click();

    // El producto está fuera de la vista previa de la pantalla: se busca en el servidor.
    state.catalogItems.push(
      buildCatalogItem({ id: 'item-far-001', sku: 'ANT-900', name: 'Antena sectorial' }),
    );
    const product = orderDrawer.getByRole('combobox', { name: 'Producto' });
    await product.fill('Antena');
    await expect(page.getByRole('option', { name: /Antena sectorial/i })).toBeVisible();
    await product.fill('ONT');
    await page.getByRole('option', { name: /ONT Huawei HG8245/i }).click();

    await orderDrawer.getByRole('button', { name: 'Generar orden de compra' }).click();

    // Con líneas escritas a mano la orden nace pendiente: aún no se puede recibir.
    await expect(orderDrawer.getByText(/Orden de compra PO-.* generada/i)).toBeVisible();
    await expect(
      orderDrawer.getByText('otra persona debe aprobarla antes de recibir mercancía'),
    ).toBeVisible();
    await expect(orderDrawer.getByRole('button', { name: 'Ir a recepciones' })).toHaveCount(0);
    expect(state.purchaseOrders.at(-1)?.status).toBe('PENDING_APPROVAL');

    // Quien la creó no puede aprobarla y lee el porqué.
    await page.keyboard.press('Escape');
    await expect(orderDrawer).toHaveCount(0);
    await expect(
      workbench.getByText('No puedes aprobar una orden que creaste tú mismo.'),
    ).toBeVisible();
    await expect(workbench.getByRole('button', { name: 'Aprobar orden' })).toHaveCount(0);

    // La aprueba una segunda persona, desde las órdenes de la solicitud.
    await seedPortalSession(page, { role: 'ADMIN' });
    await page.goto('/dashboard/inventory');
    await main.getByRole('button', { name: 'Compras' }).click();
    await main.getByRole('button', { name: 'Abrir' }).first().click();
    await workbench.getByRole('button', { name: 'Ir a órdenes' }).click();
    await workbench.getByRole('button', { name: 'Aprobar orden' }).click();
    await workbench.getByRole('button', { name: 'Recibir', exact: true }).click();
    await expect(workbench.getByRole('tab', { name: 'Recepciones' })).toBeVisible();
    await expect(workbench.getByText('Línea de orden')).toBeVisible();
    await expect(
      workbench.getByRole('paragraph').filter({ hasText: 'ONT-HG8245 · ONT Huawei HG8245' }),
    ).toBeVisible();
    await expect(workbench.getByLabel('Id línea OC')).toHaveCount(0);

    // En móvil el resumen va al final: fijo tapaba los datos de la orden. En escritorio sigue fijo.
    const summaryPosition = () =>
      workbench.getByText('Resumen previo al registro').evaluate((node) => {
        for (let el: Element | null = node; el; el = el.parentElement) {
          if (getComputedStyle(el).position === 'sticky') return 'sticky';
          if (el.getAttribute('role') === 'dialog') break;
        }
        return 'en el flujo';
      });
    const desktop = page.viewportSize()!;
    expect(await summaryPosition()).toBe('sticky');
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await summaryPosition()).toBe('en el flujo');
    await page.setViewportSize(desktop);

    await selectComboboxOption(
      page,
      workbench.getByRole('combobox', { name: 'Ubicación destino' }),
      'BOD-01 · Bodega principal',
    );
    await workbench
      .getByLabel('Seriales')
      .fill(
        Array.from(
          { length: 10 },
          (_, index) => `E2E-ONT-RECEIPT-${String(index + 1).padStart(2, '0')}`,
        ).join(', '),
      );
    await expect(workbench.getByText('Se esperaban 10 seriales; hay 0.')).toHaveCount(0);
    await workbench.getByRole('button', { name: 'Registrar recepción' }).click();
    await expect(workbench.getByText('Recepción GR-000001 registrada')).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);

    await openStockIssueComposer(main);
    await selectComboboxOption(
      page,
      main.getByRole('combobox', { name: 'Tipo' }),
      'Entrega a técnico',
    );
    await selectComboboxOption(
      page,
      main.getByRole('combobox', { name: 'Origen' }),
      'BOD-01 · Bodega principal (Bodega principal)',
    );
    await selectComboboxOption(
      page,
      main.getByRole('combobox', { name: 'Destino' }),
      'TEC-01 · Custodia técnico (Técnico en campo)',
    );
    await addIssueCatalogItemsToDraft(page, main, [/Seleccionar .*ONT-HG8245/i]);
    await main.getByRole('button', { name: 'Crear salida' }).click();

    await expect(main.getByText(/Salida creada/i)).toBeVisible();
    await main.getByRole('button', { name: 'Despachar', exact: true }).first().click();
    const detail = page.getByRole('dialog', { name: 'Detalle de salida' });
    await expect(detail).toBeVisible();
    await confirmIssueDispatch(page, detail);
    await expect(main.getByText(/Salida despachada/i)).toBeVisible();
    await detail.getByRole('button', { name: 'Cerrar', exact: true }).click();

    await main.getByRole('button', { name: 'Movimientos' }).click();
    await selectComboboxOption(
      page,
      main.getByRole('combobox', { name: 'Producto' }).nth(1),
      'ONT-HG8245 · ONT Huawei HG8245',
    );
    await selectComboboxOption(
      page,
      main.getByRole('combobox', { name: 'Bodega de origen' }),
      'TEC-01 · Custodia técnico',
    );
    await selectComboboxOption(
      page,
      main.getByRole('combobox', { name: 'Bodega de destino' }),
      'BOD-01 · Bodega principal',
    );
    // El simulador no asigna equipos al recibir ni al despachar: se deja uno en el técnico.
    state.serializedAssets.push(
      buildSerializedAsset({
        id: 'asset-receipt-01',
        serialNumber: 'E2E-ONT-RECEIPT-01',
        currentLocationId: LOC_TECH,
      }),
    );
    addOnHand(state, ITEM_ID, LOC_TECH, null, 'NEW', 1);
    await main.getByRole('textbox', { name: 'Serial', exact: true }).fill('E2E-ONT-RECEIPT-01');
    await main.getByRole('button', { name: 'Registrar devolución' }).click();

    await expect(main.getByText(/Devolución registrada.*MOV-000011/i)).toBeVisible();
    expect(state.stockIssueDispatchCount).toBe(1);
    expect(state.returnCount).toBe(1);
  });

  test('crea solicitud de proyecto con varias líneas', async ({ page }) => {
    await page.goto('/dashboard/inventory');
    const main = page.locator('main');

    await openPurchaseComposer(main);
    await selectComboboxOption(
      page,
      main.getByRole('combobox', { name: 'Tipo de compra' }),
      'Proyecto',
    );
    await addCatalogProductToDraft(page, main, 'ONT', /ONT-HG8245 - ONT Huawei HG8245/i);
    await main.getByRole('button', { name: 'Agregar línea manual' }).click();
    await main
      .getByRole('textbox', { name: 'Descripción manual' })
      .fill('Cableado auxiliar de ampliación');
    await main.getByLabel('Título').fill('Proyecto ampliación red');
    await main.getByLabel('Área solicitante').fill('Ingeniería');
    await revealOptionalJustification(main);
    await main
      .getByLabel('Justificación')
      .fill('Adquisición de materiales para ampliación de red en zona norte del municipio');
    await main.getByRole('button', { name: 'Crear solicitud' }).click();

    await expect(main.getByText('PR-0002').filter({ visible: true })).toBeVisible();
  });

  test('crea salida por venta y despacha', async ({ page }) => {
    await page.goto('/dashboard/inventory');
    const main = page.locator('main');

    await openStockIssueComposer(main);

    // SALE_DISPATCH — no hay selector de destino de inventario
    await selectComboboxOption(
      page,
      main.getByRole('combobox', { name: 'Tipo' }),
      'Salida por venta',
    );
    // Esperar a que el campo de referencia comercial aparezca (confirma que el tipo cambió)
    await expect(main.getByLabel(/Referencia comercial/i)).toBeVisible();
    await selectComboboxOption(
      page,
      main.getByRole('combobox', { name: 'Origen' }),
      'Bodega principal — BOD-01',
    );
    await dismissOpenListbox(page);
    await waitForIssueSourceMaterial(main);
    await addIssueCatalogItemsToDraft(page, main, [/Seleccionar .*CAB-DROP/i]);
    await main.getByLabel('Referencia comercial (opcional)').fill('OC-VENTA-001');
    await main.getByRole('button', { name: 'Crear salida' }).click();

    await expect(
      main.getByText('Salida creada. Puedes despacharla cuando esté lista.'),
    ).toBeVisible();

    await main.getByRole('button', { name: 'Despachar', exact: true }).first().click();
    const detail = page.getByRole('dialog', { name: 'Detalle de salida' });
    await expect(detail).toBeVisible();
    await confirmIssueDispatch(page, detail);

    await expect(main.getByText(/Salida despachada/i)).toBeVisible();
  });

  test('crea salida con varias líneas desde el compositor', async ({ page }) => {
    await page.goto('/dashboard/inventory');
    const main = page.locator('main');

    await openStockIssueComposer(main);
    await selectComboboxOption(
      page,
      main.getByRole('combobox', { name: 'Tipo' }),
      'Entrega a técnico',
    );
    await selectComboboxOption(
      page,
      main.getByRole('combobox', { name: 'Origen' }),
      'BOD-01 · Bodega principal (Bodega principal)',
    );
    await selectComboboxOption(
      page,
      main.getByRole('combobox', { name: 'Destino' }),
      'TEC-01 · Custodia técnico (Técnico en campo)',
    );
    await waitForIssueSourceMaterial(main);
    await addIssueCatalogItemsToDraft(page, main, [
      /Seleccionar .*ONT-HG8245/i,
      /Seleccionar .*CAB-DROP/i,
    ]);
    await main.getByRole('button', { name: 'Crear salida' }).click();

    await expect(
      main.getByText('Salida creada. Puedes despacharla cuando esté lista.'),
    ).toBeVisible();
    await expect(main.getByRole('heading', { name: 'Salidas', exact: true })).toBeVisible();
  });

  test('no ofrece CUSTOMER_SITE como destino de salida manual', async ({ page }) => {
    const state = (page as unknown as { inventoryMockState: InventoryMockState })
      .inventoryMockState;

    // El término «demo» coincide con un sitio de cliente y con un destino válido de cada tipo:
    // el válido prueba que la búsqueda sí respondió antes de comprobar la ausencia.
    state.locations.push(
      buildLocation({
        id: 'loc-customer-demo',
        code: 'CLI-001',
        name: 'Sitio cliente demo',
        type: 'CUSTOMER_SITE',
      }),
      buildLocation({
        id: 'loc-tech-demo',
        code: 'TEC-09',
        name: 'Custodia demo',
        type: 'MOBILE_TECHNICIAN',
      }),
      buildLocation({
        id: 'loc-node-demo',
        code: 'NOD-09',
        name: 'Nodo demo',
        type: 'NODE_STOCK',
      }),
    );

    await page.goto('/dashboard/inventory');
    const main = page.locator('main');

    await openStockIssueComposer(main);

    const destination = main.getByRole('combobox', { name: 'Destino' });
    const options = page.getByRole('listbox').getByRole('option');

    // Entrega a técnico (por defecto).
    await destination.fill('demo');
    await expect(options).toHaveText([/Custodia demo/]);

    // Entre bodegas tampoco ofrece el sitio de cliente.
    await selectComboboxOption(page, main.getByRole('combobox', { name: 'Tipo' }), 'Entre bodegas');
    await destination.fill('demo');
    await expect(options).toHaveText([/Nodo demo/]);
  });

  test('separa mercancía recibida de mercancía en tránsito en el KPI y en el listado', async ({
    page,
  }) => {
    const state = (page as unknown as { inventoryMockState: InventoryMockState })
      .inventoryMockState;
    // Dos solicitudes con el mismo `status` administrativo (CONVERTED_TO_PO) y
    // distinto abastecimiento: es el escenario que hacía contar como «Por
    // recibir» una compra cuya mercancía ya estaba en bodega.
    state.purchaseRequests.unshift(
      buildPurchaseRequest({
        id: 'pr-received-1',
        requestNumber: 'PR-000500',
        title: 'Compra con mercancía ya recibida',
        status: 'CONVERTED_TO_PO',
        fulfillmentStatus: 'RECEIVED',
      }),
      buildPurchaseRequest({
        id: 'pr-transit-1',
        requestNumber: 'PR-000501',
        title: 'Compra con mercancía en tránsito',
        status: 'CONVERTED_TO_PO',
        fulfillmentStatus: 'PENDING_RECEIPT',
      }),
    );

    await page.goto('/dashboard/inventory');
    const main = page.locator('main');
    await main.getByRole('button', { name: 'Compras' }).click();
    // Solo la solicitud en tránsito cuenta: la recibida ya no está «por recibir».
    // La tarjeta (contrato §3.33) lee rótulo, cifra y línea.
    await expect(
      main.getByRole('button', { name: /^Por recibir\s*1\s*Con orden emitida$/ }),
    ).toBeVisible();

    await expect(
      main.getByRole('row', { name: /PR-000500/ }).getByText('Recibida y cerrada'),
    ).toBeVisible();
    await expect(
      main.getByRole('row', { name: /PR-000501/ }).getByText('Convertida en orden de compra'),
    ).toBeVisible();
  });

  test('las bajas pendientes que no caben en la primera página se cargan', async ({ page }) => {
    const state = (page as unknown as { inventoryMockState: InventoryMockState })
      .inventoryMockState;
    state.writeOffs.push(
      ...Array.from({ length: 55 }, (_, index) => ({
        id: `wo-page-${index}`,
        tenantId: 'tenant-inventory-001',
        serializedAssetId: null,
        itemId: ITEM_CONSUMABLE_ID,
        locationId: LOC_MAIN,
        quantity: '1',
        reason: 'DAMAGED',
        status: 'PENDING_APPROVAL',
        requestedByUserId: NOC_USER_ID,
        approvedByUserId: null,
        approvedAt: null,
        rejectedByUserId: null,
        rejectedAt: null,
        rejectionNotes: null,
        stockMovementId: null,
        notes: null,
        idempotencyKey: null,
        createdAt: nowIso(-30),
        updatedAt: nowIso(-30),
      })),
    );

    await page.goto('/dashboard/inventory?tab=writeoffs');
    const main = page.locator('main');
    const rows = main.getByTestId(/^write-off-pending-row-/);

    await expect(main.getByText('55 solicitudes en espera')).toBeVisible();
    await expect(rows).toHaveCount(50);
    await main.getByRole('button', { name: 'Cargar más' }).first().click();
    await expect(rows).toHaveCount(55);
  });

  test('«Por recibir» solo filtra el listado, sin abrir ninguna solicitud', async ({ page }) => {
    const state = (page as unknown as { inventoryMockState: InventoryMockState })
      .inventoryMockState;
    const transit = buildPurchaseRequest({
      id: 'pr-transit-far',
      requestNumber: 'PR-000777',
      title: 'Compra en tránsito de otra página',
      status: 'CONVERTED_TO_PO',
      fulfillmentStatus: 'PENDING_RECEIPT',
    });
    state.purchaseRequests.push(transit);
    state.purchaseOrders.push({
      id: 'po-transit-far',
      tenantId: 'tenant-inventory-001',
      orderNumber: 'PO-0777',
      purchaseRequestId: transit.id,
      partyRefId: 'party-001',
      status: 'APPROVED',
      expectedDeliveryDate: null,
      createdByUserId: ADMIN_USER_ID,
      approvedByUserId: NOC_USER_ID,
      notes: null,
      createdAt: nowIso(),
      updatedAt: nowIso(),
    });
    // El listado sin el indicador no la trae; con él, el servidor sí.
    await page.route('**/purchasing/requests?*', async (route) => {
      const pending =
        new URL(route.request().url()).searchParams.get('kpiPreset') === 'pendingReceipt';
      const data = state.purchaseRequests.filter((entry) => pending === (entry === transit));
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data, meta: { nextCursor: null, total: data.length } }),
      });
    });

    let detailRequests = 0;
    page.on('request', (request) => {
      if (/\/purchasing\/requests\/pr-transit-far$/.test(request.url())) detailRequests += 1;
    });

    await page.goto('/dashboard/inventory');
    const main = page.locator('main');
    await main.getByRole('button', { name: 'Compras' }).click();
    const card = main.getByRole('button', { name: /^Por recibir/ });
    await card.click();

    await expect(card).toHaveAttribute('aria-pressed', 'true');
    await expect(main.getByRole('table', { name: 'Solicitudes: Por recibir' })).toBeVisible();
    await expect(main.getByRole('row', { name: /PR-000777/ })).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(detailRequests).toBe(0);
  });

  for (const entry of ['selector', 'ficha'] as const) {
    test(`da por perdido un equipo en tránsito desde el ${entry}, sin pedir bodega`, async ({
      page,
    }) => {
      const state = (page as unknown as { inventoryMockState: InventoryMockState })
        .inventoryMockState;
      state.serializedAssets[0]!.currentStatus = 'IN_TRANSIT';
      state.serializedAssets[0]!.currentLocationId = null;
      const main = page.locator('main');
      if (entry === 'ficha') {
        await page.goto(`/dashboard/inventory?tab=writeoffs&abrir=${ASSET_ID}`);
        await page.getByRole('button', { name: 'Registrar pérdida o robo' }).click();
      } else {
        await page.goto('/dashboard/inventory?tab=writeoffs');
        await main.getByRole('combobox', { name: 'Equipo con serial (opcional)' }).fill('SN-001');
        await page.getByRole('option', { name: /SN-001/ }).click();
      }

      await expect(main.getByText('Está en tránsito: ya salió de su bodega.')).toBeVisible();
      await expect(main.getByRole('combobox', { name: 'Ubicación' })).toHaveCount(0);
      await main.getByRole('combobox', { name: 'Motivo' }).click();
      await expect(page.getByRole('option')).toHaveText(['Pérdida', 'Hurto']);
      await page.keyboard.press('Escape');
      await main.getByRole('button', { name: 'Solicitar baja' }).click();

      await expect(main.getByText('Solicitud registrada — pendiente de aprobación')).toBeVisible();
      expect(state.writeOffs[0]).toMatchObject({ locationId: null, reason: 'LOST' });
      await expect(main.getByTestId('write-off-pending-row-wo-001')).toContainText('En tránsito');
    });
  }

  test('avisa de una baja posiblemente repetida en la fila y al aprobarla, sin bloquear', async ({
    page,
  }) => {
    const state = (page as unknown as { inventoryMockState: InventoryMockState })
      .inventoryMockState;
    const pending = {
      tenantId: 'tenant-inventory-001',
      itemId: ITEM_CONSUMABLE_ID,
      serializedAssetId: null,
      locationId: LOC_MAIN,
      quantity: '1',
      reason: 'DAMAGED',
      status: 'PENDING_APPROVAL',
      requestedByUserId: NOC_USER_ID,
      notes: null,
      stockMovementId: null,
      createdAt: nowIso(),
      updatedAt: nowIso(),
    };
    state.writeOffs.push({ ...pending, id: 'wo-001' }, { ...pending, id: 'wo-002' });
    const warning = 'Hay otra baja pendiente igual. Revisa que no sea la misma.';

    // La aprueba otra persona.
    await seedPortalSession(page, { role: 'ADMIN' });
    await page.goto('/dashboard/inventory?tab=writeoffs');
    const row = page.locator('main').getByTestId('write-off-pending-row-wo-001');
    await expect(row.getByText(warning)).toBeVisible();
    await row.getByRole('button', { name: 'Aprobar' }).click();
    const dialog = page.getByRole('alertdialog').or(page.getByRole('dialog'));
    await expect(dialog.getByText(warning)).toBeVisible();
    await dialog.getByRole('button', { name: 'Aprobar' }).click();

    await expect.poll(() => state.writeOffs[0]?.status).toBe('COMPLETED');
  });

  test('aprueba urgencia operativa con excepción justificada', async ({ page }) => {
    const state = (page as unknown as { inventoryMockState: InventoryMockState })
      .inventoryMockState;
    state.purchaseRequests.unshift(
      buildPurchaseRequest({
        id: 'pr-urgent-1',
        requestNumber: 'PR-000200',
        title: 'Cable de fibra urgente',
        status: 'PENDING_APPROVAL',
        // Quien solicita no aprueba: la sesión es NOC.
        requestedByUserId: ADMIN_USER_ID,
        requestType: 'URGENT_OPERATION',
        priority: 'URGENT',
        requestingArea: 'Operaciones',
        justification: 'Rotura de fibra que afecta servicio en sector norte',
      }),
    );

    await page.goto('/dashboard/inventory');
    const main = page.locator('main');
    await main.getByRole('button', { name: 'Compras' }).click();
    await main
      .getByRole('row', { name: /PR-000200/ })
      .getByRole('button', { name: 'Abrir' })
      .click();

    const workbench = page.getByRole('dialog').filter({ hasText: 'Trabajar solicitud' });
    await workbench.getByRole('tab', { name: 'Aprobación' }).click();
    await expect(workbench.getByLabel('Motivo de excepción')).toBeVisible();
    await workbench
      .getByLabel('Motivo de excepción')
      .fill('Falla crítica en red troncal sin stock disponible');
    await workbench.getByRole('button', { name: 'Aprobar solicitud' }).click();

    await expect(main.getByRole('cell', { name: 'Aprobada', exact: true })).toBeVisible();
  });

  test('ejecuta flujo RFQ: crear, invitar, enviar y descargar PDF', async ({ page }) => {
    const state = (page as unknown as { inventoryMockState: InventoryMockState })
      .inventoryMockState;
    state.purchaseRequests.unshift(
      buildPurchaseRequest({
        id: 'pr-rfq-1',
        requestNumber: 'PR-000300',
        title: 'Compra con cotización formal',
        status: 'DRAFT',
        approvedByUserId: null,
      }),
    );

    await page.goto('/dashboard/inventory');
    const main = page.locator('main');
    await main.getByRole('button', { name: 'Compras' }).click();
    await main.getByRole('button', { name: 'Abrir' }).first().click();

    const workbench = page.getByRole('dialog').filter({ hasText: 'Trabajar solicitud' });
    await workbench.getByRole('tab', { name: 'Cotizar' }).click();
    await openRfqRoundSection(workbench);

    // CA-28-01/03: el selector es visible sin clic previo y exige selección.
    await expect(workbench.getByRole('combobox', { name: 'Proveedores a invitar' })).toBeVisible();
    const createAndInvite = workbench.getByRole('button', { name: 'Crear e invitar' });
    await expect(createAndInvite).toBeDisabled();
    await expect(
      workbench.getByText('Selecciona al menos un proveedor para abrir la ronda.'),
    ).toBeVisible();

    // CA-28-02: crear e invitar en un solo acto.
    await workbench.getByRole('combobox', { name: 'Proveedores a invitar' }).fill('Demo');
    await page
      .getByRole('listbox')
      .getByRole('option', { name: /Proveedor Demo/i })
      .click();
    await dismissOpenListbox(page);
    await expect(createAndInvite).toBeEnabled();
    await createAndInvite.click();
    // El refresh del drawer desmonta el panel (hueco preexistente: los avisos
    // transitorios no sobreviven en navegador; el contrato del mensaje vive en
    // RTL CA-28-02). Aquí se verifica el estado resultante en un solo acto.
    await expect(workbench.getByText('RFQ-000001')).toBeVisible();
    await expect(workbench.getByText('Borrador')).toBeVisible();
    await expect(workbench.getByText('Proveedor Demo')).toBeVisible();
    await expect(workbench.getByText('Invitado', { exact: true })).toBeVisible();

    await workbench.getByRole('button', { name: 'Enviar solicitud' }).click();
    await expect(workbench.getByText('Enviada', { exact: true })).toBeVisible();

    const downloadPromise = page.waitForEvent('download');
    await workbench.getByRole('button', { name: /Descargar PDF de Proveedor Demo/i }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/RFQ-.*\.pdf$/);
  });

  test('rechaza invitar a un proveedor BLOCKED en el RFQ (RF-PROV-08)', async ({ page }) => {
    const state = (page as unknown as { inventoryMockState: InventoryMockState })
      .inventoryMockState;
    // Precondicion: el proveedor Demo (party-001) queda BLOCKED.
    const demoProfile = state.supplierProfiles.find((entry) => entry.partyRefId === 'party-001');
    if (demoProfile) {
      demoProfile.status = 'BLOCKED';
    }
    state.purchaseRequests.unshift(
      buildPurchaseRequest({
        id: 'pr-rfq-blocked',
        requestNumber: 'PR-000400',
        title: 'Compra con proveedor bloqueado',
        status: 'DRAFT',
        approvedByUserId: null,
      }),
    );

    await page.goto('/dashboard/inventory');
    const main = page.locator('main');
    await main.getByRole('button', { name: 'Compras' }).click();
    await main.getByRole('button', { name: 'Abrir' }).first().click();

    const workbench = page.getByRole('dialog').filter({ hasText: 'Trabajar solicitud' });
    await workbench.getByRole('tab', { name: 'Cotizar' }).click();
    await openRfqRoundSection(workbench);

    // CA-28-04: el fallo parcial deja la ronda creada sin invitación y sin
    // reintento ciego de creación (el contrato del mensaje vive en RTL: el
    // refresh del drawer desmonta el panel y los avisos no sobreviven en
    // navegador — hueco preexistente registrado en el informe de fase).
    await workbench.getByRole('combobox', { name: 'Proveedores a invitar' }).fill('Demo');
    await page
      .getByRole('listbox')
      .getByRole('option', { name: /Proveedor Demo/i })
      .click();
    await dismissOpenListbox(page);
    await workbench.getByRole('button', { name: 'Crear e invitar' }).click();

    await expect(workbench.getByText('RFQ-000001')).toBeVisible();
    await expect(workbench.getByText('Sin invitaciones')).toBeVisible();
    // No se registro la invitacion (el backend rechazó al proveedor bloqueado).
    expect(state.purchaseRfqInvitations).toHaveLength(0);
    // La vía de recuperación es invitar sobre la ronda existente, no recrear.
    await expect(workbench.getByRole('button', { name: 'Invitar seleccionados' })).toBeVisible();
  });

  test('un proveedor con datos bloqueados se ve pero no se puede invitar', async ({ page }) => {
    const state = (page as unknown as { inventoryMockState: InventoryMockState })
      .inventoryMockState;
    state.purchaseRequests.unshift(
      buildPurchaseRequest({
        id: 'pr-rfq-restricted',
        requestNumber: 'PR-000401',
        title: 'Compra con datos bloqueados',
        status: 'DRAFT',
        approvedByUserId: null,
      }),
    );
    await page.route(
      (url) => url.pathname.endsWith('/purchasing/providers'),
      (route) =>
        route.fulfill({
          json: {
            data: [
              {
                partyRefId: 'party-restricted',
                displayName: 'Datos bloqueados',
                status: 'ACTIVE',
                privacyRestricted: true,
                supplierCode: 'PROV-009',
              },
            ],
            total: 1,
            page: 1,
            limit: 20,
          },
        }),
    );

    await page.goto('/dashboard/inventory');
    const main = page.locator('main');
    await main.getByRole('button', { name: 'Compras' }).click();
    await main.getByRole('button', { name: 'Abrir' }).first().click();

    const workbench = page.getByRole('dialog').filter({ hasText: 'Trabajar solicitud' });
    await workbench.getByRole('tab', { name: 'Cotizar' }).click();
    await openRfqRoundSection(workbench);
    const combobox = workbench.getByRole('combobox', { name: 'Proveedores a invitar' });
    await combobox.fill('Datos');

    const option = page.getByRole('option', { name: /PROV-009/ });
    await expect(option).toHaveAttribute('aria-disabled', 'true');
    await expect(option).toContainText('No disponible para compras nuevas');
    await option.click({ force: true });
    await combobox.press('Enter');

    await expect(workbench.getByRole('button', { name: 'Crear e invitar' })).toBeDisabled();
  });

  test('rechaza emitir OC a un proveedor BLOCKED (RF-PROV-08)', async ({ page }) => {
    const state = (page as unknown as { inventoryMockState: InventoryMockState })
      .inventoryMockState;
    const ordersBefore = state.purchaseOrders.length;
    // Precondicion: el proveedor Demo (party-001) queda BLOCKED.
    const demoProfile = state.supplierProfiles.find((entry) => entry.partyRefId === 'party-001');
    if (demoProfile) {
      demoProfile.status = 'BLOCKED';
    }

    await page.goto('/dashboard/inventory');
    const main = page.locator('main');

    await main.getByRole('button', { name: 'Compras' }).click();
    await main.getByRole('button', { name: 'Abrir' }).first().click();

    const workbench = page.getByRole('dialog').filter({ hasText: 'Trabajar solicitud' });
    await expect(workbench.getByRole('heading', { name: 'Trabajar solicitud' })).toBeVisible();
    await workbench.getByRole('button', { name: 'Ir a órdenes' }).click();
    await workbench.getByRole('button', { name: 'Generar orden de compra' }).click();

    const orderDrawer = page.getByRole('dialog', { name: 'Orden de compra' });
    await expect(orderDrawer.getByRole('heading', { name: 'Orden de compra' })).toBeVisible();
    await orderDrawer.getByRole('combobox', { name: 'Proveedor' }).fill('Demo');
    await orderDrawer.getByRole('option', { name: /Proveedor Demo/i }).click();

    await orderDrawer.getByRole('combobox', { name: 'Producto' }).fill('ONT');
    await page.getByRole('option', { name: /ONT Huawei HG8245/i }).click();

    await orderDrawer.getByRole('button', { name: 'Generar orden de compra' }).click();

    // El backend (mock, con paridad de enforcement) rechaza la OC al proveedor bloqueado.
    await expect(page.getByText(/está bloqueado y no puede usarse/i)).toBeVisible();
    expect(state.purchaseOrders).toHaveLength(ordersBefore);
  });

  test('adjudica líneas aprobadas y genera OC', async ({ page }) => {
    const state = (page as unknown as { inventoryMockState: InventoryMockState })
      .inventoryMockState;
    state.purchaseRequestLines.push({
      id: 'prl-award-1',
      tenantId: 'tenant-inventory-001',
      purchaseRequestId: PR_SEED_ID,
      inventoryItemId: ITEM_ID,
      freeTextDescription: null,
      quantityRequested: '2',
      unitOfMeasure: 'UND',
      lineStatus: 'OPEN',
      sourceKind: 'INVENTORY_ITEM',
      suggestedPartyRefId: null,
      createdAt: nowIso(-1000),
      updatedAt: nowIso(-1000),
    });
    state.supplierQuotes.push({
      id: 'sq-award-1',
      tenantId: 'tenant-inventory-001',
      purchaseRequestId: PR_SEED_ID,
      partyRefId: 'party-001',
      quoteNumber: 'COT-AWARD-01',
      amount: '370000',
      shippingCost: '0',
      currency: 'COP',
      validUntil: '2026-08-01',
      lines: [
        {
          id: 'sql-award-1',
          tenantId: 'tenant-inventory-001',
          supplierQuoteId: 'sq-award-1',
          purchaseRequestLineId: 'prl-award-1',
          quantity: '2',
          unitCost: '185000',
          lineAmount: '370000',
          createdAt: nowIso(-500),
          updatedAt: nowIso(-500),
        },
      ],
      createdAt: nowIso(-500),
      updatedAt: nowIso(-500),
    });

    await page.goto('/dashboard/inventory');
    const main = page.locator('main');
    await main.getByRole('button', { name: 'Compras' }).click();
    await main.getByRole('button', { name: 'Abrir' }).first().click();

    const workbench = page.getByRole('dialog').filter({ hasText: 'Trabajar solicitud' });
    await expect(workbench.getByText(/Adjudica las líneas/i)).toBeVisible();
    await workbench.getByRole('tab', { name: 'Adjudicación' }).click();
    await workbench
      .getByRole('radio', { name: 'Adjudicar ONT Huawei HG8245 a Proveedor Demo' })
      .click();
    await workbench.getByRole('button', { name: 'Guardar adjudicación' }).click();
    expect(state.purchaseAwards).toHaveLength(1);
    await workbench.getByRole('button', { name: 'Abastecer' }).click();

    // Órdenes vive en fase Abastecer; el CTA del footer dispara el drawer sin cambiar de tab.
    await workbench.getByRole('button', { name: 'Generar órdenes desde adjudicación' }).click();

    const orderDrawer = page.getByRole('dialog', {
      name: 'Órdenes de compra desde adjudicación',
    });
    await orderDrawer.getByRole('button', { name: /Generar 1 orden/i }).click();
    await expect(
      orderDrawer.getByText(/ordenes de compra generadas|orden de compra.*generada/i),
    ).toBeVisible();
    await orderDrawer.getByRole('button', { name: 'Ir a recepciones' }).click();

    await expect(workbench.getByRole('tab', { name: 'Recepciones' })).toBeVisible();
    expect(state.purchaseAwards).toHaveLength(1);
    expect(state.purchaseOrders.length).toBeGreaterThan(0);
  });

  test('rechaza solicitud PENDING_QUOTES y cierra RFQ activa', async ({ page }) => {
    const state = (page as unknown as { inventoryMockState: InventoryMockState })
      .inventoryMockState;
    state.purchaseRequests.unshift(
      buildPurchaseRequest({
        id: 'pr-reject-1',
        requestNumber: 'PR-000501',
        title: 'Solicitud a rechazar',
        status: 'PENDING_QUOTES',
        approvedByUserId: null,
      }),
    );
    state.purchaseRfqs.push({
      id: 'rfq-reject-1',
      tenantId: 'tenant-inventory-001',
      purchaseRequestId: 'pr-reject-1',
      rfqNumber: 'RFQ-000501',
      status: 'SENT',
      currency: 'COP',
      responseDeadline: null,
      sentAt: nowIso(-10),
      closedAt: null,
      createdByUserId: NOC_USER_ID,
      notes: null,
      createdAt: nowIso(-20),
      updatedAt: nowIso(-10),
    });
    state.purchaseRfqInvitations.push({
      id: 'rfq-inv-reject-1',
      tenantId: 'tenant-inventory-001',
      rfqId: 'rfq-reject-1',
      partyRefId: 'party-001',
      status: 'INVITED',
      invitedAt: nowIso(-10),
      respondedAt: null,
      declinedAt: null,
      declineReason: null,
      createdAt: nowIso(-10),
      updatedAt: nowIso(-10),
    });

    await page.goto('/dashboard/inventory');
    const main = page.locator('main');
    await main.getByRole('button', { name: 'Compras' }).click();
    await main.getByRole('button', { name: 'Abrir' }).first().click();

    const workbench = page.getByRole('dialog').filter({ hasText: 'Trabajar solicitud' });
    await workbench.getByRole('button', { name: 'Rechazar' }).click();
    await workbench
      .getByLabel('Motivo del rechazo')
      .fill('Cotización fuera de presupuesto operativo');
    await workbench.getByRole('button', { name: 'Confirmar rechazo' }).click();

    await expect(main.getByRole('cell', { name: 'Rechazada', exact: true })).toBeVisible();
    expect(state.purchaseRequests[0]?.status).toBe('REJECTED');
    expect(state.purchaseRfqs[0]?.status).toBe('CANCELLED');
    expect(state.purchaseRfqInvitations[0]?.status).toBe('CANCELLED');
  });

  test('cancela solicitud APPROVED con motivo', async ({ page }) => {
    const state = (page as unknown as { inventoryMockState: InventoryMockState })
      .inventoryMockState;

    await page.goto('/dashboard/inventory');
    const main = page.locator('main');
    await main.getByRole('button', { name: 'Compras' }).click();
    await main.getByRole('button', { name: 'Abrir' }).first().click();

    const workbench = page.getByRole('dialog').filter({ hasText: 'Trabajar solicitud' });
    await workbench.getByRole('button', { name: 'Cancelar solicitud' }).click();
    await workbench.getByLabel('Motivo de cancelación').fill('Ya no se requiere el material');
    await workbench.getByRole('button', { name: 'Confirmar cancelación' }).click();

    await expect(main.getByRole('cell', { name: 'Cancelada', exact: true })).toBeVisible();
    expect(state.purchaseRequests[0]?.status).toBe('CANCELLED');
  });
});

test.describe('Portal Inventario / correcciones de pantalla', () => {
  test.beforeEach(async ({ page }) => {
    await setupInventoryMocks(page, createInventoryMockState());
    await seedPortalSession(page);
  });

  test('la sección activa del submenú queda a la vista en Bajas a 1440 px', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/dashboard/inventory?tab=writeoffs');

    const active = page
      .getByRole('navigation', { name: 'Secciones de inventario' })
      .getByRole('button', { name: 'Bajas' });
    await expect(active).toHaveAttribute('aria-current', 'page');
    await expect(active).toBeInViewport({ ratio: 1 });
    // El raíl recorta por su cuenta: la sección debe caber dentro de su zona visible.
    await expect
      .poll(() =>
        active.evaluate((button) => {
          const scroller = button.closest('.iwana-tabs-fade') as HTMLElement;
          const view = scroller.getBoundingClientRect();
          const item = button.getBoundingClientRect();
          return item.left >= view.left && item.right <= view.right;
        }),
      )
      .toBe(true);
    await expect(page.locator('.iwana-tabs-fade[data-fade-start]')).toBeVisible();
  });

  test('«Nueva solicitud» muestra el título bajo el submenú y «Volver» devuelve el foco', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 700 });
    await page.goto('/dashboard/inventory?tab=purchasing');
    const main = page.locator('main');
    const open = main.getByRole('button', { name: 'Nueva solicitud' }).first();
    await open.click();

    const title = main.getByRole('heading', { name: 'Nueva solicitud de compra' });
    await expect(title).toBeFocused();
    const nav = page.getByRole('navigation', { name: 'Secciones de inventario' });
    const navBox = (await nav.boundingBox())!;
    const titleBox = (await title.boundingBox())!;
    expect(titleBox.y).toBeGreaterThanOrEqual(navBox.y + navBox.height);

    await main.getByRole('button', { name: 'Volver al listado' }).click();
    await expect(open).toBeFocused();
  });

  for (const width of [390, 768, 1280, 1440]) {
    test(`el valor estimado cabe en su tarjeta a ${width} px`, async ({ page }) => {
      await page.route('**/api/v1/inventory/dashboard', (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            itemsCount: 3,
            locationsCount: 2,
            serializedAssetsCount: 4,
            balancesCount: 5,
            totalOnHand: 17,
            estimatedTotalValue: 1_845_320_500,
            balancesByCategory: [],
            stockIndicators: {
              products: 3,
              productsWithStock: 2,
              belowMinimum: 1,
              outOfStock: 0,
              serializedInWarehouses: 3,
              serializedWithTechnicians: 1,
            },
          }),
        }),
      );
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/dashboard/inventory');

      // La cifra va abreviada y la línea dice el importe completo.
      const main = page.locator('main');
      await expect(main.getByTitle(/1\.845\.320\.500/)).toBeVisible();
      const value = main.getByText(/^\$\s*1\.845\s*M$/);
      await expect(value).toBeVisible();
      const overflow = await value.evaluate((element) => {
        const card = element.closest('article') as HTMLElement;
        const range = document.createRange();
        range.selectNodeContents(element);
        return range.getBoundingClientRect().right - card.getBoundingClientRect().right;
      });
      expect(overflow).toBeLessThanOrEqual(0);
    });
  }
});

test.describe('Portal Inventario / Existencias', () => {
  test.beforeEach(async ({ page }) => {
    const state = createInventoryMockState();
    await setupInventoryMocks(page, state, { role: 'ADMIN' });
    await seedPortalSession(page, { role: 'ADMIN' });
    (page as unknown as { inventoryMockState: InventoryMockState }).inventoryMockState = state;
  });

  test('abre pestaña Existencias con deep-link tab=stock', async ({ page }) => {
    await page.goto('/dashboard/inventory?tab=stock');
    const main = page.locator('main');

    await expect(main.getByRole('button', { name: 'Existencias', exact: true })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(main.getByRole('heading', { name: 'Existencias', exact: true })).toBeVisible();
    await expect(main.getByRole('tab', { name: 'Existencias', selected: true })).toBeVisible();
    await expect(main.getByRole('tab', { name: /Por bodega|Por producto/ })).toHaveCount(0);
    await expect(stockRow(main, 'CAB-DROP')).toBeVisible();
    await expect(stockRow(main, 'ONT-HG8245')).toBeVisible();
  });

  test('el enlace antiguo custody=mobile abre Existencias «Con técnicos»', async ({ page }) => {
    await page.goto('/dashboard/inventory?tab=locations&custody=mobile');
    const main = page.locator('main');

    await expect(main.getByRole('button', { name: 'Existencias', exact: true })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(page).toHaveURL(/tab=stock&stock\.location=custody/);
    await expect(main.getByRole('combobox', { name: 'Ubicación' })).toContainText('Con técnicos');
    await expect(stockRow(main, 'ONT-HG8245')).toContainText('de 12,5 en total');
    await expect(stockRow(main, 'CAB-DROP')).toHaveCount(0);
  });

  test('filtra por nivel, lo conserva al recargar y coincide con el resumen', async ({ page }) => {
    const state = (page as unknown as { inventoryMockState: InventoryMockState })
      .inventoryMockState;
    state.catalogItems[1]!.minimumStock = '10';
    state.catalogItems[1]!.reorderPoint = '15';

    await page.goto('/dashboard/inventory');
    const main = page.locator('main');
    await main
      .getByRole('group', { name: 'Indicadores del inventario' })
      .getByRole('link', { name: /Bajo mínimo/ })
      .click();

    await expect(page).toHaveURL(/stock\.level=below-minimum/);
    const chip = main.getByRole('button', { name: 'Bajo mínimo, 1 productos' });
    await expect(chip).toHaveAttribute('aria-pressed', 'true');
    await expect(stockRow(main, 'CAB-DROP')).toBeVisible();
    await expect(stockRow(main, 'ONT-HG8245')).toHaveCount(0);

    await page.reload();
    await expect(chip).toHaveAttribute('aria-pressed', 'true');
    await expect(stockRow(main, 'ONT-HG8245')).toHaveCount(0);
  });

  test('Atrás vuelve a la sección anterior y los filtros no llenan el historial', async ({
    page,
  }) => {
    await page.goto('/dashboard/inventory');
    const main = page.locator('main');
    const section = (name: string) =>
      main
        .getByRole('navigation', { name: 'Secciones de inventario' })
        .getByRole('button', { name, exact: true });

    await section('Existencias').click();
    await main.getByRole('searchbox', { name: 'Buscar existencias' }).fill('cable');
    await expect(page).toHaveURL(/stock\.search=cable/);
    await section('Bodegas').click();
    await expect(page).toHaveURL(/tab=locations$/);

    await page.goBack();
    await expect(section('Existencias')).toHaveAttribute('aria-current', 'page');
    await expect(main.getByRole('searchbox', { name: 'Buscar existencias' })).toHaveValue('cable');

    await page.goBack();
    await expect(section('Vista general')).toHaveAttribute('aria-current', 'page');
  });

  test('abre el desglose con el teclado y desde él la ficha del equipo', async ({ page }) => {
    await page.goto('/dashboard/inventory?tab=stock');
    const main = page.locator('main');
    const toggle = main.getByRole('button', { name: 'Desglose de ONT Huawei HG8245' });

    await toggle.focus();
    await page.keyboard.press('Enter');

    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const region = main.getByRole('region', { name: 'Desglose de ONT Huawei HG8245' });
    await expect(region.getByText('Dónde está')).toBeVisible();
    await expect(region.getByText('Bodega principal').first()).toBeVisible();
    await expect(region.getByText('En custodia de técnicos')).toBeVisible();
    const openAsset = region.getByRole('button', { name: 'Ver ficha del equipo SN-001' });
    await openAsset.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('serialized-asset-detail-drawer')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('serialized-asset-detail-drawer')).toHaveCount(0);

    await toggle.focus();
    await page.keyboard.press('Enter');
    await expect(region).toHaveCount(0);
  });

  test('un equipo en pruebas no cuenta como disponible y se puede trasladar', async ({ page }) => {
    const state = (page as unknown as { inventoryMockState: InventoryMockState })
      .inventoryMockState;
    state.serializedAssets[0]!.currentStatus = 'IN_TESTING';
    await page.goto('/dashboard/inventory?tab=stock');
    const main = page.locator('main');
    const row = stockRow(main, 'ONT-HG8245');

    await expect(row).toContainText('11,5 disponibles');
    await expect(row).toContainText('1 no disponible');

    await main.getByRole('button', { name: 'Desglose de ONT Huawei HG8245' }).click();
    const region = main.getByRole('region', { name: 'Desglose de ONT Huawei HG8245' });
    // La del total del producto y la de la bodega donde está.
    await expect(region.getByText('1 no disponible', { exact: true })).toHaveCount(2);
    await expect(region.getByText('Bodega principal · En pruebas')).toBeVisible();

    await main.getByRole('button', { name: 'Más acciones de ONT Huawei HG8245' }).click();
    await page.getByRole('menuitem', { name: 'Ver detalle' }).click();
    const sheet = page.getByRole('dialog', { name: 'ONT Huawei HG8245' });
    await expect(sheet.getByText('1 no disponible', { exact: true })).toHaveCount(2);
    await expect(sheet.getByText(/los equipos en pruebas/)).toBeVisible();
    await page.keyboard.press('Escape');

    await main.getByRole('button', { name: 'Trasladar ONT Huawei HG8245' }).click();
    const dialog = page.getByRole('dialog', { name: 'Trasladar existencias' });
    await expect(dialog.getByRole('combobox', { name: 'Origen' })).toContainText(
      'Bodega principal',
    );
  });

  test('traslada desde la fila con acta y devuelve el foco', async ({ page }) => {
    const state = (page as unknown as { inventoryMockState: InventoryMockState })
      .inventoryMockState;
    await page.goto('/dashboard/inventory?tab=stock');
    const main = page.locator('main');
    const trigger = main.getByRole('button', { name: 'Trasladar Cable drop' });

    await trigger.click();
    const dialog = page.getByRole('dialog', { name: 'Trasladar existencias' });
    await expect(dialog.getByRole('textbox', { name: 'Producto' })).toHaveValue(
      'CAB-DROP · Cable drop',
    );
    await dialog.getByRole('combobox', { name: 'Destino' }).click();
    await page.getByRole('option', { name: /Custodia técnico/ }).click();
    await dialog.getByLabel('Cantidad').fill('2');
    await dialog.getByLabel(/Acta o evidencia/).fill('ACTA-E2E-01');
    const sent = page.waitForRequest(
      (request) => request.url().includes('/inventory/transfers') && request.method() === 'POST',
    );
    await dialog.getByRole('button', { name: 'Registrar traslado' }).click();

    expect((await sent).postDataJSON()).toMatchObject({
      itemId: ITEM_CONSUMABLE_ID,
      sourceLocationId: LOC_MAIN,
      destinationLocationId: LOC_TECH,
      handoffReference: 'ACTA-E2E-01',
      idempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/),
    });
    await expect(main.getByText('Traslado registrado: MOV-000010')).toBeVisible();
    await expect(dialog).toHaveCount(0);
    await expect(trigger).toBeFocused();
    expect(state.transferCount).toBe(1);
  });

  test('el 409 de un traslado ya registrado se ve en el diálogo sin perder lo escrito', async ({
    page,
  }) => {
    const state = (page as unknown as { inventoryMockState: InventoryMockState })
      .inventoryMockState;
    await page.goto('/dashboard/inventory?tab=stock');
    const main = page.locator('main');

    await main.getByRole('button', { name: 'Trasladar Cable drop' }).click();
    const dialog = page.getByRole('dialog', { name: 'Trasladar existencias' });
    await dialog.getByRole('combobox', { name: 'Destino' }).click();
    await page.getByRole('option', { name: /Custodia técnico/ }).click();
    await dialog.getByLabel('Cantidad').fill('2');
    await dialog.getByLabel(/Acta o evidencia/).fill('ACTA-E2E-02');
    const submit = dialog.getByRole('button', { name: 'Registrar traslado' });

    state.dropNextResponse = 'transfer';
    await submit.click();
    await expect(dialog.getByText('No fue posible registrar el traslado')).toBeVisible();
    await dialog.getByLabel('Cantidad').fill('3');
    await submit.click();

    await expect(
      dialog.getByText(/Este traslado ya se registró como MOV-000010 con otros datos/),
    ).toBeVisible();
    await expect(dialog.getByLabel('Cantidad')).toHaveValue('3');
    await expect(dialog.getByLabel(/Acta o evidencia/)).toHaveValue('ACTA-E2E-02');
    await expect(dialog.getByText(/Para liberar material/)).toHaveCount(0);
    expect(state.transferCount).toBe(1);

    const reload = page.waitForRequest((request) =>
      request.url().includes('/inventory/stock-overview'),
    );
    await dialog.getByRole('button', { name: 'Cancelar' }).click();
    await reload;
    await expect(main.getByText(/Traslado registrado/)).toHaveCount(0);
  });

  test('«Trasladar de vuelta» parte del técnico hacia la bodega principal', async ({ page }) => {
    const state = (page as unknown as { inventoryMockState: InventoryMockState })
      .inventoryMockState;
    state.balances.push(
      buildBalance({
        id: 'bal-tech',
        itemId: ITEM_CONSUMABLE_ID,
        locationId: LOC_TECH,
        quantityOnHand: '3',
      }),
    );
    await page.goto('/dashboard/inventory?tab=stock');
    const main = page.locator('main');

    await main
      .getByRole('button', { name: `Trasladar de vuelta lo que tiene ${MOBILE_RESPONSIBLE_NAME}` })
      .click();
    const dialog = page.getByRole('dialog', { name: 'Trasladar existencias' });
    await dialog.getByRole('combobox', { name: 'Producto' }).click();
    await page.getByRole('option', { name: /CAB-DROP/ }).click();
    await dialog.getByLabel('Cantidad').fill('1');
    await dialog.getByLabel(/Acta o evidencia/).fill('ACTA-E2E-02');
    const sent = page.waitForRequest(
      (request) => request.url().includes('/inventory/transfers') && request.method() === 'POST',
    );
    await dialog.getByRole('button', { name: 'Registrar traslado' }).click();

    expect((await sent).postDataJSON()).toMatchObject({
      sourceLocationId: LOC_TECH,
      destinationLocationId: LOC_MAIN,
    });
    await expect(main.getByText('Traslado registrado: MOV-000010')).toBeVisible();
  });

  async function transferFromRow(page: import('@playwright/test').Page, productName: string) {
    await page.goto('/dashboard/inventory?tab=stock');
    const main = page.locator('main');
    await main.getByRole('button', { name: `Trasladar ${productName}` }).click();
    const dialog = page.getByRole('dialog', { name: 'Trasladar existencias' });
    await dialog.getByRole('combobox', { name: 'Destino' }).click();
    await page.getByRole('option', { name: /Custodia técnico/ }).click();
    await dialog.getByLabel(/Acta o evidencia/).fill('ACTA-E2E-04');
    return { main, dialog, submit: dialog.getByRole('button', { name: 'Registrar traslado' }) };
  }

  const lotBalance = (id: string, lotId: string, quantity: string, lotExpiresAt?: string) =>
    buildBalance({
      id,
      itemId: ITEM_CONSUMABLE_ID,
      lotId,
      quantityOnHand: quantity,
      ...(lotExpiresAt ? { lotExpiresAt } : {}),
    });

  test('traslada un equipo comprado, que está bajo un lote', async ({ page }) => {
    const state = (page as unknown as { inventoryMockState: InventoryMockState })
      .inventoryMockState;
    const equipmentBalance = state.balances.find((balance) => balance.id === 'bal-001')!;
    equipmentBalance.lotId = 'lot-equipos';
    state.serializedAssets[0]!.lotId = 'lot-equipos';
    const { main, dialog, submit } = await transferFromRow(page, 'ONT Huawei HG8245');
    await dialog.getByRole('textbox', { name: /^Serial/ }).fill('SN-001');
    const sent = page.waitForRequest(
      (request) => request.url().includes('/inventory/transfers') && request.method() === 'POST',
    );

    await submit.click();

    expect((await sent).postDataJSON()).not.toHaveProperty('lotId');
    await expect(main.getByText('Traslado registrado: MOV-000010')).toBeVisible();
    expect(state.serializedAssets[0]!.currentLocationId).toBe(LOC_TECH);
    expect(
      state.balances.find(
        (balance) => balance.locationId === LOC_TECH && balance.lotId === 'lot-equipos',
      )?.quantityOnHand,
    ).toBe('1.00');
  });

  test('un traslado con un serial inexistente lo dice sin perder lo escrito', async ({ page }) => {
    const state = (page as unknown as { inventoryMockState: InventoryMockState })
      .inventoryMockState;
    const { dialog, submit } = await transferFromRow(page, 'ONT Huawei HG8245');
    const serial = dialog.getByRole('textbox', { name: /^Serial/ });
    await serial.fill('SN-NO-EXISTE');

    await submit.click();

    await expect(
      dialog.getByText('No encontramos un equipo con ese serial. Revisa cómo está escrito.'),
    ).toBeVisible();
    await expect(serial).toHaveValue('SN-NO-EXISTE');
    await expect(dialog.getByLabel(/Acta o evidencia/)).toHaveValue('ACTA-E2E-04');
    expect(state.transferCount).toBe(0);
  });

  for (const { name, arrange, message } of [
    {
      name: 'reservado en una salida abierta',
      arrange: (state: InventoryMockState) => {
        state.stockIssues.push({ id: 'abcdef12-salida', status: 'REQUESTED' });
        state.stockIssueLines.push({
          issueId: 'abcdef12-salida',
          serializedAssetId: state.serializedAssets[0]!.id,
        });
      },
      message: 'Este equipo está reservado en la salida ABCDEF12. Despáchala o cancélala primero.',
    },
    {
      name: 'instalado en un cliente',
      arrange: (state: InventoryMockState) => {
        state.serializedAssets[0]!.currentStatus = 'INSTALLED_COMODATO';
      },
      message: 'Este equipo está instalado en un cliente. Registra su devolución en Movimientos.',
    },
  ]) {
    test(`el traslado de un equipo ${name} lo rechaza sin perder lo escrito`, async ({ page }) => {
      const state = (page as unknown as { inventoryMockState: InventoryMockState })
        .inventoryMockState;
      arrange(state);
      const { dialog, submit } = await transferFromRow(page, 'ONT Huawei HG8245');
      const serial = dialog.getByRole('textbox', { name: /Serial/ });
      await serial.fill('SN-001');

      await submit.click();

      await expect(dialog.getByText(message)).toBeVisible();
      await expect(serial).toHaveValue('SN-001');
      expect(state.transferCount).toBe(0);
    });
  }

  test('traslada material comprado, que está bajo un lote', async ({ page }) => {
    const state = (page as unknown as { inventoryMockState: InventoryMockState })
      .inventoryMockState;
    state.balances.find((balance) => balance.id === 'bal-003')!.lotId = 'lot-cable';
    const { main, dialog, submit } = await transferFromRow(page, 'Cable drop');
    await dialog.getByLabel('Cantidad').fill('8');

    await submit.click();

    await expect(main.getByText('Traslado registrado: MOV-000010')).toBeVisible();
    expect(
      state.balances.find(
        (balance) => balance.locationId === LOC_TECH && balance.lotId === 'lot-cable',
      )?.quantityOnHand,
    ).toBe('8.00');
  });

  test('un material repartido en dos lotes se traslada como un solo total', async ({ page }) => {
    const state = (page as unknown as { inventoryMockState: InventoryMockState })
      .inventoryMockState;
    state.balances = state.balances.filter((balance) => balance.id !== 'bal-003');
    state.balances.push(
      lotBalance('bal-lot-b', 'lot-b', '5', '2027-06-01'),
      lotBalance('bal-lot-a', 'lot-a', '0.7', '2027-01-01'),
    );
    const { main, dialog, submit } = await transferFromRow(page, 'Cable drop');
    await expect(dialog.getByText(/Puedes trasladar desde el origen/)).toContainText('5,7');
    await dialog.getByLabel('Cantidad').fill('5.7');
    const response = page.waitForResponse(
      (result) =>
        result.url().includes('/inventory/transfers') && result.request().method() === 'POST',
    );

    await submit.click();

    // Cuatro líneas: salida y entrada de cada lote, primero el que vence antes.
    expect((await (await response).json()).lines).toHaveLength(4);
    await expect(main.getByText('Traslado registrado: MOV-000010')).toHaveCount(1);
    const atTech = state.balances
      .filter((balance) => balance.locationId === LOC_TECH)
      .map((balance) => [balance.lotId, balance.quantityOnHand]);
    expect(atTech).toEqual([
      ['lot-a', '0.70'],
      ['lot-b', '5.00'],
    ]);
  });

  for (const width of [1024, 1440]) {
    test(`a ${width} px la tabla y el traslado quedan alineados con un nombre largo`, async ({
      page,
    }) => {
      const state = (page as unknown as { inventoryMockState: InventoryMockState })
        .inventoryMockState;
      const name = 'Cable de fibra ADSS 24 hilos vano 100 metros';
      state.catalogItems.find((item) => item.id === ITEM_CONSUMABLE_ID)!.name = name;
      const balance = state.balances.find((entry) => entry.itemId === ITEM_CONSUMABLE_ID)!;
      balance.quantityReserved = '3';
      state.balances.push(
        buildBalance({
          id: 'bal-damaged',
          itemId: ITEM_CONSUMABLE_ID,
          locationId: LOC_MAIN,
          condition: 'DAMAGED',
          quantityOnHand: '2',
        }),
      );
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/dashboard/inventory?tab=stock');
      const main = page.locator('main');
      const table = main.getByRole('table', { name: 'Existencias por producto' });
      const committed = table.getByText('3 reservadas ·');
      await expect(committed).toBeVisible();
      const box = async (locator: import('@playwright/test').Locator) =>
        (await locator.boundingBox())!;

      // El botón de desglose y la baldosa no se encogen.
      for (const square of [
        table.getByRole('button', { name: `Desglose de ${name}` }),
        // La baldosa es el hermano anterior al bloque de nombre y SKU.
        table.locator(`span:has(+ span > #stock-name-${ITEM_CONSUMABLE_ID}) > *`),
      ]) {
        const { width: side, height } = await box(square);
        expect(Math.abs(side - height)).toBeLessThanOrEqual(1);
      }
      // Cada cifra cabe en una línea.
      for (const figure of [
        committed,
        table.getByText('2 no disponibles'),
        table.getByText(/^\d+ disponibles ·$/),
        table.getByText('Por cantidad'),
      ]) {
        expect((await box(figure)).height).toBeLessThan(20);
      }
      console.log(
        `[tabla-existencias] ${width} px`,
        await table.evaluate((el) => [el.scrollWidth, el.parentElement!.clientWidth]),
      );
      // Los encabezados comparten la altura del texto.
      const textTop = (index: number) =>
        table
          .locator('thead th')
          .nth(index)
          .evaluate((cell) => {
            const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
            for (let node = walker.nextNode(); node; node = walker.nextNode()) {
              const range = document.createRange();
              range.selectNodeContents(node);
              const rect = range.getBoundingClientRect();
              if (rect.width > 1) return rect.top;
            }
            return Number.NaN;
          });
      const reference = await textTop(3);
      for (const index of [0, 2, 4]) {
        expect(Math.abs((await textTop(index)) - reference)).toBeLessThanOrEqual(1);
      }

      await table.getByRole('button', { name: `Trasladar ${name}` }).click();
      const dialog = page.getByRole('dialog', { name: 'Trasladar existencias' });
      const origin = await box(dialog.getByRole('combobox', { name: 'Origen' }));
      const destination = await box(dialog.getByRole('combobox', { name: 'Destino' }));
      const arrow = await box(dialog.locator('svg.lucide-arrow-right'));
      expect(Math.abs(origin.y - destination.y)).toBeLessThanOrEqual(1);
      expect(
        Math.abs(arrow.y + arrow.height / 2 - (origin.y + origin.height / 2)),
      ).toBeLessThanOrEqual(1);
    });
  }

  test('lo que está en el cliente o en reparación no es disponible y lo reparado vuelve a bodega', async ({
    page,
  }) => {
    const state = (page as unknown as { inventoryMockState: InventoryMockState })
      .inventoryMockState;
    const customerId = '10000000-0000-4000-8000-000000000004';
    const repairId = '10000000-0000-4000-8000-000000000005';
    state.locations.push(
      buildLocation({ id: customerId, code: 'CLI-01', name: 'Clientes', type: 'CUSTOMER_SITE' }),
      buildLocation({ id: repairId, code: 'REP-01', name: 'Taller', type: 'REPAIR' }),
    );
    const item = state.catalogItems.find((entry) => entry.id === ITEM_CONSUMABLE_ID)!;
    item.minimumStock = '10';
    item.reorderPoint = '12';
    const atWarehouse = state.balances.find((entry) => entry.itemId === ITEM_CONSUMABLE_ID)!;
    atWarehouse.quantityOnHand = '8';
    atWarehouse.quantityReserved = '2';
    state.balances.push(
      buildBalance({
        id: 'bal-customer',
        itemId: ITEM_CONSUMABLE_ID,
        locationId: customerId,
        quantityOnHand: '4',
      }),
      buildBalance({
        id: 'bal-repair',
        itemId: ITEM_CONSUMABLE_ID,
        locationId: repairId,
        quantityOnHand: '3',
      }),
    );
    await page.goto('/dashboard/inventory?tab=stock');
    const main = page.locator('main');
    const row = stockRow(main, 'CAB-DROP');

    // Quince en existencia, seis disponibles: bajo el mínimo de diez.
    await expect(row).toContainText('15 unidades');
    await expect(row).toContainText('6 disponibles · 2 reservadas · 7 no disponibles');
    await expect(row).toContainText('Bajo mínimo');

    await main.getByRole('button', { name: 'Desglose de Cable drop' }).click();
    const region = main.getByRole('region', { name: 'Desglose de Cable drop' });
    await expect(region.getByText('No cuentan como disponibles')).toBeVisible();
    await expect(region.getByText('3 no disponibles')).toHaveCount(0);
    // Se cierra: el desglose también es una fila de la tabla que nombra el SKU.
    await main.getByRole('button', { name: 'Desglose de Cable drop' }).click();

    await main.getByRole('button', { name: 'Trasladar Cable drop' }).click();
    const dialog = page.getByRole('dialog', { name: 'Trasladar existencias' });
    const origin = dialog.getByRole('combobox', { name: 'Origen' });
    // Por defecto sale de la bodega; el sitio del cliente no se ofrece.
    await expect(origin).toContainText('Bodega principal');
    await origin.click();
    await expect(page.getByRole('option', { name: /Clientes/ })).toHaveCount(0);
    await page.getByRole('option', { name: /Taller/ }).click();
    await dialog.getByRole('combobox', { name: 'Destino' }).click();
    await page.getByRole('option', { name: /Bodega principal/ }).click();
    await dialog.getByLabel('Cantidad').fill('3');
    await dialog.getByLabel(/Acta o evidencia/).fill('ACTA-E2E-03');
    const sent = page.waitForRequest(
      (request) => request.url().includes('/inventory/transfers') && request.method() === 'POST',
    );
    await dialog.getByRole('button', { name: 'Registrar traslado' }).click();

    expect((await sent).postDataJSON()).toMatchObject({
      sourceLocationId: repairId,
      destinationLocationId: LOC_MAIN,
      quantity: 3,
    });
    await expect(row).toContainText('9 disponibles · 2 reservadas · 4 no disponibles');
    await expect(row).toContainText('Bajo mínimo');
  });

  test('a 390 px no desborda, con el desglose abierto', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/dashboard/inventory?tab=stock');
    const main = page.locator('main');

    await main.getByRole('button', { name: 'Desglose por ubicación de ONT Huawei HG8245' }).click();
    await expect(main.getByRole('region', { name: 'Desglose de ONT Huawei HG8245' })).toBeVisible();

    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    ).toBeLessThanOrEqual(0);
    expect(
      await page.locator('main').evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(0);
  });

  test('muestra kardex con movimiento seed y permite expandir líneas', async ({ page }) => {
    await page.goto('/dashboard/inventory?tab=stock');
    const main = page.locator('main');

    await main.getByRole('tab', { name: 'Kardex' }).click();
    await expect(main.getByText('MOV-000100').filter({ visible: true })).toBeVisible();
    await expect(main.getByRole('cell', { name: 'Recepción de compra' })).toBeVisible();

    await main.getByRole('button', { name: 'Expandir líneas' }).click();
    await expect(
      main.getByText(/CAB-DROP · Bodega principal/).filter({ visible: true }),
    ).toBeVisible();
  });

  test('registra ajuste desde la fila y lo refleja en kardex', async ({ page }) => {
    const state = (page as unknown as { inventoryMockState: InventoryMockState })
      .inventoryMockState;

    await page.goto('/dashboard/inventory?tab=stock');
    const main = page.locator('main');

    await openStockAction(page, main, 'Cable drop', 'Ajustar');

    const dialog = page.getByRole('dialog', { name: 'Ajuste de inventario' });
    await expect(dialog).toBeVisible();
    await selectComboboxOption(
      page,
      dialog.getByRole('combobox', { name: 'Bodega' }),
      'BOD-01 · Bodega principal',
    );
    await selectComboboxOption(
      page,
      dialog.getByRole('combobox', { name: 'Dirección' }),
      'Entrada',
    );
    await dialog.getByLabel('Cantidad').fill('2');
    await selectComboboxOption(
      page,
      dialog.getByRole('combobox', { name: 'Razón' }),
      'Conteo físico',
    );
    await dialog.getByRole('button', { name: 'Registrar ajuste' }).click();

    await expect(page.getByRole('dialog', { name: 'Ajuste de inventario' })).toHaveCount(0);
    await expect(main.getByText(/Ajuste registrado: MOV-/)).toBeVisible();
    expect(state.adjustmentCount).toBe(1);
    expect(state.movements[0]?.origin).toBe('ADJUSTMENT');

    await main.getByRole('tab', { name: 'Kardex' }).click();
    await expect(main.getByRole('cell', { name: 'Ajuste' }).first()).toBeVisible();
    await expect(main.getByRole('cell', { name: 'Conteo físico' })).toBeVisible();
  });

  test('bloquea ajuste que dejaría saldo negativo', async ({ page }) => {
    await page.goto('/dashboard/inventory?tab=stock');
    const main = page.locator('main');

    await openStockAction(page, main, 'Cable drop', 'Ajustar');

    const dialog = page.getByRole('dialog', { name: 'Ajuste de inventario' });
    await selectComboboxOption(
      page,
      dialog.getByRole('combobox', { name: 'Bodega' }),
      'BOD-01 · Bodega principal',
    );
    await selectComboboxOption(page, dialog.getByRole('combobox', { name: 'Dirección' }), 'Salida');
    await dialog.getByLabel('Cantidad').fill('99');
    await dialog.getByRole('button', { name: 'Registrar ajuste' }).click();

    await expect(dialog.getByText('El movimiento dejaría saldo negativo.')).toBeVisible();
  });

  test('desde Bodegas, «Ver existencias» abre la lista filtrada por esa bodega', async ({
    page,
  }) => {
    await page.goto('/dashboard/inventory?tab=locations');
    const main = page.locator('main');

    await main
      .getByRole('button', { name: 'Ver existencias de Bodega principal' })
      .filter({ visible: true })
      .click();

    await expect(page).toHaveURL(new RegExp(`stock\\.location=${LOC_MAIN}`));
    await expect(main.getByRole('combobox', { name: 'Ubicación' })).toContainText(
      'Bodega principal',
    );
    await expect(stockRow(main, 'ONT-HG8245')).toContainText('de 12,5 en total');
  });

  test('muestra valor estimado de inventario en Vista general', async ({ page }) => {
    await page.goto('/dashboard/inventory?tab=summary');
    const main = page.locator('main');

    await expect(main.getByRole('button', { name: 'Vista general' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(main.getByText('Catálogo de productos')).toHaveCount(0);
    await expect(main.getByText('Valor estimado de inventario')).toBeVisible();
    await expect(main.getByText(/^\$\s*2,5\s*M$/)).toBeVisible();
    await expect(main.getByText(/\$\s*2[.\s]?500[.\s]?000/)).toBeVisible();
  });

  test('genera solicitud desde Reposición con composer prellenado y abre workbench', async ({
    page,
  }) => {
    const state = (page as unknown as { inventoryMockState: InventoryMockState })
      .inventoryMockState;

    await page.goto('/dashboard/inventory?tab=stock');
    const main = page.locator('main');

    await main.getByRole('tab', { name: 'Reposición' }).click();
    await expect(main.getByRole('cell', { name: 'CAB-DROP', exact: true }).first()).toBeVisible();
    await expect(main.getByText('Agotado').filter({ visible: true })).toBeVisible();

    // Solo el crítico (out) viene preseleccionado; el ONT below-minimum no.
    await expect(main.getByRole('checkbox', { name: /Seleccionar CAB-DROP/i })).toBeChecked();
    await expect(main.getByRole('checkbox', { name: /Seleccionar ONT-HG8245/i })).not.toBeChecked();

    await main.getByRole('button', { name: /Generar solicitud de compra \(1\)/i }).click();

    await expect(main.getByRole('button', { name: 'Compras' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(main.getByLabel('Título')).toHaveValue(
      /Reposición sugerida .+ — 1 ítem bajo punto de reorden/,
    );
    await expect(main.getByLabel('Área solicitante')).toHaveValue('Existencias');
    await expect(main.getByText(/CAB-DROP - Cable drop/i)).toBeVisible();

    await main.getByRole('button', { name: 'Crear solicitud' }).click();

    const workbench = page.getByRole('dialog', { name: 'Trabajar solicitud' });
    await expect(workbench).toBeVisible();
    // DRAFT abre en Cotizar (next-action); las líneas de reposición alimentan el borrador de cotización.
    await workbench.getByRole('button', { name: 'Preparar' }).click();
    await workbench.getByRole('tab', { name: 'Líneas' }).click();
    await expect(workbench.getByText(/CAB-DROP.*Cable drop/i)).toBeVisible();
    await expect(workbench.getByText('40 metros · Abierta')).toBeVisible();
    // El `Table` del DS (§3.15) deja el título en un `span` aparte del botón «PR-…»: la solicitud se busca por su fila.
    const requestRow = main.getByRole('row', { name: /PR-\d+ Reposición sugerida .+ — 1 ítem/ });
    await expect(requestRow).toBeVisible();
    // El control clicable de la solicitud sigue dentro de su fila: antes el botón llevaba el título, ahora solo el número.
    await expect(requestRow.getByRole('button', { name: /^PR-\d+$/ })).toBeVisible();

    const created = state.purchaseRequests.find((entry) =>
      String(entry.title ?? '').startsWith('Reposición sugerida'),
    );
    expect(created).toBeTruthy();
    expect(created?.requestType).toBe('REPLENISHMENT');
    expect(created?.requestingArea).toBe('Existencias');
    expect(
      state.purchaseRequestLines.some(
        (line) =>
          line.purchaseRequestId === created?.id &&
          line.sourceKind === 'REPLENISHMENT_SUGGESTION' &&
          line.inventoryItemId === ITEM_CONSUMABLE_ID,
      ),
    ).toBe(true);
  });
});

test.describe('Portal Inventario / Bodegas', () => {
  test.beforeEach(async ({ page }) => {
    const state = createInventoryMockState();
    await setupInventoryMocks(page, state);
    await seedPortalSession(page);
    (page as unknown as { inventoryMockState: InventoryMockState }).inventoryMockState = state;
  });

  test('abre slice de bodegas con deep-link tab=locations', async ({ page }) => {
    await page.goto('/dashboard/inventory?tab=locations');
    const main = page.locator('main');

    await expect(main.getByRole('button', { name: 'Bodegas' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(main.getByRole('heading', { name: 'Bodegas', exact: true })).toBeVisible();
    await expect(main.getByText('BOD-01').first()).toBeVisible();
  });

  test('crea bodega desde UI', async ({ page }) => {
    const state = (page as unknown as { inventoryMockState: InventoryMockState })
      .inventoryMockState;

    await page.goto('/dashboard/inventory?tab=locations');
    const main = page.locator('main');

    await main.getByRole('button', { name: 'Crear bodega' }).first().click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Nombre de la bodega').fill('Cuarentena operativa');
    await selectComboboxOption(page, dialog.getByRole('combobox', { name: 'Tipo' }), 'En revisión');
    await dialog.getByRole('button', { name: 'Crear bodega', exact: true }).click();

    await expect(main.getByText('CUA-001').filter({ visible: true })).toBeVisible();
    expect(state.locations.some((location) => location.code === 'CUA-001')).toBe(true);
  });

  test('edita capacidad y responsable de bodega existente', async ({ page }) => {
    const state = (page as unknown as { inventoryMockState: InventoryMockState })
      .inventoryMockState;

    await page.goto('/dashboard/inventory?tab=locations');
    const main = page.locator('main');

    await main.getByRole('button', { name: 'Editar Bodega principal' }).click();
    const dialog = page.getByRole('dialog');
    await selectComboboxOption(
      page,
      dialog.getByRole('combobox', { name: 'Persona a cargo' }),
      MOBILE_RESPONSIBLE_NAME,
    );
    await dialog.getByLabel('Límite de unidades').fill('24');
    await dialog.getByRole('button', { name: 'Guardar cambios' }).click();

    await expect(page.getByRole('dialog')).toHaveCount(0);
    // El responsable sale también dentro de la celda del nombre (solo en pantallas angostas):
    // en escritorio se afirma sobre la celda de la columna «Responsable» (la quinta).
    await expect(
      main
        .locator('tr')
        .filter({ hasText: 'BOD-01' })
        .getByRole('cell')
        .nth(4)
        .getByText(MOBILE_RESPONSIBLE_NAME),
    ).toBeVisible();
    const updated = state.locations.find((location) => location.id === LOC_MAIN);
    expect(updated?.responsibleRefId).toBe(MOBILE_RESPONSIBLE_ID);
    expect(updated?.maxCapacity).toBe(24);
  });

  test('bloquea salida que excede saldo visible', async ({ page }) => {
    await page.goto('/dashboard/inventory?tab=locations');
    const main = page.locator('main');

    await openStockIssueComposer(main);
    await selectComboboxOption(
      page,
      main.getByRole('combobox', { name: 'Tipo' }),
      'Entrega a técnico',
    );
    await selectComboboxOption(
      page,
      main.getByRole('combobox', { name: 'Origen' }),
      'BOD-01 · Bodega principal (Bodega principal)',
    );
    await selectComboboxOption(
      page,
      main.getByRole('combobox', { name: 'Destino' }),
      'TEC-01 · Custodia técnico (Técnico en campo)',
    );
    await addIssueCatalogItemsToDraft(page, main, [/Seleccionar .*CAB-DROP/i]);
    await main.getByLabel(/Cantidad Cable drop/i).fill('99');

    await expect(main.getByText(/Supera el material disponible en origen/i)).toBeVisible();
    await main.getByRole('button', { name: 'Crear salida' }).click();
    await expect(main.getByText(/Supera el material disponible en origen/i)).toBeVisible();
  });

  test('bloquea salida sin cupo en bodega móvil', async ({ page }) => {
    await page.goto('/dashboard/inventory?tab=locations');
    const main = page.locator('main');

    await openStockIssueComposer(main);
    await selectComboboxOption(
      page,
      main.getByRole('combobox', { name: 'Tipo' }),
      'Entrega a técnico',
    );
    await selectComboboxOption(
      page,
      main.getByRole('combobox', { name: 'Origen' }),
      'BOD-01 · Bodega principal (Bodega principal)',
    );
    await selectComboboxOption(
      page,
      main.getByRole('combobox', { name: 'Destino' }),
      'MOV-03 · Móvil con tope (Técnico en campo)',
    );
    await addIssueCatalogItemsToDraft(page, main, [/Seleccionar .*ONT-HG8245/i]);
    await main.getByRole('button', { name: 'Crear salida' }).click();

    await main.getByRole('button', { name: 'Despachar', exact: true }).first().click();
    const detail = page.getByRole('dialog', { name: 'Detalle de salida' });
    await confirmIssueDispatch(page, detail);

    await expect(
      detail.getByText('La bodega móvil destino supera su capacidad máxima.'),
    ).toBeVisible();
  });

  test.describe('gestión de proveedores', () => {
    test('registra, reutiliza, edita y bloquea proveedores', async ({ page }) => {
      const state = (page as unknown as { inventoryMockState: InventoryMockState })
        .inventoryMockState;

      await page.goto('/dashboard/inventory?tab=suppliers');
      const main = page.locator('main');

      await expect(main.getByRole('heading', { name: 'Proveedores' })).toBeVisible();
      await expect(main.getByText('Proveedor Demo').filter({ visible: true })).toBeVisible();

      await main.getByRole('button', { name: 'Nuevo proveedor' }).first().click();
      let drawer = page.getByRole('dialog', { name: 'Nuevo proveedor' });
      // Alta por defecto usa NIT → label «Número de NIT» (no «Número de documento»).
      await drawer.getByLabel('Número de NIT').fill('901777888');
      await drawer.getByLabel('Nombre').fill('Redes del Caribe SAS');
      await drawer.getByRole('button', { name: 'Continuar' }).click();
      await drawer.getByLabel('Plazo de pago (días)').fill('45');
      await drawer.getByLabel('Contacto de compras').fill('María Compras');
      await drawer.getByRole('button', { name: 'Crear proveedor' }).click();

      await expect(main.getByText('Redes del Caribe SAS').filter({ visible: true })).toBeVisible();
      expect(
        state.supplierProfiles.some(
          (entry) =>
            (entry.party as { displayName?: string } | undefined)?.displayName ===
            'Redes del Caribe SAS',
        ),
      ).toBe(true);

      await main.getByRole('button', { name: 'Nuevo proveedor' }).first().click();
      drawer = page.getByRole('dialog', { name: 'Nuevo proveedor' });
      await drawer.getByLabel('Número de NIT').fill(REUSE_DOCUMENT_NUMBER);
      await drawer.getByRole('button', { name: 'Buscar documento' }).click();
      await expect(drawer.getByLabel('Nombre')).toHaveValue('Distribuidora Andina SAS');
      await expect(drawer.getByText('Se reutilizará la identidad de este tercero')).toBeVisible();
      // B4: la ficha del tercero hallado se muestra para confirmar la identidad reutilizada.
      await expect(drawer.getByText('Barranquilla')).toBeVisible();
      await drawer.getByRole('button', { name: 'Continuar' }).click();
      await drawer.getByLabel('Contacto de compras').fill('Equipo Andina');
      await drawer.getByRole('button', { name: 'Crear proveedor' }).click();

      expect(
        state.supplierProfiles.filter((entry) => entry.partyRefId === PARTY_REUSE_ID).length,
      ).toBeGreaterThan(0);

      await main.getByRole('button', { name: 'Editar proveedor Proveedor Demo' }).click();
      drawer = page.getByRole('dialog', { name: 'Editar proveedor' });
      await drawer.getByLabel('Plazo de pago (días)').fill('60');
      await drawer.getByLabel('Notas').fill('Condiciones comerciales actualizadas.');
      await drawer.getByRole('button', { name: 'Guardar cambios' }).click();

      const updatedProfile = state.supplierProfiles.find(
        (entry) => entry.supplierCode === 'PROV-001',
      );
      expect(updatedProfile?.paymentTermsDays).toBe(60);
      expect(updatedProfile?.notes).toBe('Condiciones comerciales actualizadas.');
      await drawer.getByRole('button', { name: 'Cerrar' }).click();

      await main.getByRole('button', { name: 'Editar proveedor Proveedor Demo' }).click();
      drawer = page.getByRole('dialog', { name: 'Editar proveedor' });
      await drawer.getByRole('button', { name: 'Bloquear' }).click();

      const blockedProfile = state.supplierProfiles.find(
        (entry) => entry.supplierCode === 'PROV-001',
      );
      expect(blockedProfile?.status).toBe('BLOCKED');
      // El drawer puede seguir abierto con su propio badge; cerrar y asertar en la lista.
      await drawer.getByRole('button', { name: 'Cerrar' }).click();
      await expect(page.getByRole('dialog', { name: 'Editar proveedor' })).toHaveCount(0);
      await expect(
        main.locator('tr').filter({ hasText: 'PROV-001' }).getByText('Bloqueado'),
      ).toBeVisible();
    });

    test('con datos bloqueados edita las condiciones sin enviar contacto ni notas', async ({
      page,
    }) => {
      const state = (page as unknown as { inventoryMockState: InventoryMockState })
        .inventoryMockState;
      state.supplierProfiles = ['002', '003'].map((n) =>
        buildSupplierProfile({
          id: `sp-${n}`,
          supplierCode: `PROV-${n}`,
          partyRefId: `party-${n}`,
          purchasingContactName: null,
          purchasingContactEmail: null,
          purchasingContactPhone: null,
          party: {
            partyRefId: `party-${n}`,
            displayName: 'Datos bloqueados',
            primaryContact: null,
            phone: null,
            email: null,
            city: null,
            status: 'ACTIVE',
            privacyRestricted: true,
          },
        }),
      );

      await page.goto('/dashboard/inventory?tab=suppliers');
      await page
        .locator('main')
        .getByRole('button', { name: 'Editar proveedor Datos bloqueados (PROV-003)' })
        .click();
      const drawer = page.getByRole('dialog', { name: 'Editar proveedor' });
      await expect(
        drawer.getByText('La información de este proveedor está bloqueada'),
      ).toBeVisible();
      await expect(drawer.getByLabel('Contacto de compras')).toHaveCount(0);
      await expect(drawer.getByLabel('Notas')).toHaveCount(0);

      await drawer.getByLabel('Plazo de pago (días)').fill('60');
      const patch = page.waitForRequest((request) => request.method() === 'PATCH');
      await drawer.getByRole('button', { name: 'Guardar cambios' }).click();

      // La API rechaza estas claves aunque lleguen en `null` (409 PRIVACY_DATA_BLOCKED).
      expect(Object.keys((await patch).postDataJSON()).sort()).toEqual([
        'currency',
        'defaultLeadTimeDays',
        'incoterm',
        'paymentTermsDays',
      ]);
    });
  });
});

// R3 de `DataList` (§3.15, ola 5): una sola vista expuesta a 1280 y a 390 px, sin nombres duplicados.
test.describe('Portal Inventario / DataList R3 (ola 5)', () => {
  test.beforeEach(async ({ page }) => {
    const state = createInventoryMockState();
    await setupInventoryMocks(page, state);
    await seedPortalSession(page);
    (page as unknown as { inventoryMockState: InventoryMockState }).inventoryMockState = state;
  });

  test('proveedores: la tabla a 1280 px y las tarjetas a 390 px, sin duplicados', async ({
    page,
  }) => {
    await page.goto('/dashboard/inventory?tab=suppliers');
    await expect(page.locator('main').getByRole('heading', { name: 'Proveedores' })).toBeVisible();

    await expectDataListSingleCopy(page, {
      table: 'Proveedores registrados',
      list: 'Proveedores registrados',
      sample: 'Proveedor Demo',
      rowButton: 'Abrir proveedor Proveedor Demo',
    });
  });

  test('solicitudes de compra: la tabla a 1280 px y las tarjetas a 390 px, sin duplicados', async ({
    page,
  }) => {
    const state = (page as unknown as { inventoryMockState: InventoryMockState })
      .inventoryMockState;
    state.purchaseRequests.unshift(
      buildPurchaseRequest({
        id: 'pr-r3-1',
        requestNumber: 'PR-000700',
        title: 'Compra de prueba R3',
      }),
    );

    await page.goto('/dashboard/inventory');
    const main = page.locator('main');
    await main.getByRole('button', { name: 'Compras' }).click();
    await expect(main.getByRole('group', { name: 'Indicadores de compras' })).toBeVisible();

    await expectDataListSingleCopy(page, {
      table: 'Solicitudes',
      list: 'Solicitudes',
      sample: 'PR-000700',
      rowButton: 'PR-000700',
    });
  });

  test('kardex: la tabla a 1280 px y las tarjetas a 390 px, sin duplicados', async ({ page }) => {
    await page.goto('/dashboard/inventory?tab=stock');
    const main = page.locator('main');
    await main.getByRole('tab', { name: 'Kardex' }).click();
    await expect(main.getByRole('cell', { name: 'Recepción de compra' })).toBeVisible();

    await expectDataListSingleCopy(page, {
      table: 'Movimientos de inventario',
      list: 'Movimientos de inventario',
      sample: 'MOV-000100',
    });
  });
});

/**
 * R3 de `DataList` en el resto de listados de Inventario (ola 5, M5): cada uno con su propia prueba, a 1280 y a
 * 390 px. Kardex, proveedores y solicitudes de compra van arriba. Sesión ADMIN: la lista de bajas por aprobar
 * solo se monta con permiso para aprobar.
 */
const INVENTORY_R3_LISTINGS: Array<{
  name: string;
  open: (
    page: import('@playwright/test').Page,
    main: import('@playwright/test').Locator,
  ) => Promise<void>;
  target: DataListR3Target;
}> = [
  {
    name: 'existencias por producto',
    open: async (page) => {
      await page.goto('/dashboard/inventory?tab=stock');
    },
    target: {
      table: 'Existencias por producto',
      list: 'Existencias por producto',
      sample: 'CAB-DROP',
    },
  },
  {
    name: 'reposición',
    open: async (page, main) => {
      await page.goto('/dashboard/inventory?tab=stock');
      await main.getByRole('tab', { name: 'Reposición' }).click();
    },
    target: {
      table: 'Productos bajo el punto de reorden',
      list: 'Productos bajo el punto de reorden',
      sample: 'CAB-DROP',
    },
  },
  {
    name: 'bodegas',
    open: async (page) => {
      await page.goto('/dashboard/inventory?tab=locations');
    },
    target: { table: 'Bodegas', list: 'Bodegas', sample: 'Custodia técnico' },
  },
  {
    name: 'salidas de bodega',
    open: async (page) => {
      await page.goto('/dashboard/inventory?tab=issues');
    },
    target: { table: 'Salidas', list: 'Salidas', sample: 'Custodia técnico' },
  },
  {
    name: 'conteos físicos',
    open: async (page) => {
      await page.goto('/dashboard/inventory?tab=counts');
    },
    target: { table: 'Conteos', list: 'Conteos', sample: 'CNT-000900' },
  },
  {
    name: 'activos con serial',
    open: async (page) => {
      await page.goto('/dashboard/inventory?tab=assets');
    },
    target: { table: 'Activos con serial', list: 'Activos con serial', sample: 'SN-001' },
  },
  {
    name: 'comodatos de equipos',
    open: async (page, main) => {
      await page.goto('/dashboard/inventory?tab=assets');
      await main.getByRole('tab', { name: 'Comodatos' }).click();
    },
    target: { table: 'Comodatos de equipos', list: 'Comodatos de equipos', sample: 'SN-001' },
  },
  {
    name: 'alertas de vida útil',
    open: async (page, main) => {
      await page.goto('/dashboard/inventory?tab=assets');
      await main.getByRole('tab', { name: 'Vida útil' }).click();
    },
    target: { table: 'Alertas de vida útil', list: 'Alertas de vida útil', sample: 'ONT-HG8245' },
  },
  {
    name: 'historial de bajas',
    open: async (page, main) => {
      await page.goto('/dashboard/inventory');
      await main.getByRole('button', { name: 'Bajas' }).click();
    },
    target: {
      table: 'Historial de solicitudes de baja',
      list: 'Historial de solicitudes de baja',
      sample: 'Completada',
    },
  },
  {
    name: 'bajas por aprobar',
    open: async (page, main) => {
      await page.goto('/dashboard/inventory');
      await main.getByRole('button', { name: 'Bajas' }).click();
    },
    target: {
      table: 'Solicitudes de baja pendientes de aprobación',
      list: 'Solicitudes de baja pendientes de aprobación',
      sample: 'Aprobar',
    },
  },
  {
    name: 'productos del catálogo',
    open: async (page, main) => {
      await page.goto('/dashboard/inventory?tab=catalog');
      await main.getByRole('tab', { name: 'Productos' }).click();
    },
    target: {
      table: 'Productos del catálogo',
      list: 'Productos del catálogo',
      sample: 'CAB-DROP',
    },
  },
  {
    name: 'categorías del catálogo',
    open: async (page, main) => {
      await page.goto('/dashboard/inventory?tab=catalog');
      await main.getByRole('tab', { name: 'Categorías' }).click();
    },
    target: {
      table: 'Categorías del catálogo',
      list: 'Categorías del catálogo',
      sample: 'CPE',
    },
  },
];

test.describe('Portal Inventario / DataList R3 resto de listados (ola 5, M5)', () => {
  test.beforeEach(async ({ page }) => {
    const state = createInventoryMockState();
    state.stockIssues.push({
      id: 'issue-r3-001',
      tenantId: 'tenant-inventory-001',
      type: 'TECHNICIAN_CUSTODY',
      status: 'REQUESTED',
      sourceLocationId: LOC_MAIN,
      destinationLocationId: LOC_TECH,
      destinationRefId: null,
      originRefId: null,
      commercialRefId: null,
      reason: null,
      costCenter: null,
      handoffMethod: null,
      handoffNotes: null,
      handoffAttachments: null,
      createdByUserId: NOC_USER_ID,
      dispatchedByUserId: null,
      closedAt: null,
      stockMovementId: null,
      createdAt: nowIso(-30),
      updatedAt: nowIso(-30),
    });
    state.stockCounts.push({
      id: 'cnt-r3-001',
      tenantId: 'tenant-inventory-001',
      countNumber: 'CNT-000900',
      status: 'COUNTING',
      locationId: LOC_MAIN,
      categoryId: null,
      notes: null,
      createdByUserId: NOC_USER_ID,
      closedByUserId: null,
      closedAt: null,
      stockMovementId: null,
      createdAt: nowIso(-30),
      updatedAt: nowIso(-30),
    });
    state.loans.push({
      id: 'loan-r3-001',
      serializedAssetId: ASSET_ID,
      subscriberRefId: SUBSCRIBER_REF_ID,
      contractRefId: CONTRACT_REF_ID,
      installedAt: nowIso(-60),
      removedAt: null,
      executionOrderRefId: EXECUTION_ORDER_REF_ID,
      stockMovementId: 'mov-r3-001',
      status: 'abierto',
    });
    const writeOffBase = {
      tenantId: 'tenant-inventory-001',
      reason: 'DAMAGED',
      requestedByUserId: NOC_USER_ID,
      approvedByUserId: null,
      approvedAt: null,
      rejectedByUserId: null,
      rejectedAt: null,
      rejectionNotes: null,
      stockMovementId: null,
      notes: null,
      idempotencyKey: null,
      createdAt: nowIso(-20),
      updatedAt: nowIso(-20),
    };
    state.writeOffs.push(
      {
        ...writeOffBase,
        id: 'wo-r3-history',
        serializedAssetId: null,
        itemId: ITEM_CONSUMABLE_ID,
        locationId: LOC_MAIN,
        quantity: '1',
        status: 'COMPLETED',
        approvedByUserId: ADMIN_USER_ID,
        approvedAt: nowIso(-10),
      },
      {
        ...writeOffBase,
        id: 'wo-r3-pending',
        serializedAssetId: ASSET_ID,
        itemId: null,
        locationId: LOC_MAIN,
        quantity: '1',
        status: 'PENDING_APPROVAL',
      },
    );
    await setupInventoryMocks(page, state, { role: 'ADMIN' });
    await seedPortalSession(page, { role: 'ADMIN' });
  });

  for (const listing of INVENTORY_R3_LISTINGS) {
    test(`${listing.name}: la tabla a 1280 px y las tarjetas a 390 px, sin duplicados`, async ({
      page,
    }) => {
      const main = page.locator('main');
      await listing.open(page, main);
      await expect(
        main.getByText(listing.target.sample).filter({ visible: true }).first(),
      ).toBeVisible();
      await expectDataListSingleCopy(page, listing.target);
    });
  }
});

test.describe('Portal Inventario / objetivos táctiles (ola 5)', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test('proveedores: los controles de la lista miden al menos 44 px', async ({ page }) => {
    const state = createInventoryMockState();
    await setupInventoryMocks(page, state);
    await seedPortalSession(page);

    await page.goto('/dashboard/inventory?tab=suppliers');
    const list = page.getByRole('list', { name: 'Proveedores registrados' });
    await expect(list).toBeVisible();
    await expectTouchTargets(list);
  });
});

/**
 * Botones de texto `size="lg"` de Compras y Salidas (contrato DS v2.38 §2.5, CA-5): 44 px con cualquier
 * puntero. Se mide con puntero fino (1280 px, el `page` por defecto) y, como control de la medida, con
 * puntero táctil (390 px).
 */
for (const { pointer, label, use } of [
  { pointer: 'fine', label: 'puntero fino', use: {} },
  {
    pointer: 'coarse',
    label: 'puntero táctil',
    use: { hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } },
  },
] as const) {
  test.describe(`Portal Inventario / botones lg de 44 px con ${label} (v2.38)`, () => {
    test.use(use);

    test.beforeEach(async ({ page }) => {
      const state = createInventoryMockState();
      await setupInventoryMocks(page, state);
      await seedPortalSession(page);
    });

    test('Compras: las fases del workbench de solicitud', async ({ page }) => {
      // Enlace directo: bajo `lg` el menú de secciones es un cajón y no hay botón «Compras» a la vista.
      await page.goto('/dashboard/inventory?tab=purchasing');
      const main = page.locator('main');
      await expect(main.getByRole('group', { name: 'Indicadores de compras' })).toBeVisible();
      // El número de la solicitud abre el workbench a cualquier ancho; «Abrir» solo existe en la tabla.
      await main
        .getByRole('button', { name: /^PR-\d+$/u })
        .first()
        .click();

      const phases = page
        .getByRole('dialog', { name: 'Trabajar solicitud' })
        .getByRole('navigation', { name: 'Fase del flujo' })
        .getByRole('button');
      await expect(phases.first()).toBeVisible();
      const names = await phases.allTextContents();
      expect(names, 'el workbench muestra sus tres fases').toHaveLength(3);
      await expectControlHeights(
        page,
        pointer,
        Object.fromEntries(names.map((name, index) => [`Fase ${name}`, phases.nth(index)])),
      );
    });

    test('Salidas: «Modificar» y «Quitar» de una línea del borrador', async ({ page }) => {
      // Enlace directo: bajo `lg` el menú de secciones es un cajón y no hay botón «Salidas» a la vista.
      await page.goto('/dashboard/inventory?tab=issues');
      const main = page.locator('main');
      await main.getByRole('button', { name: 'Crear salida' }).first().click();
      await expect(main.getByRole('heading', { name: 'Nueva salida' })).toBeVisible();
      await selectComboboxOption(
        page,
        main.getByRole('combobox', { name: 'Tipo' }),
        'Entrega a técnico',
      );
      await selectComboboxOption(
        page,
        main.getByRole('combobox', { name: 'Origen' }),
        'BOD-01 · Bodega principal (Bodega principal)',
      );
      await selectComboboxOption(
        page,
        main.getByRole('combobox', { name: 'Destino' }),
        'TEC-01 · Custodia técnico (Técnico en campo)',
      );
      await waitForIssueSourceMaterial(main);
      await addIssueCatalogItemsToDraft(page, main, [/Seleccionar .*CAB-DROP/i]);

      // Bajo `md` el borrador pasa a un segundo paso («Revisar selección»); a 1280 px ya está a la vista.
      const review = main.getByRole('button', { name: 'Revisar selección' });
      if (await review.isVisible()) await review.click();

      const draft = main.getByRole('tabpanel', { name: 'Salidas' });
      await expectControlHeights(page, pointer, {
        'Modificar (línea del borrador)': draft.getByRole('button', { name: 'Modificar' }),
        'Quitar (línea del borrador)': draft.getByRole('button', { name: 'Quitar' }),
      });
    });
  });
}

/**
 * Espera a que no quede ninguna transición ni animación en marcha en `target` ni en sus ancestros
 * (`transition-colors` de 150 ms del enlace al cambiar de tema). `getAnimations()` fuerza el recálculo de
 * estilos, así que ve la transición aunque aún no se haya pintado un fotograma: medir antes lee un color a medias.
 */
async function expectNoRunningAnimations(target: import('@playwright/test').Locator) {
  await expect
    .poll(() =>
      target.evaluate((element) => {
        let running = 0;
        for (let node: Element | null = element; node; node = node.parentElement) {
          running += node.getAnimations().length;
        }
        return running;
      }),
    )
    .toBe(0);
}

/**
 * Contraste del enlace «PR-…» sobre la fila seleccionada (contrato DS v2.38 d.1): `link` dentro de
 * `TableRow selected` usa `iwana-secondary-800` en claro y `iwana-secondary-400` en oscuro. Se mide en el
 * navegador con `getComputedStyle` (texto) y el fondo efectivo de la fila a 1280 px.
 */
test.describe('Portal Inventario / contraste del enlace en la fila seleccionada (v2.38 d.1)', () => {
  test.beforeEach(async ({ page }) => {
    const state = createInventoryMockState();
    await setupInventoryMocks(page, state);
    await seedPortalSession(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/dashboard/inventory?tab=purchasing');
    await expect(
      page.locator('main').getByRole('group', { name: 'Indicadores de compras' }),
    ).toBeVisible();
    // Abrir el workbench deja la fila de la solicitud seleccionada (`aria-selected`) bajo la capa.
    await page
      .locator('main')
      .getByRole('button', { name: /^PR-\d+$/u })
      .first()
      .click();
    await expect(page.getByRole('dialog', { name: 'Trabajar solicitud' })).toBeVisible();
    await page.mouse.move(0, 0);
  });

  for (const { theme, min } of [
    { theme: 'claro', min: 6.29 },
    { theme: 'oscuro', min: 9.16 },
  ] as const) {
    test(`tema ${theme}: el enlace mide al menos ${min}:1`, async ({ page }) => {
      await page.evaluate(
        (dark) => document.documentElement.classList.toggle('dark', dark),
        theme === 'oscuro',
      );
      const row = page.locator('main tr[aria-selected="true"]');
      await expect(row, 'una fila seleccionada').toHaveCount(1);
      const link = row.getByRole('button', { name: /^PR-\d+$/u });
      await expectNoRunningAnimations(link);
      const measured = await measureContrast(link, row);
      console.log(`[contraste-d1] ${theme} 1280 px · ${JSON.stringify(measured)}`);
      // El contrato da las razones redondeadas a dos decimales (6,29 es 6,2891 sin redondear).
      expect(Math.round(measured.ratio * 100) / 100).toBeGreaterThanOrEqual(min);
    });
  }
});

/**
 * Extensión de d.1 a `DataListItem selected` (contrato DS v2.38, §3.1): la tarjeta seleccionada bajo `md`
 * usa `iwana-secondary-800` en claro y `iwana-secondary-400` en oscuro para el enlace «PR-…». Se mide a 390 px.
 */
test.describe('Portal Inventario / contraste del enlace en la tarjeta seleccionada (v2.38 d.1, 390 px)', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test.beforeEach(async ({ page }) => {
    const state = createInventoryMockState();
    await setupInventoryMocks(page, state);
    await seedPortalSession(page);
    await page.goto('/dashboard/inventory?tab=purchasing');
    await expect(
      page.locator('main').getByRole('group', { name: 'Indicadores de compras' }),
    ).toBeVisible();
    // Abrir el workbench deja la tarjeta de la solicitud seleccionada (`data-selected`) bajo la capa.
    await page
      .locator('main')
      .getByRole('button', { name: /^PR-\d+$/u })
      .first()
      .click();
    await expect(page.getByRole('dialog', { name: 'Trabajar solicitud' })).toBeVisible();
  });

  for (const { theme, min } of [
    { theme: 'claro', min: 6.29 },
    { theme: 'oscuro', min: 9.16 },
  ] as const) {
    test(`tema ${theme}: el enlace mide al menos ${min}:1`, async ({ page }) => {
      await page.evaluate(
        (dark) => document.documentElement.classList.toggle('dark', dark),
        theme === 'oscuro',
      );
      const card = page.locator('main article[data-selected="true"]');
      await expect(card, 'una tarjeta seleccionada').toHaveCount(1);
      const link = card.getByRole('button', { name: /^PR-\d+$/u });
      await expectNoRunningAnimations(link);
      const measured = await measureContrast(link, card);
      console.log(`[contraste-d1-tarjeta] ${theme} 390 px · ${JSON.stringify(measured)}`);
      expect(Math.round(measured.ratio * 100) / 100).toBeGreaterThanOrEqual(min);
    });
  }
});

test.describe('Portal Inventario / inercia del shell (ola 5, M4)', () => {
  test.beforeEach(async ({ page }) => {
    const state = createInventoryMockState();
    await setupInventoryMocks(page, state);
    await seedPortalSession(page);
    await page.setViewportSize({ width: 1280, height: 800 });
  });

  /**
   * Sección → Inicio (menú) → Atrás: la sección vuelve montada y «Adelante» la desmonta con la capa
   * abierta. Se entra por URL: cambiar de sección crea historial y borraría la entrada «Adelante».
   */
  async function openWithForwardExit(page: import('@playwright/test').Page, url: string) {
    await page.goto(url);
    await expect(page.locator('main').getByRole('button', { name: 'Compras' })).toBeVisible();
    await page.locator('#sidebar').getByRole('link', { name: 'Inicio', exact: true }).click();
    await expect(page).toHaveURL(/\/dashboard$/);
    await page.goBack();
    await expect(page).toHaveURL(/\/dashboard\/inventory/);
  }

  const leaveWithForward = (page: import('@playwright/test').Page) => async () => {
    await page.goForward();
    await expect(page).toHaveURL(/\/dashboard$/);
  };

  test('detalle de ítem de stock: inerta el shell, lo libera al cerrar y al salir, y devuelve el foco', async ({
    page,
  }) => {
    const main = page.locator('main');
    await openWithForwardExit(page, '/dashboard/inventory?tab=stock');
    await expect(stockRow(main, 'CAB-DROP')).toBeVisible();

    await expectShellLayerCycle(page, {
      trigger: main.getByRole('button', { name: 'Más acciones de Cable drop' }),
      open: async () => {
        await page.keyboard.press('Enter');
        await expect(page.getByRole('menuitem', { name: 'Ver detalle' })).toBeFocused();
        await page.keyboard.press('Enter');
      },
      layer: page.getByRole('dialog'),
      close: async () => {
        await page.getByRole('button', { name: /^Cerrar /u }).click();
      },
      unmount: leaveWithForward(page),
    });
  });

  test('catálogo: «Editar producto» inerta el shell, lo libera con Escape y al salir, y devuelve el foco', async ({
    page,
  }) => {
    const main = page.locator('main');
    await openWithForwardExit(page, '/dashboard/inventory?tab=catalog');
    await main.getByRole('tab', { name: 'Productos' }).click();
    await expect(main.getByText('Catálogo de productos')).toBeVisible();

    await expectShellLayerCycle(page, {
      trigger: main.getByRole('button', { name: /^Editar producto /u }).first(),
      layer: page.getByRole('dialog', { name: 'Editar producto' }),
      close: async () => {
        await page.keyboard.press('Escape');
      },
      unmount: leaveWithForward(page),
    });
  });

  test('Compras: el workbench de solicitud inerta el shell, lo libera al cerrar y al salir, y devuelve el foco', async ({
    page,
  }) => {
    const main = page.locator('main');
    await openWithForwardExit(page, '/dashboard/inventory?tab=purchasing');
    await expect(main.getByRole('group', { name: 'Indicadores de compras' })).toBeVisible();

    await expectShellLayerCycle(page, {
      trigger: main.getByRole('button', { name: 'Abrir' }).first(),
      layer: page.getByRole('dialog', { name: 'Trabajar solicitud' }),
      close: async () => {
        await page.getByRole('button', { name: 'Cerrar Trabajar solicitud' }).click();
      },
      unmount: leaveWithForward(page),
    });
  });
});

test.describe('Portal Inventario / entrada directa a una sección', () => {
  test.beforeEach(async ({ page }) => {
    const state = createInventoryMockState();
    await setupInventoryMocks(page, state, { role: 'ADMIN' });
    await seedPortalSession(page, { role: 'ADMIN' });
    (page as unknown as { inventoryMockState: InventoryMockState }).inventoryMockState = state;
  });

  /** La vista previa de productos no trae el de la fila: la sección debe pedirlo. */
  const emptyItemPreview = (page: import('@playwright/test').Page) =>
    page.route(/\/inventory\/items\?/, (route) =>
      route.fulfill({ json: { data: [], meta: { nextCursor: null, total: 0 } } }),
    );

  test('Conteos nombra la bodega y no muestra su identificador', async ({ page }) => {
    const state = (page as unknown as { inventoryMockState: InventoryMockState })
      .inventoryMockState;
    state.stockCounts.push({
      id: 'cnt-directo',
      tenantId: 'tenant-inventory-001',
      countNumber: 'CNT-000901',
      status: 'COUNTING',
      locationId: LOC_MAIN,
      categoryId: null,
      createdAt: nowIso(-30),
      updatedAt: nowIso(-30),
    });

    await page.goto('/dashboard/inventory?tab=counts');
    const row = page.locator('main').getByTestId('count-row-cnt-directo');

    await expect(row).toContainText('Bodega principal');
    await expect(row).not.toContainText(LOC_MAIN);
  });

  test('Comodatos identifica un equipo que no está en la vista previa', async ({ page }) => {
    const state = (page as unknown as { inventoryMockState: InventoryMockState })
      .inventoryMockState;
    await emptyItemPreview(page);
    for (let index = 0; index < 24; index += 1) {
      state.serializedAssets.push(
        buildSerializedAsset({ id: `asset-bulk-${index}`, serialNumber: `SN-BULK-${index}` }),
      );
    }
    state.loans.push({
      id: 'loan-directo',
      serializedAssetId: 'asset-bulk-23',
      subscriberRefId: SUBSCRIBER_REF_ID,
      contractRefId: null,
      installedAt: nowIso(-60),
      removedAt: null,
      status: 'abierto',
    });

    await page.goto('/dashboard/inventory?tab=assets');
    const main = page.locator('main');
    await main.getByRole('tab', { name: 'Comodatos' }).click();
    const table = main.getByRole('table', { name: 'Comodatos de equipos' });

    await expect(table).toContainText('ONT-HG8245 · SN-BULK-23');
    await expect(table).not.toContainText(/Sin SKU|Sin serial/);
  });

  test('Compras nombra el producto de las líneas de una solicitud', async ({ page }) => {
    const state = (page as unknown as { inventoryMockState: InventoryMockState })
      .inventoryMockState;
    await emptyItemPreview(page);
    state.purchaseRequestLines.push({
      id: 'prl-directo',
      tenantId: 'tenant-inventory-001',
      purchaseRequestId: PR_SEED_ID,
      inventoryItemId: ITEM_ID,
      freeTextDescription: null,
      quantityRequested: '2',
      unitOfMeasure: 'UND',
      lineStatus: 'OPEN',
      sourceKind: 'INVENTORY_ITEM',
      suggestedPartyRefId: null,
      createdAt: nowIso(-1000),
      updatedAt: nowIso(-1000),
    });

    await page.goto('/dashboard/inventory?tab=purchasing');
    await page.locator('main').getByRole('button', { name: 'Abrir' }).first().click();
    const workbench = page.getByRole('dialog').filter({ hasText: 'Trabajar solicitud' });
    // Una aprobada abre en Adjudicación; las líneas están en Preparar.
    await workbench.getByRole('button', { name: 'Preparar' }).click();
    await workbench.getByRole('tab', { name: 'Líneas' }).click();

    await expect(workbench.getByText(/ONT Huawei HG8245/).first()).toBeVisible();
  });

  test('al entrar directo muestra producto y ubicación, y «Cargar más» suma filas', async ({
    page,
  }) => {
    const state = (page as unknown as { inventoryMockState: InventoryMockState })
      .inventoryMockState;
    for (let index = 0; index < 24; index += 1) {
      state.serializedAssets.push(
        buildSerializedAsset({ id: `asset-bulk-${index}`, serialNumber: `SN-BULK-${index}` }),
      );
    }
    state.serializedAssets[1]!.currentLocationId = null;
    const total = state.serializedAssets.length;

    await page.goto('/dashboard/inventory?tab=assets');
    const table = page.locator('main').getByRole('table', { name: 'Activos con serial' });
    const rows = table.locator('tbody tr');

    await expect(rows).toHaveCount(20);
    await expect(rows.first()).toContainText('ONT Huawei HG8245');
    await expect(rows.first()).toContainText('Bodega principal');
    await expect(rows.nth(1)).toContainText('Sin ubicación');
    await expect(table).not.toContainText(/Cargando|no disponible|no encontrado/);

    await page.locator('main').getByRole('button', { name: 'Cargar más' }).click();

    await expect(rows).toHaveCount(total);
    await expect(rows.first()).toContainText('SN-001');
    await expect(table).toContainText('SN-BULK-23');
  });
});

test.describe('Portal Inventario / Conteos', () => {
  test('crea conteo, captura cantidades y cierra como ADMIN', async ({ page }) => {
    const state = createInventoryMockState();
    await setupInventoryMocks(page, state, { role: 'ADMIN' });
    await seedPortalSession(page, { role: 'ADMIN' });

    await page.goto('/dashboard/inventory?tab=counts');
    const main = page.locator('main');

    await expect(main.getByRole('button', { name: 'Conteos', exact: true })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(main.getByRole('heading', { name: 'Conteos físicos' })).toBeVisible();

    await main.getByRole('button', { name: 'Nuevo conteo' }).first().click();
    await selectComboboxOption(
      page,
      main.getByRole('combobox', { name: 'Bodega', exact: true }),
      'Bodega principal — BOD-01',
    );
    await main.getByRole('button', { name: 'Iniciar conteo' }).click();

    await expect(main.getByRole('heading', { name: 'CNT-000001' })).toBeVisible();
    await expect(main.getByRole('cell', { name: 'CAB-DROP', exact: true }).first()).toBeVisible();

    await main.getByLabel('Cantidad contada CAB-DROP').fill('7');
    await main.getByRole('button', { name: 'Guardar cantidades' }).click();
    await expect(
      main.locator('tr').filter({ hasText: 'CAB-DROP' }).getByText('-1', { exact: true }),
    ).toBeVisible();

    await main.getByRole('button', { name: 'Cerrar conteo' }).click();
    const confirmation = page.getByRole('alertdialog', { name: 'Cerrar conteo' });
    await expect(confirmation.getByRole('button', { name: 'Volver' })).toBeFocused();
    await confirmation.getByRole('button', { name: 'Cerrar conteo' }).click();

    await expect(main.getByRole('heading', { name: 'Conteos físicos' })).toBeVisible();
    await expect(main.getByText('CNT-000001').filter({ visible: true })).toBeVisible();
    await expect(
      main.locator('tr').filter({ hasText: 'CNT-000001' }).getByText('Cerrado', { exact: true }),
    ).toBeVisible();

    expect(state.stockCounts[0]?.status).toBe('CLOSED');
    expect(state.adjustmentCount).toBe(1);
    expect(state.movements[0]?.originContext).toBe('inventory.cycle-count');
    expect(state.movements[0]?.adjustmentReason).toBe('CYCLE_COUNT');
  });

  test('NOC captura y cancela, pero no ve Cerrar conteo', async ({ page }) => {
    const state = createInventoryMockState();
    await setupInventoryMocks(page, state, { role: 'NOC' });
    await seedPortalSession(page, { role: 'NOC' });

    await page.goto('/dashboard/inventory?tab=counts');
    const main = page.locator('main');

    await main.getByRole('button', { name: 'Nuevo conteo' }).first().click();
    await selectComboboxOption(
      page,
      main.getByRole('combobox', { name: 'Bodega', exact: true }),
      'Bodega principal — BOD-01',
    );
    await main.getByRole('button', { name: 'Iniciar conteo' }).click();

    await expect(main.getByRole('heading', { name: 'CNT-000001' })).toBeVisible();
    await main.getByLabel('Cantidad contada CAB-DROP').fill('8');
    await main.getByRole('button', { name: 'Guardar cantidades' }).click();

    await expect(main.getByRole('button', { name: 'Cerrar conteo' })).toHaveCount(0);
    await main.getByRole('button', { name: 'Cancelar conteo' }).click();
    const confirmation = page.getByRole('alertdialog', { name: 'Cancelar conteo' });
    await expect(confirmation.getByRole('button', { name: 'Volver' })).toBeFocused();
    await confirmation.getByRole('button', { name: 'Cancelar conteo' }).click();

    await expect(main.getByRole('heading', { name: 'Conteos físicos' })).toBeVisible();
    await expect(
      main.locator('tr').filter({ hasText: 'CNT-000001' }).getByText('Cancelado', { exact: true }),
    ).toBeVisible();
    expect(state.stockCounts[0]?.status).toBe('CANCELLED');
    expect(state.adjustmentCount).toBe(0);
  });
});

test.describe('Portal Inventario / Reservas (Fase 03B)', () => {
  test.beforeEach(async ({ page }) => {
    const state = createInventoryMockState();
    seedReservationsMockState(state);
    await setupInventoryMocks(page, state, { role: 'ADMIN' });
    await seedPortalSession(page, { role: 'ADMIN' });
    (page as unknown as { inventoryMockState: InventoryMockState }).inventoryMockState = state;
  });

  test('muestra disponible restando reservado y compromete al crear salida', async ({ page }) => {
    const state = (page as unknown as { inventoryMockState: InventoryMockState })
      .inventoryMockState;

    await page.goto('/dashboard/inventory?tab=stock');
    const main = page.locator('main');

    await expect(stockRow(main, 'CAB-DROP')).toContainText('20 unidades');
    await expect(stockRow(main, 'CAB-DROP')).toContainText('2 reservadas');

    await createConsumableSaleIssue(page, main, '5');
    await expect(
      main.getByText('Salida creada. Puedes despacharla cuando esté lista.'),
    ).toBeVisible();

    const cabBalance = state.balances.find((balance) => balance.id === 'bal-003');
    expect(parseInventoryQty(cabBalance?.quantityOnHand)).toBe(20);
    expect(parseInventoryQty(cabBalance?.quantityReserved)).toBe(7);

    await main.getByRole('button', { name: 'Existencias', exact: true }).click();
    await expect(stockRow(main, 'CAB-DROP')).toContainText('20 unidades');
    await expect(stockRow(main, 'CAB-DROP')).toContainText('7 reservadas');

    await main.getByRole('button', { name: 'Desglose de Cable drop' }).click();
    const region = main.getByRole('region', { name: 'Desglose de Cable drop' });
    await expect(region.getByText('Bodega principal')).toBeVisible();
    await expect(region.getByText('13 disponibles ·')).toBeVisible();
  });

  test('rechaza transferencia sobre stock comprometido', async ({ page }) => {
    const state = (page as unknown as { inventoryMockState: InventoryMockState })
      .inventoryMockState;

    await page.goto('/dashboard/inventory?tab=stock');
    const main = page.locator('main');

    await createConsumableSaleIssue(page, main, '18');
    await expect(
      main.getByText('Salida creada. Puedes despacharla cuando esté lista.'),
    ).toBeVisible();

    const cabBalance = state.balances.find((balance) => balance.id === 'bal-003');
    expect(parseInventoryQty(cabBalance?.quantityReserved)).toBe(20);
    expect(getAggregateBalanceTotals(state, ITEM_CONSUMABLE_ID, LOC_MAIN, null).available).toBe(0);

    const transferResult = await page.evaluate(
      async ({ itemId, sourceLocationId, destinationLocationId }) => {
        const token = window.localStorage.getItem('iwana.portal.access-token');
        const tenantSlug = window.localStorage.getItem('iwana.portal.tenant-slug');
        const response = await fetch('/api/v1/inventory/transfers', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token ?? ''}`,
            'X-Tenant-Slug': tenantSlug ?? '',
          },
          body: JSON.stringify({
            itemId,
            sourceLocationId,
            destinationLocationId,
            quantity: 1,
            handoffReference: 'E2E-RESERVA-TRANSFER',
          }),
        });
        const payload = (await response.json()) as { message?: string };
        return { status: response.status, message: payload.message ?? '' };
      },
      {
        itemId: ITEM_CONSUMABLE_ID,
        sourceLocationId: LOC_MAIN,
        destinationLocationId: LOC_TECH,
      },
    );

    expect(transferResult.status).toBe(400);
    expect(transferResult.message).toMatch(/disponible|comprometid/i);
    expect(state.transferCount).toBe(0);
  });

  async function fillCableIssue(page: import('@playwright/test').Page) {
    await page.goto('/dashboard/inventory?tab=locations');
    const main = page.locator('main');
    await openStockIssueComposer(main);
    await selectComboboxOption(
      page,
      main.getByRole('combobox', { name: 'Tipo' }),
      'Entrega a técnico',
    );
    await selectComboboxOption(
      page,
      main.getByRole('combobox', { name: 'Origen' }),
      'BOD-01 · Bodega principal (Bodega principal)',
    );
    await selectComboboxOption(
      page,
      main.getByRole('combobox', { name: 'Destino' }),
      'TEC-01 · Custodia técnico (Técnico en campo)',
    );
    await addIssueCatalogItemsToDraft(page, main, [/Seleccionar .*CAB-DROP/i]);
    await main.getByLabel(/Cantidad Cable drop/i).fill('2');
    return main;
  }

  test('reintentar una salida sin respuesta no crea otra', async ({ page }) => {
    const state = (page as unknown as { inventoryMockState: InventoryMockState })
      .inventoryMockState;
    const main = await fillCableIssue(page);
    const initialIssues = state.stockIssues.length;
    const submit = main.getByRole('button', { name: 'Crear salida' });

    state.dropNextResponse = 'issue';
    await submit.click();
    await expect(main.getByText('No se pudo crear la salida')).toBeVisible();
    expect(state.stockIssues).toHaveLength(initialIssues + 1);

    await submit.click();
    await expect(
      main.getByText('Salida creada. Puedes despacharla cuando esté lista.'),
    ).toBeVisible();
    expect(state.stockIssues).toHaveLength(initialIssues + 1);
  });

  test('el 409 de una salida ya registrada se ve en el formulario', async ({ page }) => {
    const state = (page as unknown as { inventoryMockState: InventoryMockState })
      .inventoryMockState;
    const main = await fillCableIssue(page);
    const initialIssues = state.stockIssues.length;
    const submit = main.getByRole('button', { name: 'Crear salida' });

    state.dropNextResponse = 'issue';
    await submit.click();
    await expect(main.getByText('No se pudo crear la salida')).toBeVisible();
    await main.getByLabel(/Cantidad Cable drop/i).fill('3');
    await submit.click();

    await expect(main.getByText(/Esta salida ya se registró con otros datos/)).toHaveCount(1);
    await expect(main.getByText(/Para liberar material/)).toHaveCount(0);
    await expect(main.getByText(/No fue posible cargar/)).toHaveCount(0);
    await expect(main.getByLabel(/Cantidad Cable drop/i)).toHaveValue('3');

    await main.getByRole('button', { name: 'Volver al listado' }).click();
    await page
      .getByRole('alertdialog', { name: 'Descartar cambios' })
      .getByRole('button', { name: 'Descartar cambios' })
      .click();
    // Encabezado más una fila por salida: la registrada ya aparece sin refrescar a mano.
    await expect(main.getByRole('table').getByRole('row')).toHaveCount(initialIssues + 2);
    await expect(main.getByText(/Esta salida ya se registró/)).toHaveCount(0);
    expect(state.stockIssues).toHaveLength(initialIssues + 1);
  });

  async function fillReturnForm(
    page: import('@playwright/test').Page,
    main: import('@playwright/test').Locator,
    product = 'CAB-DROP · Cable drop',
  ) {
    await selectComboboxOption(
      page,
      main.getByRole('combobox', { name: 'Producto' }).nth(1),
      product,
    );
    await selectComboboxOption(
      page,
      main.getByRole('combobox', { name: 'Bodega de origen' }),
      'TEC-01 · Custodia técnico',
    );
    await selectComboboxOption(
      page,
      main.getByRole('combobox', { name: 'Bodega de destino' }),
      'BOD-01 · Bodega principal',
    );
  }

  /** La API no recibe desde un origen sin existencia. */
  function stockTechnician(page: import('@playwright/test').Page, itemId: string) {
    const state = (page as unknown as { inventoryMockState: InventoryMockState })
      .inventoryMockState;
    addOnHand(state, itemId, LOC_TECH, null, 'NEW', 5);
  }

  async function openReturnForm(page: import('@playwright/test').Page) {
    stockTechnician(page, ITEM_CONSUMABLE_ID);
    await page.goto('/dashboard/inventory?tab=movements');
    const main = page.locator('main');
    await fillReturnForm(page, main);
    return { main, submit: main.getByRole('button', { name: 'Registrar devolución' }) };
  }

  test('reintentar una devolución sin respuesta deja una sola', async ({ page }) => {
    const state = (page as unknown as { inventoryMockState: InventoryMockState })
      .inventoryMockState;
    const { main, submit } = await openReturnForm(page);

    state.dropNextResponse = 'return';
    await submit.click();
    await expect(main.getByText('No fue posible registrar el movimiento')).toBeVisible();
    await submit.click();

    await expect(main.getByText('Esta devolución ya estaba registrada: MOV-000011.')).toBeVisible();
    expect(state.returnCount).toBe(1);
  });

  test('dos devoluciones seguidas iguales crean dos movimientos', async ({ page }) => {
    const state = (page as unknown as { inventoryMockState: InventoryMockState })
      .inventoryMockState;
    const { main, submit } = await openReturnForm(page);
    const sent: string[] = [];
    page.on('request', (request) => {
      if (request.url().includes('/inventory/returns') && request.method() === 'POST') {
        sent.push(String(request.postDataJSON().idempotencyKey));
      }
    });

    await submit.click();
    await expect(main.getByText(/Devolución registrada.*MOV-000011/)).toBeVisible();

    await fillReturnForm(page, main);
    // Dos clics en la misma tarea, antes de que el botón se pinte bloqueado.
    await submit.evaluate((button: HTMLButtonElement) => {
      button.click();
      button.click();
    });
    await expect(main.getByText(/Devolución registrada.*MOV-000012/)).toBeVisible();

    expect(state.returnCount).toBe(2);
    expect(sent).toHaveLength(2);
    expect(new Set(sent).size).toBe(2);
  });

  test('el 409 de una devolución se ve y, al cambiar un dato, se registra otra', async ({
    page,
  }) => {
    const state = (page as unknown as { inventoryMockState: InventoryMockState })
      .inventoryMockState;
    const { main, submit } = await openReturnForm(page);
    const quantity = main.getByLabel('Cantidad').nth(1);
    const conflict = main.getByText(/Esta devolución ya se registró como MOV-000011/);

    state.dropNextResponse = 'return';
    await submit.click();
    await expect(main.getByText('No fue posible registrar el movimiento')).toBeVisible();
    await quantity.fill('2');
    await submit.click();
    await expect(conflict).toBeVisible();
    await expect(quantity).toHaveValue('2');

    await submit.click();
    await expect(conflict).toBeVisible();
    expect(state.returnCount).toBe(1);

    await main.getByLabel('Notas').nth(1).fill('Segunda devolución');
    await submit.click();
    await expect(main.getByText(/Devolución registrada.*MOV-000012/)).toBeVisible();
    expect(state.returnCount).toBe(2);
  });

  async function openSaleForm(page: import('@playwright/test').Page) {
    await page.goto('/dashboard/inventory?tab=movements');
    const main = page.locator('main');
    const submit = main.getByRole('button', { name: 'Registrar venta' });
    const fill = async () => {
      await selectComboboxOption(
        page,
        main.getByRole('combobox', { name: 'Producto' }).first(),
        'CAB-DROP · Cable drop',
      );
      await selectComboboxOption(
        page,
        main.getByRole('combobox', { name: 'Ubicación' }),
        'BOD-01 · Bodega principal',
      );
      await main.getByLabel('Referencia comercial').fill('OT-E2E-01');
    };
    await fill();
    return { main, submit, fill };
  }

  test('dos ventas iguales seguidas crean dos movimientos', async ({ page }) => {
    const state = (page as unknown as { inventoryMockState: InventoryMockState })
      .inventoryMockState;
    const { main, submit, fill } = await openSaleForm(page);

    await submit.click();
    await expect(main.getByText(/Venta registrada.*MOV-000021/)).toBeVisible();
    await fill();
    await submit.click();
    await expect(main.getByText(/Venta registrada.*MOV-000022/)).toBeVisible();
    expect(state.saleCount).toBe(2);
  });

  test('reintentar una venta sin respuesta deja una sola', async ({ page }) => {
    const state = (page as unknown as { inventoryMockState: InventoryMockState })
      .inventoryMockState;
    const { main, submit } = await openSaleForm(page);

    state.dropNextResponse = 'sale';
    await submit.click();
    await expect(main.getByText('No fue posible registrar el movimiento')).toBeVisible();
    await submit.click();

    await expect(main.getByText('Esta venta ya estaba registrada: MOV-000021.')).toBeVisible();
    expect(state.saleCount).toBe(1);
  });

  test('la venta de un equipo exige su serial y vende una unidad', async ({ page }) => {
    const state = (page as unknown as { inventoryMockState: InventoryMockState })
      .inventoryMockState;
    const onHandAtMain = () => getAggregateBalanceTotals(state, ITEM_ID, LOC_MAIN, null).onHand;
    const before = onHandAtMain();
    await page.goto('/dashboard/inventory?tab=movements');
    const main = page.locator('main');
    const submit = main.getByRole('button', { name: 'Registrar venta' });
    await selectComboboxOption(
      page,
      main.getByRole('combobox', { name: 'Producto' }).first(),
      'ONT-HG8245 · ONT Huawei HG8245',
    );
    await selectComboboxOption(
      page,
      main.getByRole('combobox', { name: 'Ubicación' }),
      'BOD-01 · Bodega principal',
    );
    await main.getByLabel('Referencia comercial').fill('OT-E2E-02');

    const serial = main.getByRole('textbox', { name: 'Serial', exact: true });
    await expect(serial).toHaveAttribute('required', '');
    await expect(main.getByLabel('Cantidad').first()).toHaveValue('1');
    await expect(main.getByLabel('Cantidad').first()).toHaveAttribute('readonly', '');
    await expect(submit).toBeDisabled();
    await serial.fill('SN-001');
    const sent = page.waitForRequest(
      (request) =>
        request.url().includes('/inventory/movements/sale') && request.method() === 'POST',
    );
    await submit.click();

    expect((await sent).postDataJSON()).toMatchObject({ serialNumber: 'SN-001', quantity: 1 });
    await expect(main.getByText(/Venta registrada.*MOV-000021/)).toBeVisible();
    expect(onHandAtMain()).toBe(before - 1);
  });

  async function openEquipmentWriteOff(page: import('@playwright/test').Page) {
    await page.goto('/dashboard/inventory?tab=writeoffs');
    const main = page.locator('main');
    await selectComboboxOption(
      page,
      main.getByRole('combobox', { name: 'Producto' }),
      'ONT-HG8245 · ONT Huawei HG8245',
    );
    await selectComboboxOption(
      page,
      main.getByRole('combobox', { name: 'Ubicación' }),
      'BOD-01 · Bodega principal',
    );
    return { main, submit: main.getByRole('button', { name: 'Solicitar baja' }) };
  }

  test('la baja de un equipo lo elige por serial y es de una unidad', async ({ page }) => {
    const state = (page as unknown as { inventoryMockState: InventoryMockState })
      .inventoryMockState;
    const { main, submit } = await openEquipmentWriteOff(page);

    await expect(
      main.getByText(/solo puedes dar de baja unidades que no tienen uno registrado/),
    ).toBeVisible();
    await main.getByRole('combobox', { name: 'Equipo con serial' }).fill('SN-001');
    await page.getByRole('option', { name: /SN-001/ }).click();
    await expect(main.getByLabel('Cantidad')).toHaveValue('1');
    await expect(main.getByLabel('Cantidad')).toHaveAttribute('readonly', '');
    await submit.click();

    await expect(main.getByText('Solicitud registrada — pendiente de aprobación')).toBeVisible();
    expect(state.writeOffs[0]).toMatchObject({ itemId: ITEM_ID, quantity: '1' });
    expect(state.writeOffs[0]?.serializedAssetId).toBe(state.serializedAssets[0]?.id);
  });

  test('si se pierde la respuesta de una baja, reintentar no crea otra', async ({ page }) => {
    const state = (page as unknown as { inventoryMockState: InventoryMockState })
      .inventoryMockState;
    const { main, submit } = await openEquipmentWriteOff(page);
    await main.getByRole('combobox', { name: 'Equipo con serial' }).fill('SN-001');
    await page.getByRole('option', { name: /SN-001/ }).click();
    state.dropNextResponse = 'writeOff';
    const sent: (string | undefined)[] = [];
    page.on('request', (request) => {
      if (request.url().includes('/inventory/write-offs') && request.method() === 'POST') {
        sent.push((request.postDataJSON() as { idempotencyKey?: string }).idempotencyKey);
      }
    });

    await submit.click();
    await expect(submit).toBeEnabled();
    await expect(main.getByText('Solicitud registrada — pendiente de aprobación')).toHaveCount(0);
    await submit.click();

    await expect(main.getByText('Solicitud registrada — pendiente de aprobación')).toBeVisible();
    expect(sent).toHaveLength(2);
    expect(sent[0]).toBeTruthy();
    expect(sent[1]).toBe(sent[0]);
    expect(state.writeOffs).toHaveLength(1);
  });

  test('la baja sin equipo que supera las unidades sin serial muestra el rechazo', async ({
    page,
  }) => {
    const state = (page as unknown as { inventoryMockState: InventoryMockState })
      .inventoryMockState;
    const { main, submit } = await openEquipmentWriteOff(page);
    await main.getByLabel('Cantidad').fill('999');
    await main.getByLabel('Notas').fill('Caja mojada');

    await submit.click();

    await expect(
      main.getByText(
        'Este producto se controla por serial. Indica el serial del equipo que das de baja.',
      ),
    ).toBeVisible();
    await expect(main.getByLabel('Cantidad')).toHaveValue('999');
    await expect(main.getByLabel('Notas')).toHaveValue('Caja mojada');
    expect(state.writeOffs).toHaveLength(0);
  });

  test('la venta desde una ubicación donde no está el equipo se rechaza', async ({ page }) => {
    const state = (page as unknown as { inventoryMockState: InventoryMockState })
      .inventoryMockState;
    await page.goto('/dashboard/inventory?tab=movements');
    const main = page.locator('main');
    await selectComboboxOption(
      page,
      main.getByRole('combobox', { name: 'Producto' }).first(),
      'ONT-HG8245 · ONT Huawei HG8245',
    );
    await selectComboboxOption(
      page,
      main.getByRole('combobox', { name: 'Ubicación' }),
      'TEC-01 · Custodia técnico',
    );
    await main.getByLabel('Referencia comercial').fill('OT-E2E-03');
    const serial = main.getByRole('textbox', { name: 'Serial', exact: true });
    await serial.fill('SN-001');

    await main.getByRole('button', { name: 'Registrar venta' }).click();

    await expect(
      main.getByText('El equipo no figura en la ubicación indicada. Revisa dónde está en Activos.'),
    ).toBeVisible();
    await expect(serial).toHaveValue('SN-001');
    await expect(main.getByLabel('Referencia comercial')).toHaveValue('OT-E2E-03');
    expect(state.saleCount).toBe(0);
  });

  test('un consumible se devuelve sin serial ni estado y sube el destino', async ({ page }) => {
    const state = (page as unknown as { inventoryMockState: InventoryMockState })
      .inventoryMockState;
    const onHandAtMain = () =>
      getAggregateBalanceTotals(state, ITEM_CONSUMABLE_ID, LOC_MAIN, null).onHand;
    const before = onHandAtMain();
    const { main, submit } = await openReturnForm(page);

    // Solo queda el serial del formulario de venta.
    await expect(main.getByRole('textbox', { name: /^Serial/ })).toHaveCount(1);
    await expect(main.getByRole('combobox', { name: 'Estado del activo al llegar' })).toHaveCount(
      0,
    );
    const sent = page.waitForRequest(
      (request) => request.url().includes('/inventory/returns') && request.method() === 'POST',
    );
    await submit.click();

    expect((await sent).postDataJSON()).not.toHaveProperty('targetStatus');
    await expect(main.getByText(/Devolución registrada.*MOV-000011/)).toBeVisible();
    expect(onHandAtMain()).toBe(before + 1);
  });

  test('un equipo exige serial, sale a tránsito y entra al recibirlo', async ({ page }) => {
    const state = (page as unknown as { inventoryMockState: InventoryMockState })
      .inventoryMockState;
    const onHandAtMain = () => getAggregateBalanceTotals(state, ITEM_ID, LOC_MAIN, null).onHand;
    const asset = () => state.serializedAssets.find((entry) => entry.serialNumber === 'SN-001');
    const ont = 'ONT-HG8245 · ONT Huawei HG8245';
    await page.goto('/dashboard/inventory?tab=movements');
    const main = page.locator('main');
    await fillReturnForm(page, main, ont);
    const submit = main.getByRole('button', { name: 'Registrar devolución' });
    const serial = main.getByRole('textbox', { name: 'Serial', exact: true });
    const status = main.getByRole('combobox', { name: 'Estado del activo al llegar' });
    const before = onHandAtMain();
    // El equipo y su existencia deben estar en la bodega de origen del retiro.
    asset()!.currentLocationId = LOC_TECH;
    stockTechnician(page, ITEM_ID);

    await expect(serial).toHaveAttribute('required', '');
    await expect(main.getByLabel('Cantidad').nth(1)).toHaveValue('1');
    await expect(main.getByLabel('Cantidad').nth(1)).not.toBeEditable();
    await expect(status).toHaveText(/En tránsito/);
    await expect(submit).toBeDisabled();

    await serial.fill('SN-001');
    await submit.click();
    await expect(main.getByText(/Devolución registrada.*MOV-000011/)).toBeVisible();
    expect(asset()?.currentStatus).toBe('IN_TRANSIT');
    expect(onHandAtMain()).toBe(before);

    await fillReturnForm(page, main, ont);
    await serial.fill('SN-001');
    await status.click();
    await page.getByRole('option', { name: 'En pruebas' }).click();
    await submit.click();
    await expect(main.getByText(/Devolución registrada.*MOV-000012/)).toBeVisible();
    expect(asset()?.currentStatus).toBe('IN_TESTING');
    expect(onHandAtMain()).toBe(before + 1);
  });

  test('libera reserva al cancelar salida abierta', async ({ page }) => {
    const state = (page as unknown as { inventoryMockState: InventoryMockState })
      .inventoryMockState;

    await page.goto('/dashboard/inventory?tab=issues');
    const main = page.locator('main');

    await createConsumableSaleIssue(page, main, '6');
    await expect(
      main.getByText('Salida creada. Puedes despacharla cuando esté lista.'),
    ).toBeVisible();

    const cabBalance = state.balances.find((balance) => balance.id === 'bal-003');
    expect(parseInventoryQty(cabBalance?.quantityReserved)).toBe(8);

    await main.getByRole('button', { name: 'Despachar', exact: true }).first().click();
    const detail = page.getByRole('dialog', { name: 'Detalle de salida' });
    const cancelIssue = detail.getByRole('button', { name: 'Cancelar salida' });
    await cancelIssue.click();
    const confirmation = page.getByRole('alertdialog', { name: 'Cancelar salida' });
    await expect(confirmation.getByRole('button', { name: 'Volver' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(confirmation).toHaveCount(0);
    await expect(detail).toBeVisible();
    await expect(cancelIssue).toBeFocused();
    expect(parseInventoryQty(cabBalance?.quantityReserved)).toBe(8);

    await page.keyboard.press('Enter');
    await expect(confirmation.getByRole('button', { name: 'Volver' })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(confirmation.getByRole('button', { name: 'Cancelar salida' })).toBeFocused();
    await page.keyboard.press('Enter');

    await expect(main.getByText(/Salida cancelada/i)).toBeVisible();
    expect(parseInventoryQty(cabBalance?.quantityOnHand)).toBe(20);
    expect(parseInventoryQty(cabBalance?.quantityReserved)).toBe(2);

    await main.getByRole('button', { name: 'Existencias', exact: true }).click();
    await expect(stockRow(main, 'CAB-DROP')).toContainText('20 unidades');
    await expect(stockRow(main, 'CAB-DROP')).toContainText('2 reservadas');
  });

  test('libera reserva y descuenta existencia al despachar', async ({ page }) => {
    const state = (page as unknown as { inventoryMockState: InventoryMockState })
      .inventoryMockState;

    await page.goto('/dashboard/inventory?tab=issues');
    const main = page.locator('main');

    await createConsumableSaleIssue(page, main, '4');
    await expect(
      main.getByText('Salida creada. Puedes despacharla cuando esté lista.'),
    ).toBeVisible();

    const cabBalance = state.balances.find((balance) => balance.id === 'bal-003');
    expect(parseInventoryQty(cabBalance?.quantityReserved)).toBe(6);

    await main.getByRole('button', { name: 'Despachar', exact: true }).first().click();
    const detail = page.getByRole('dialog', { name: 'Detalle de salida' });
    await confirmIssueDispatch(page, detail);

    await expect(main.getByText(/Salida despachada/i)).toBeVisible();
    expect(parseInventoryQty(cabBalance?.quantityOnHand)).toBe(16);
    expect(parseInventoryQty(cabBalance?.quantityReserved)).toBe(2);
    expect(state.stockIssueDispatchCount).toBe(1);

    await detail.getByRole('button', { name: 'Cerrar', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'Detalle de salida' })).toHaveCount(0);

    await main.getByRole('button', { name: 'Existencias', exact: true }).click();
    await expect(stockRow(main, 'CAB-DROP')).toContainText('16 unidades');
    await expect(stockRow(main, 'CAB-DROP')).toContainText('2 reservadas');
  });

  test('venta y devolución con un serial inexistente lo dicen sin perder lo escrito', async ({
    page,
  }) => {
    const state = (page as unknown as { inventoryMockState: InventoryMockState })
      .inventoryMockState;
    const notFound = 'No encontramos un equipo con ese serial. Revisa cómo está escrito.';
    const ont = 'ONT-HG8245 · ONT Huawei HG8245';
    await page.goto('/dashboard/inventory?tab=movements');
    const main = page.locator('main');
    const serial = main.getByRole('textbox', { name: 'Serial', exact: true });
    await selectComboboxOption(page, main.getByRole('combobox', { name: 'Producto' }).first(), ont);
    await selectComboboxOption(
      page,
      main.getByRole('combobox', { name: 'Ubicación' }),
      'BOD-01 · Bodega principal',
    );
    await main.getByLabel('Referencia comercial').fill('OT-E2E-03');
    await serial.fill('SN-NO-EXISTE');

    await main.getByRole('button', { name: 'Registrar venta' }).click();

    await expect(main.getByText(notFound)).toBeVisible();
    await expect(serial).toHaveValue('SN-NO-EXISTE');
    await expect(main.getByLabel('Referencia comercial')).toHaveValue('OT-E2E-03');

    await page.reload();
    await fillReturnForm(page, main, ont);
    await serial.fill('SN-NO-EXISTE');
    await main.getByRole('button', { name: 'Registrar devolución' }).click();

    await expect(main.getByText(notFound)).toBeVisible();
    await expect(serial).toHaveValue('SN-NO-EXISTE');
    expect(state.saleCount + state.returnCount).toBe(0);
  });

  test('el historial de bajas con más de una página se ve completo', async ({ page }) => {
    const state = (page as unknown as { inventoryMockState: InventoryMockState })
      .inventoryMockState;
    state.writeOffs = Array.from({ length: 25 }, (_, index) => ({
      id: `wo-hist-${index}`,
      tenantId: 'tenant-inventory-001',
      serializedAssetId: null,
      itemId: ITEM_CONSUMABLE_ID,
      locationId: LOC_MAIN,
      quantity: '1',
      reason: 'DAMAGED',
      status: 'COMPLETED',
      requestedByUserId: NOC_USER_ID,
      stockMovementId: null,
      createdAt: nowIso(-index),
      updatedAt: nowIso(-index),
    }));
    await page.goto('/dashboard/inventory?tab=writeoffs');
    const main = page.locator('main');
    const rows = main.locator('[data-testid^="write-off-history-row-"]');
    await expect(rows).toHaveCount(20);

    await main.getByRole('button', { name: 'Cargar más' }).click();

    await expect(rows).toHaveCount(25);
    await expect(main.getByRole('button', { name: 'Cargar más' })).toHaveCount(0);
  });
});

test.describe('Portal Inventario / revisión de equipos devueltos', () => {
  test.beforeEach(async ({ page }) => {
    const state = createInventoryMockState();
    state.serializedAssets[0]!.currentStatus = 'IN_TESTING';
    await setupInventoryMocks(page, state, { role: 'NOC' });
    await seedPortalSession(page, { role: 'NOC' });
    (page as unknown as { inventoryMockState: InventoryMockState }).inventoryMockState = state;
  });

  const mockState = (page: import('@playwright/test').Page) =>
    (page as unknown as { inventoryMockState: InventoryMockState }).inventoryMockState;

  test('desde la lista filtrada termina las pruebas y el equipo vuelve a estar disponible', async ({
    page,
  }) => {
    const state = mockState(page);
    await page.goto('/dashboard/inventory?tab=assets');
    const main = page.locator('main');
    await selectComboboxOption(page, main.getByRole('combobox', { name: 'Estado' }), 'En pruebas');
    await expect(page).toHaveURL(/assets\.status=IN_TESTING/);

    await main.getByRole('button', { name: 'Terminar pruebas del equipo SN-001' }).click();
    const dialog = page.getByRole('dialog', { name: 'Terminar pruebas' });
    await expect(
      dialog.getByRole('button', { name: 'Terminar pruebas', exact: true }),
    ).toBeDisabled();
    await dialog.getByRole('radio', { name: /^Funciona/ }).check();
    await dialog.getByRole('button', { name: 'Marcar como disponible' }).click();

    await expect(page.getByText('El equipo quedó disponible reacondicionado.')).toBeVisible();
    await expect(dialog).toHaveCount(0);
    await expect(main.getByText('Sin equipos en este estado')).toBeVisible();
    // La fila salió del filtro: el foco no queda suelto.
    await expect(main.getByRole('combobox', { name: 'Estado' })).toBeFocused();
    expect(state.serializedAssets[0]!.currentStatus).toBe('AVAILABLE_REFURBISHED');
    expect(state.assetEvents).toHaveLength(1);

    await page.goto('/dashboard/inventory?tab=stock');
    await expect(stockRow(main, 'ONT-HG8245')).not.toContainText('no disponible');
  });

  test('desde la ficha envía a reparación con nota y luego la termina', async ({ page }) => {
    const state = mockState(page);
    await page.goto('/dashboard/inventory?tab=assets');
    const main = page.locator('main');
    await main.getByRole('button', { name: 'Ver detalle' }).click();
    const drawer = page.getByTestId('serialized-asset-detail-drawer');

    await drawer.getByRole('button', { name: 'Terminar pruebas' }).click();
    const testing = page.getByRole('dialog', { name: 'Terminar pruebas' });
    await testing.getByRole('radio', { name: /^Enviar a reparación/ }).check();
    const send = testing.getByRole('button', { name: 'Enviar a reparación' });
    await expect(send).toBeDisabled();
    await testing.getByRole('textbox', { name: /Qué falla/ }).fill('No enciende');
    await send.click();

    await expect(page.getByText('El equipo quedó en reparación.')).toBeVisible();
    await expect(drawer.getByTestId('asset-detail-section-header')).toContainText('En reparación');
    const history = drawer.getByTestId('asset-detail-section-lifecycle');
    await expect(history).toContainText('En pruebas → En reparación');
    await expect(history).toContainText('No enciende');
    await expect(history).not.toContainText('Técnico ·');

    await drawer.getByRole('button', { name: 'Terminar reparación' }).click();
    const repair = page.getByRole('dialog', { name: 'Terminar reparación' });
    await repair.getByRole('button', { name: 'Marcar como disponible' }).click();

    await expect(history).toContainText('Reparación');
    await expect(history).toContainText('En reparación → Disponible reacondicionado');
    await expect(drawer.getByRole('button', { name: /^Terminar/ })).toHaveCount(0);
    await expect(drawer.locator(':focus')).toHaveCount(1);
    expect(state.serializedAssets[0]!.currentStatus).toBe('AVAILABLE_REFURBISHED');
  });

  test('si el estado ya cambió lo dice y recarga la ficha', async ({ page }) => {
    const state = mockState(page);
    await page.goto('/dashboard/inventory?tab=assets');
    await page.locator('main').getByRole('button', { name: 'Ver detalle' }).click();
    const drawer = page.getByTestId('serialized-asset-detail-drawer');
    await drawer.getByRole('button', { name: 'Terminar pruebas' }).click();
    const dialog = page.getByRole('dialog', { name: 'Terminar pruebas' });
    await dialog.getByRole('radio', { name: /^Funciona/ }).check();
    state.serializedAssets[0]!.currentStatus = 'IN_REPAIR';

    await dialog.getByRole('button', { name: 'Marcar como disponible' }).click();

    await expect(
      dialog.getByText('Este equipo no está en pruebas. Actualiza la ficha para ver su estado.'),
    ).toBeVisible();
    await dialog.getByRole('button', { name: 'Cerrar', exact: true }).click();
    await expect(drawer.getByRole('button', { name: 'Terminar reparación' })).toBeVisible();
    expect(state.assetEvents).toHaveLength(0);
  });

  test('sin permiso para gestionar existencias no ofrece cerrar la revisión', async ({ page }) => {
    await page.route(/\/access-control\/me\/effective-permissions/, (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            userId: NOC_USER_ID,
            role: 'NOC',
            effectivePermissions: ['inventory.stock.read'],
            recoveryPermissions: [],
            profileSources: [],
          },
        }),
      }),
    );
    await page.goto('/dashboard/inventory?tab=assets');
    const main = page.locator('main');

    await expect(main.getByRole('button', { name: 'Ver detalle' })).toBeVisible();
    await expect(main.getByRole('button', { name: /^Terminar/ })).toHaveCount(0);
    await main.getByRole('button', { name: 'Ver detalle' }).click();
    const drawer = page.getByTestId('serialized-asset-detail-drawer');
    await expect(drawer.getByTestId('asset-detail-section-header')).toContainText('En pruebas');
    await expect(drawer.getByRole('button', { name: /^Terminar/ })).toHaveCount(0);
  });
});

test.describe('Portal Inventario / dañados y reparación', () => {
  const DAMAGED_ASSET_ID = 'asset-damaged-002';

  test.beforeEach(async ({ page }) => {
    const state = createInventoryMockState();
    await setupInventoryMocks(page, state, { role: 'NOC' });
    await seedPortalSession(page, { role: 'NOC' });
    (page as unknown as { inventoryMockState: InventoryMockState }).inventoryMockState = state;
  });

  const mockState = (page: import('@playwright/test').Page) =>
    (page as unknown as { inventoryMockState: InventoryMockState }).inventoryMockState;

  const quantityOf = (
    state: InventoryMockState,
    itemId: string,
    condition: string,
    locationId = LOC_MAIN,
  ) => getAggregateBalanceTotals(state, itemId, locationId, null, condition).onHand;

  /** Un segundo equipo en la bodega principal, disponible y dañado, con su saldo. */
  function addDamagedAsset(state: InventoryMockState) {
    state.serializedAssets.push(
      buildSerializedAsset({
        id: DAMAGED_ASSET_ID,
        serialNumber: 'SN-002',
        normalizedSerialNumber: 'SN-002',
        condition: 'DAMAGED',
      }),
    );
    state.balances.push(
      buildBalance({ id: 'bal-damaged-asset', condition: 'DAMAGED', quantityOnHand: '1.00' }),
    );
  }

  /** Cable dañado en la bodega principal: tres unidades, una comprometida. */
  function addDamagedMaterial(state: InventoryMockState) {
    state.balances.push(
      buildBalance({
        id: 'bal-damaged-cable',
        itemId: ITEM_CONSUMABLE_ID,
        condition: 'DAMAGED',
        quantityOnHand: '3.00',
        quantityReserved: '1.00',
      }),
    );
  }

  async function openRefurbish(page: import('@playwright/test').Page) {
    await page.goto('/dashboard/inventory?tab=stock');
    const main = page.locator('main');
    await openStockAction(page, main, 'Cable drop', 'Ver detalle');
    const sheet = page.getByRole('dialog', { name: 'Cable drop' });
    await sheet
      .getByRole('button', { name: 'Pasar a reacondicionado en Bodega principal' })
      .click();
    const dialog = page.getByRole('dialog', { name: 'Pasar a reacondicionado' });
    return {
      sheet,
      dialog,
      quantity: dialog.getByLabel(/^Cantidad/),
      reason: dialog.getByRole('textbox', { name: /^Motivo/ }),
      confirm: dialog.getByRole('button', { name: 'Pasar a reacondicionado', exact: true }),
    };
  }

  test('la salida no ofrece un equipo dañado y sí uno bueno', async ({ page }) => {
    const state = mockState(page);
    addDamagedAsset(state);
    await page.goto('/dashboard/inventory');
    const main = page.locator('main');
    await openStockIssueComposer(main);
    await selectComboboxOption(
      page,
      main.getByRole('combobox', { name: 'Origen' }),
      'BOD-01 · Bodega principal (Bodega principal)',
    );

    const composer = main.getByRole('tabpanel', { name: 'Salidas' });
    await composer.getByLabel('Buscar producto').fill('ONT');
    await composer
      .getByRole('button')
      .filter({ hasText: /ONT-HG8245/ })
      .first()
      .click();
    const peek = page.getByRole('dialog').filter({ hasText: /ONT-HG8245/ });
    const serial = peek.getByPlaceholder('Buscar serial disponible');

    const listed = page.waitForRequest((request) =>
      new URL(request.url()).pathname.endsWith('/inventory/assets'),
    );
    await serial.click();
    expect(new URL((await listed).url()).searchParams.get('excludeDamaged')).toBe('true');
    await expect(peek.getByRole('option')).toHaveText([/SN-001/]);

    // Ni escribiendo su número completo aparece el dañado.
    const searched = page.waitForResponse((response) =>
      new URL(response.url()).search.includes('serialNumber=SN-002'),
    );
    await serial.fill('SN-002');
    await searched;
    await expect(peek.getByRole('option', { name: /SN-002/ })).toHaveCount(0);

    await serial.fill('SN-001');
    await peek.getByRole('option', { name: /SN-001/ }).click();
    await expect(peek.getByRole('button', { name: 'Agregar al borrador' })).toBeEnabled();
  });

  test('envía a reparación un equipo dañado desde la ficha y termina la reparación', async ({
    page,
  }) => {
    const state = mockState(page);
    addDamagedAsset(state);
    await page.goto('/dashboard/inventory?tab=assets');
    await page
      .locator('main')
      .getByRole('row')
      .filter({ hasText: 'SN-002' })
      .getByRole('button', { name: 'Ver detalle' })
      .click();
    const drawer = page.getByTestId('serialized-asset-detail-drawer');
    const header = drawer.getByTestId('asset-detail-section-header');
    await expect(header).toContainText('Dañado');

    await drawer.getByRole('button', { name: 'Enviar a reparación' }).click();
    const send = page.getByRole('dialog', { name: 'Enviar a reparación' });
    const confirm = send.getByRole('button', { name: 'Enviar a reparación', exact: true });
    await expect(confirm).toBeDisabled();
    await send.getByRole('textbox', { name: /Qué falla/ }).fill('Puerto óptico sin señal');
    await confirm.click();

    await expect(page.getByText('El equipo quedó en reparación.')).toBeVisible();
    await expect(header).toContainText('En reparación');
    await expect(header).toContainText('Dañado');
    expect(quantityOf(state, ITEM_ID, 'DAMAGED')).toBe(1);

    await drawer.getByRole('button', { name: 'Terminar reparación' }).click();
    await page
      .getByRole('dialog', { name: 'Terminar reparación' })
      .getByRole('button', { name: 'Marcar como disponible' })
      .click();

    await expect(header).toContainText('Disponible reacondicionado');
    await expect(header).toContainText('Reacondicionado');
    await expect(header).not.toContainText('Dañado');
    // Ya utilizable, puede volver a fallar.
    await expect(drawer.getByRole('button', { name: 'Terminar reparación' })).toHaveCount(0);
    await expect(drawer.getByRole('button', { name: 'Enviar a reparación' })).toBeVisible();
    expect(quantityOf(state, ITEM_ID, 'DAMAGED')).toBe(0);
    expect(quantityOf(state, ITEM_ID, 'REFURBISHED')).toBe(1);
  });

  test('envía a reparación un equipo sano desde la ficha sin mover existencias', async ({
    page,
  }) => {
    const state = mockState(page);
    const before = structuredClone(state.balances);
    await page.goto('/dashboard/inventory?tab=assets');
    await page
      .locator('main')
      .getByRole('row')
      .filter({ hasText: 'SN-001' })
      .getByRole('button', { name: 'Ver detalle' })
      .click();
    const drawer = page.getByTestId('serialized-asset-detail-drawer');
    const header = drawer.getByTestId('asset-detail-section-header');
    await expect(header).not.toContainText('Dañado');

    await drawer.getByRole('button', { name: 'Enviar a reparación' }).click();
    const send = page.getByRole('dialog', { name: 'Enviar a reparación' });
    await send.getByRole('textbox', { name: /Qué falla/ }).fill('Se reinicia sola');
    await send.getByRole('button', { name: 'Enviar a reparación', exact: true }).click();

    await expect(header).toContainText('En reparación');
    await expect(drawer.getByRole('button', { name: 'Terminar reparación' })).toBeVisible();
    expect(state.balances).toEqual(before);
  });

  test('pasa material dañado a reacondicionado, con tope en lo no comprometido', async ({
    page,
  }) => {
    const state = mockState(page);
    addDamagedMaterial(state);
    const { sheet, dialog, quantity, reason, confirm } = await openRefurbish(page);

    await reason.fill('Se cambió el conector');
    await quantity.fill('3');
    await expect(dialog.getByText('No puede superar 2, lo dañado sin reservar.')).toBeVisible();
    await expect(confirm).toBeDisabled();

    await quantity.fill('2');
    await confirm.click();

    await expect(dialog).toHaveCount(0);
    await expect(sheet.getByText('Material reacondicionado: MOV-000030')).toBeVisible();
    // Queda la unidad comprometida: la acción sigue a la vista, deshabilitada.
    await expect(
      sheet.getByRole('button', { name: 'Pasar a reacondicionado en Bodega principal' }),
    ).toBeDisabled();
    const table = sheet.getByRole('table', { name: 'Saldos por ubicación, lote y condición' });
    await expect(table.getByRole('row').filter({ hasText: 'Reacondicionado' })).toContainText('2');
    expect(quantityOf(state, ITEM_CONSUMABLE_ID, 'DAMAGED')).toBe(1);
    expect(quantityOf(state, ITEM_CONSUMABLE_ID, 'REFURBISHED')).toBe(2);
  });

  test('reintentar el reacondicionado sin respuesta no lo repite', async ({ page }) => {
    const state = mockState(page);
    addDamagedMaterial(state);
    state.dropNextResponse = 'refurbish';
    const { sheet, dialog, reason, confirm } = await openRefurbish(page);
    await reason.fill('Se cambió el conector');

    await confirm.click();
    await expect(dialog.getByText('No fue posible pasarlo a reacondicionado')).toBeVisible();
    await confirm.click();

    await expect(sheet.getByText('Este cambio ya estaba registrado: MOV-000030')).toBeVisible();
    expect(state.idempotency.size).toBe(1);
    expect(quantityOf(state, ITEM_CONSUMABLE_ID, 'DAMAGED')).toBe(2);
    expect(quantityOf(state, ITEM_CONSUMABLE_ID, 'REFURBISHED')).toBe(1);
  });

  test('el despacho rechazado por dañado deja a la mano editar y cancelar la salida', async ({
    page,
  }) => {
    const state = mockState(page);
    addDamagedAsset(state);
    // La salida se creó cuando el equipo estaba bueno; se dañó antes de despacharla.
    state.stockIssues.push({
      id: 'issue-001',
      tenantId: 'tenant-inventory-001',
      type: 'TECHNICIAN_CUSTODY',
      status: 'REQUESTED',
      sourceLocationId: LOC_MAIN,
      destinationLocationId: LOC_TECH,
      createdAt: nowIso(),
      updatedAt: nowIso(),
    });
    state.stockIssueLines.push({
      id: 'issue-001-line-1',
      tenantId: 'tenant-inventory-001',
      issueId: 'issue-001',
      itemId: ITEM_ID,
      requestedQty: '1.00',
      dispatchedQty: null,
      lotId: null,
      serializedAssetId: DAMAGED_ASSET_ID,
      condition: 'NEW',
      createdAt: nowIso(),
      updatedAt: nowIso(),
    });
    await page.goto('/dashboard/inventory?tab=issues');
    const main = page.locator('main');
    await main.getByRole('button', { name: 'Despachar', exact: true }).first().click();
    const detail = page.getByRole('dialog', { name: 'Detalle de salida' });
    await confirmIssueDispatch(page, detail);

    await expect(
      detail.getByText('El activo SN-002 está dañado: envíalo a reparación o solicita su baja.'),
    ).toBeVisible();
    for (const name of ['Editar', 'Cancelar salida']) {
      const action = detail.getByRole('button', { name, exact: true });
      await expect(action).toBeEnabled();
      await expect(action).toBeInViewport();
    }
    expect(state.stockIssueDispatchCount).toBe(0);
    expect(quantityOf(state, ITEM_ID, 'DAMAGED')).toBe(1);

    await detail.getByRole('button', { name: 'Cancelar salida', exact: true }).click();
    await page
      .getByRole('alertdialog', { name: 'Cancelar salida' })
      .getByRole('button', { name: 'Cancelar salida' })
      .click();
    await expect(main.getByText(/Salida cancelada/i)).toBeVisible();
    expect(state.stockIssues[0]!.status).toBe('CANCELLED');
  });
});
