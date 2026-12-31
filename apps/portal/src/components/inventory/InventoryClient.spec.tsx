import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentProps } from 'react';
import {
  AccessPermissionKey,
  GoodsReceiptStatus,
  InventoryResponsibleType,
  InventoryItemCategory,
  InventoryCategoryStatus,
  InventoryItemKind,
  InventoryItemStatus,
  InventoryTrackingMode,
  PartyStatus,
  PurchaseOrderStatus,
  PurchaseRequestFulfillmentStatus,
  PurchaseRequestPriority,
  PurchaseRequestStatus,
  PurchaseRequestType,
  SerializedAssetStatus,
  StockBalanceCondition,
  StockLocationStatus,
  StockLocationType,
  StockMovementOrigin,
  UserRole,
  WriteOffReason,
  WriteOffStatus,
} from '@iwana/shared';
import {
  ApiError,
  inventoryApi,
  purchasingApi,
  usersApi,
  type InternalUser,
  type InventoryCategoryRecord,
  type InventoryItemRecord,
} from '@/lib/api-client';
import { EMPTY_LIST_META } from '@/lib/list-meta';
import { InventoryClient } from './InventoryClient';
import { buildAssetDetail } from './serialized-asset-detail.fixture';
import { INVENTORY_NAV_GROUPS } from './inventory-nav';
import {
  CUSTOMER_SITE_TRANSFER_BLOCKED_MESSAGE,
  formatInventoryCurrency,
  getPurchaseRequestStatusLabel,
  getWriteOffReasonLabel,
} from './inventory-labels';

const MOBILE_RESPONSIBLE_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const UPDATED_RESPONSIBLE_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

const replaceMock = jest.fn();
const pushMock = jest.fn();
let pathnameMock = '/dashboard/inventory';
let searchParamsMock = new URLSearchParams();
const routerMock = {
  replace: (...args: unknown[]) => replaceMock(...args),
  push: (...args: unknown[]) => pushMock(...args),
};

const useAuthMock = jest.fn();
const usePermissionsMock = jest.fn();
const permissionsRetryMock = jest.fn();

function buildAuthUser(overrides: { id?: string; role?: UserRole } = {}) {
  return {
    id: overrides.id ?? 'user-admin',
    emailHash: 'hash',
    role: overrides.role ?? UserRole.ADMIN,
    type: 'tenant' as const,
    tenantId: 'tenant-1',
    displayName: 'Admin',
    subtitle: 'Administrador',
    firstName: 'Admin',
    lastName: 'Test',
  };
}

// La URL simulada es reactiva: vista, filtros y sección se leen de ella.
const urlListeners = new Set<() => void>();
function navigateMock(href: string) {
  searchParamsMock = new URLSearchParams(href.split('?')[1] ?? '');
  urlListeners.forEach((listener) => listener());
}

jest.mock('next/navigation', () => ({
  usePathname: () => pathnameMock,
  useRouter: () => routerMock,
  useSearchParams: () =>
    jest.requireActual<typeof import('react')>('react').useSyncExternalStore(
      (listener) => {
        urlListeners.add(listener);
        return () => urlListeners.delete(listener);
      },
      () => searchParamsMock,
    ),
}));

jest.mock('@/components/shared/company-zone', () =>
  require('@/components/shared/company-zone.test-double').companyZoneDouble(),
);

jest.mock('@/components/auth/AuthProvider', () => ({
  useAuth: () => useAuthMock(),
}));

jest.mock('@/components/access-control/permissions-context', () => ({
  usePermissions: () => usePermissionsMock(),
}));

jest.mock('@/lib/api-client', () => ({
  ApiError: class ApiError extends Error {
    status: number;
    code?: string;
    constructor(
      statusOrMessage: number | string,
      codeOrStatus?: string | number,
      message?: string,
    ) {
      const resolvedMessage =
        typeof message === 'string'
          ? message
          : typeof statusOrMessage === 'string'
            ? statusOrMessage
            : 'Error';
      const resolvedStatus =
        typeof statusOrMessage === 'number'
          ? statusOrMessage
          : typeof codeOrStatus === 'number'
            ? codeOrStatus
            : 500;

      super(resolvedMessage);
      this.status = resolvedStatus;
      if (typeof codeOrStatus === 'string') {
        this.code = codeOrStatus;
      }
    }
  },
  inventoryApi: {
    dashboard: jest.fn(),
    stockOverview: jest.fn(),
    stockBreakdown: jest.fn(),
    custodySummary: jest.fn(),
    listItems: jest.fn(),
    getItem: jest.fn(),
    createItem: jest.fn(),
    updateItem: jest.fn(),
    listCatalogOptions: jest.fn(),
    listCategories: jest.fn(),
    suggestCategoryPrefix: jest.fn(),
    getCategory: jest.fn(),
    createCategory: jest.fn(),
    updateCategory: jest.fn(),
    listLocations: jest.fn(),
    createLocation: jest.fn(),
    updateLocation: jest.fn(),
    listAssets: jest.fn(),
    listBalances: jest.fn(),
    getAsset: jest.fn(),
    listUsefulLifeAlerts: jest.fn(),
    listLoans: jest.fn(),
    transfer: jest.fn(),
    sale: jest.fn(),
    registerReturn: jest.fn(),
    writeOff: jest.fn(),
    writeOffs: {
      list: jest.fn(),
      get: jest.fn(),
      approve: jest.fn(),
      reject: jest.fn(),
    },
    listMovements: jest.fn(),
    listReplenishmentSuggestions: jest.fn(),
    getMovement: jest.fn(),
    createAdjustment: jest.fn(),
    createCounterPurchase: jest.fn(),
    listIssues: jest.fn(),
    getIssueSummary: jest.fn(),
    createIssue: jest.fn(),
    getIssue: jest.fn(),
    dispatchIssue: jest.fn(),
    listCounts: jest.fn(),
    createCount: jest.fn(),
    getCount: jest.fn(),
    updateCount: jest.fn(),
    closeCount: jest.fn(),
    cancelCount: jest.fn(),
    searchItemsForPicker: jest.fn(),
    searchAssetsForPicker: jest.fn(),
    searchLocationsForPicker: jest.fn(),
  },
  purchasingApi: {
    listRequests: jest.fn(),
    getRequestSummary: jest.fn(),
    getRequestDetail: jest.fn(),
    createRequest: jest.fn(),
    addQuote: jest.fn(),
    updateQuote: jest.fn(),
    approveRequest: jest.fn(),
    rejectRequest: jest.fn(),
    cancelRequest: jest.fn(),
    createAwards: jest.fn(),
    revokeAward: jest.fn(),
    getProviderSummary: jest.fn(),
    searchSuppliers: jest.fn(),
    createSupplier: jest.fn(),
    listSuppliers: jest.fn(),
    getSupplier: jest.fn(),
    updateSupplier: jest.fn(),
    setSupplierStatus: jest.fn(),
    createOrder: jest.fn(),
    listOrders: jest.fn(),
    getOrder: jest.fn(),
    receiveOrder: jest.fn(),
  },
  usersApi: {
    list: jest.fn(),
  },
}));

// Componentes reales: solo se registran las props que reciben, para observar las carreras.
const mockProps = {} as {
  stock: ComponentProps<typeof import('./StockWorkspace').StockWorkspace>;
  locations: ComponentProps<typeof import('./StockLocationsPanel').StockLocationsPanel>;
  purchasing: ComponentProps<typeof import('./PurchaseWorkspace').PurchaseWorkspace>;
  products: ComponentProps<
    typeof import('./InventoryCatalogProductsPanel').InventoryCatalogProductsPanel
  >;
  categories: ComponentProps<
    typeof import('./InventoryCatalogCategoriesPanel').InventoryCatalogCategoriesPanel
  >;
  suppliers: ComponentProps<typeof import('./SuppliersPanel').SuppliersPanel>;
  itemDrawer: ComponentProps<typeof import('./InventoryCatalogDrawer').InventoryCatalogDrawer>;
  supplierDrawer: ComponentProps<typeof import('./SupplierFormDrawer').SupplierFormDrawer>;
  categoryDrawer: ComponentProps<
    typeof import('./InventoryCategoryDrawer').InventoryCategoryDrawer
  >;
};

function mockObserved(key: string, component: string, actual: Record<string, unknown>) {
  const render = actual[component] as (props: unknown) => unknown;
  return {
    ...actual,
    [component]: (props: unknown) => {
      Object.assign(mockProps, { [key]: props });
      return render(props);
    },
  };
}

jest.mock('./StockWorkspace', () =>
  mockObserved('stock', 'StockWorkspace', jest.requireActual('./StockWorkspace')),
);
jest.mock('./StockLocationsPanel', () =>
  mockObserved('locations', 'StockLocationsPanel', jest.requireActual('./StockLocationsPanel')),
);
jest.mock('./PurchaseWorkspace', () =>
  mockObserved('purchasing', 'PurchaseWorkspace', jest.requireActual('./PurchaseWorkspace')),
);
jest.mock('./InventoryCatalogProductsPanel', () =>
  mockObserved(
    'products',
    'InventoryCatalogProductsPanel',
    jest.requireActual('./InventoryCatalogProductsPanel'),
  ),
);
jest.mock('./InventoryCatalogCategoriesPanel', () =>
  mockObserved(
    'categories',
    'InventoryCatalogCategoriesPanel',
    jest.requireActual('./InventoryCatalogCategoriesPanel'),
  ),
);
jest.mock('./SuppliersPanel', () =>
  mockObserved('suppliers', 'SuppliersPanel', jest.requireActual('./SuppliersPanel')),
);
jest.mock('./InventoryCatalogDrawer', () =>
  mockObserved(
    'itemDrawer',
    'InventoryCatalogDrawer',
    jest.requireActual('./InventoryCatalogDrawer'),
  ),
);
jest.mock('./SupplierFormDrawer', () =>
  mockObserved('supplierDrawer', 'SupplierFormDrawer', jest.requireActual('./SupplierFormDrawer')),
);
jest.mock('./InventoryCategoryDrawer', () =>
  mockObserved(
    'categoryDrawer',
    'InventoryCategoryDrawer',
    jest.requireActual('./InventoryCategoryDrawer'),
  ),
);

const inventoryApiMock = inventoryApi as jest.Mocked<typeof inventoryApi>;
const purchasingApiMock = purchasingApi as jest.Mocked<typeof purchasingApi>;
const usersApiMock = usersApi as jest.Mocked<typeof usersApi>;

function buildMockUser(overrides: Partial<InternalUser> = {}): InternalUser {
  return {
    id: 'user-1',
    email: 'user@local',
    role: 'NOC',
    status: 'ACTIVE',
    tenantId: 'tenant-1',
    mfaEnabled: false,
    mfaRequired: false,
    isOperationalResource: true,
    emailVerified: true,
    passwordResetRequired: false,
    lastLoginAt: null,
    createdAt: '2026-06-25T12:00:00.000Z',
    updatedAt: '2026-06-25T12:00:00.000Z',
    deletedAt: null,
    firstName: 'Carlos',
    lastName: 'Garzón',
    phone: null,
    jobTitle: null,
    documentType: null,
    documentNumber: null,
    avatarUrl: null,
    ...overrides,
  };
}

const MOCK_TENANT_USERS: InternalUser[] = [
  buildMockUser({
    id: MOBILE_RESPONSIBLE_ID,
    firstName: 'Técnico',
    lastName: 'Norte',
    email: 'tecnico.norte@local',
  }),
  buildMockUser({
    id: UPDATED_RESPONSIBLE_ID,
    firstName: 'Ana',
    lastName: 'Pérez',
    email: 'ana.perez@local',
  }),
];

function buildWriteOffRecord(
  overrides: Partial<import('@/lib/api-client').InventoryWriteOffRecord> = {},
): import('@/lib/api-client').InventoryWriteOffRecord {
  return {
    id: 'wo-1',
    tenantId: 'tenant-1',
    serializedAssetId: null,
    itemId: 'item-1',
    locationId: 'loc-1',
    quantity: '1',
    reason: WriteOffReason.DAMAGED,
    status: WriteOffStatus.PENDING_APPROVAL,
    requestedByUserId: 'user-other',
    approvedByUserId: null,
    approvedAt: null,
    rejectedByUserId: null,
    rejectedAt: null,
    rejectionNotes: null,
    stockMovementId: null,
    notes: null,
    idempotencyKey: null,
    createdAt: '2026-06-25T12:00:00.000Z',
    updatedAt: '2026-06-25T12:00:00.000Z',
    ...overrides,
  };
}

function buildCatalogItem(overrides: Partial<InventoryItemRecord> = {}): InventoryItemRecord {
  return {
    id: 'item-1',
    tenantId: 'tenant-1',
    sku: 'ONT-001',
    name: 'ONT WiFi 6',
    description: 'Terminal óptica de campo',
    brand: 'FiberCo',
    model: 'XGS-6',
    itemKind: InventoryItemKind.SERIALIZED,
    category: InventoryItemCategory.CPE,
    categoryId: 'cat-cpe',
    categoryName: 'CPE',
    categoryCode: 'CPE',
    trackingMode: InventoryTrackingMode.SERIALIZED,
    unitOfMeasure: 'UNIT',
    baseCost: '120000',
    minimumStock: '2',
    purchasable: true,
    inventoryControlled: true,
    assetControlled: true,
    preferredSupplierRefId: 'supplier-1',
    supplierSku: 'FC-ONT-6',
    purchaseUnitOfMeasure: 'BOX',
    purchaseToBaseUomFactor: '10',
    standardCost: '118000',
    lastPurchaseCost: '115000',
    averageCost: '116500',
    reorderPoint: '5',
    targetStock: '20',
    minimumOrderQty: '10',
    orderMultiple: '5',
    leadTimeDays: 7,
    usefulLifeMonths: 36,
    commercialReferenceId: '11111111-1111-4111-8111-111111111111',
    status: InventoryItemStatus.ACTIVE,
    barcode: null,
    barcodeType: null,
    createdAt: '2026-06-25T12:00:00.000Z',
    updatedAt: '2026-06-25T12:00:00.000Z',
    ...overrides,
  };
}

function mockMatchMedia(matchesLg: boolean) {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    configurable: true,
    value: jest.fn().mockImplementation((query: string) => ({
      matches: query.includes('1024') ? matchesLg : false,
      media: query,
      onchange: null,
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
      addListener: jest.fn(),
      removeListener: jest.fn(),
      dispatchEvent: jest.fn(),
    })),
  });
}

/** Equivalente al fallback estático del contexto de permisos sin proveedor (degradado, fail-open). */
function mockDegradedPermissions() {
  usePermissionsMock.mockReturnValue({
    status: 'degraded' as const,
    effectivePermissions: new Set<AccessPermissionKey>(),
    hasPermission: () => false,
    hasAnyPermission: () => false,
    retry: permissionsRetryMock,
  });
}

function mockResolvedPermissions(permissions: AccessPermissionKey[]) {
  usePermissionsMock.mockReturnValue({
    status: 'ready' as const,
    effectivePermissions: new Set<AccessPermissionKey>(permissions),
    hasPermission: (permission: AccessPermissionKey) => permissions.includes(permission),
    hasAnyPermission: (required: readonly AccessPermissionKey[]) =>
      required.some((permission) => permissions.includes(permission)),
    retry: permissionsRetryMock,
  });
}

/** Alta y edición en existencias exigen `inventory.stock.manage`; sin ajuste ni compras. */
function mockStockOperatorPermissions() {
  mockResolvedPermissions([
    AccessPermissionKey.INVENTORY_STOCK_READ,
    AccessPermissionKey.INVENTORY_STOCK_MANAGE,
    AccessPermissionKey.INVENTORY_PURCHASING_READ,
    // Quien lee compras recibe los costos (adenda 2026-12-25).
    AccessPermissionKey.INVENTORY_COSTS_READ,
  ]);
}

/** Crear, resolver y adjudicar compras exige `inventory.purchasing.manage` (B7). */
function mockPurchasingPermissions() {
  mockResolvedPermissions([
    AccessPermissionKey.INVENTORY_STOCK_READ,
    AccessPermissionKey.INVENTORY_PURCHASING_READ,
    AccessPermissionKey.INVENTORY_PURCHASING_MANAGE,
  ]);
}

function openCatalogProductsTab() {
  fireEvent.click(screen.getByRole('button', { name: 'Catálogo' }));
  fireEvent.click(screen.getByRole('tab', { name: 'Productos' }));
}

describe('InventoryClient', () => {
  beforeEach(() => {
    mockMatchMedia(true);
    replaceMock.mockReset();
    pushMock.mockReset();
    replaceMock.mockImplementation((href: string) => navigateMock(String(href)));
    pushMock.mockImplementation((href: string) => navigateMock(String(href)));
    pathnameMock = '/dashboard/inventory';
    searchParamsMock = new URLSearchParams();
    useAuthMock.mockReturnValue({
      user: buildAuthUser(),
      isAuthenticated: true,
      isLoading: false,
      login: jest.fn(),
      completeMfaLogin: jest.fn(),
      logout: jest.fn(),
      refreshProfile: jest.fn(),
    });
    mockStockOperatorPermissions();
    inventoryApiMock.createItem.mockClear();
    inventoryApiMock.dashboard.mockResolvedValue({
      itemsCount: 3,
      locationsCount: 2,
      serializedAssetsCount: 4,
      balancesCount: 5,
      totalOnHand: 17,
      estimatedTotalValue: 2500000,
      stockIndicators: {
        products: 3,
        productsWithStock: 2,
        belowMinimum: 0,
        outOfStock: 0,
        serializedInWarehouses: 2,
        serializedWithTechnicians: 1,
      },
      balancesByLocation: [
        {
          locationId: 'loc-1',
          locationCode: 'BOD-01',
          locationName: 'Bodega principal',
          totalOnHand: 1,
          uniqueItems: 1,
        },
      ],
      balancesByCategory: [
        {
          categoryId: 'cat-cpe',
          categoryCodePrefix: 'CPE',
          categoryName: 'CPE',
          totalOnHand: 1,
          uniqueItems: 1,
          estimatedValue: 120000,
        },
      ],
      serializedAssetsByStatus: [
        {
          status: SerializedAssetStatus.AVAILABLE,
          count: 2,
        },
      ],
      serializedAssetsByResponsibleType: [
        {
          responsibleType: InventoryResponsibleType.WAREHOUSE,
          count: 2,
        },
      ],
    });
    inventoryApiMock.listItems.mockResolvedValue({
      data: [buildCatalogItem()],
      meta: { ...EMPTY_LIST_META, nextCursor: null, total: 1 },
    });
    inventoryApiMock.listMovements.mockResolvedValue({
      data: [],
      total: 0,
      page: 1,
      limit: 20,
    });
    inventoryApiMock.listReplenishmentSuggestions.mockResolvedValue([]);
    inventoryApiMock.stockOverview.mockResolvedValue({
      data: [],
      meta: { ...EMPTY_LIST_META, nextCursor: null, total: 0 },
      levelCounts: { all: 0, belowMinimum: 0, belowReorder: 0, ok: 0 },
    });
    inventoryApiMock.custodySummary.mockResolvedValue({
      data: [],
      meta: { ...EMPTY_LIST_META, nextCursor: null, total: 0 },
    });
    inventoryApiMock.getItem.mockImplementation(async (id) =>
      buildCatalogItem({ id, name: 'ONT WiFi 6 detalle' }),
    );
    inventoryApiMock.createItem.mockResolvedValue(
      buildCatalogItem({ id: 'item-2', sku: 'SW-100' }),
    );
    inventoryApiMock.updateItem.mockResolvedValue(
      buildCatalogItem({ name: 'ONT WiFi 6 actualizada' }),
    );
    inventoryApiMock.listCatalogOptions.mockResolvedValue([
      {
        id: 'item-1',
        sku: 'ONT-001',
        name: 'ONT WiFi 6',
        categoryId: 'cat-cpe',
        categoryName: 'CPE',
        categoryCode: 'CPE',
        category: InventoryItemCategory.CPE,
        itemKind: InventoryItemKind.SERIALIZED,
        unitOfMeasure: 'UNIT',
        purchaseUnitOfMeasure: 'BOX',
        standardCost: '118000',
        preferredSupplierRefId: 'supplier-1',
        preferredSupplierName: 'Proveedor Alfa',
        supplierSku: 'FC-ONT-6',
      },
    ]);
    inventoryApiMock.listCategories.mockResolvedValue({
      data: [
        {
          id: 'cat-cpe',
          tenantId: 'tenant-1',
          code: 'CPE',
          codePrefix: 'CPE',
          name: 'CPE',
          description: null,
          status: InventoryCategoryStatus.ACTIVE,
          sortOrder: 0,
          productCount: 1,
          createdAt: '2026-06-25T12:00:00.000Z',
          updatedAt: '2026-06-25T12:00:00.000Z',
        },
      ],
      meta: { ...EMPTY_LIST_META, nextCursor: null, total: 1 },
    });
    inventoryApiMock.suggestCategoryPrefix.mockResolvedValue({
      code: 'FIBRAFO',
      codePrefix: 'FIBFO',
      sortOrder: 1,
    });
    inventoryApiMock.getCategory.mockImplementation(async (id) => ({
      id,
      tenantId: 'tenant-1',
      code: 'CPE',
      codePrefix: 'CPE',
      name: 'CPE',
      description: null,
      status: InventoryCategoryStatus.ACTIVE,
      sortOrder: 0,
      productCount: 1,
      createdAt: '2026-06-25T12:00:00.000Z',
      updatedAt: '2026-06-25T12:00:00.000Z',
    }));
    inventoryApiMock.createCategory.mockResolvedValue({
      id: 'cat-fiber',
      tenantId: 'tenant-1',
      code: 'FIBER',
      codePrefix: 'FIB',
      name: 'Fibra',
      description: null,
      status: InventoryCategoryStatus.ACTIVE,
      sortOrder: 1,
      productCount: 0,
      createdAt: '2026-06-30T12:00:00.000Z',
      updatedAt: '2026-06-30T12:00:00.000Z',
    });
    inventoryApiMock.updateCategory.mockResolvedValue({
      id: 'cat-cpe',
      tenantId: 'tenant-1',
      code: 'CPE',
      codePrefix: 'CPE',
      name: 'CPE actualizada',
      description: null,
      status: InventoryCategoryStatus.ACTIVE,
      sortOrder: 0,
      productCount: 1,
      createdAt: '2026-06-25T12:00:00.000Z',
      updatedAt: '2026-06-30T12:00:00.000Z',
    });

    inventoryApiMock.listLocations.mockImplementation((params: any) => {
      const allLocations = [
        {
          id: 'loc-1',
          tenantId: 'tenant-1',
          code: 'BOD-01',
          name: 'Bodega principal',
          type: StockLocationType.MAIN_WAREHOUSE,
          status: StockLocationStatus.ACTIVE,
          responsibleRefId: null,
          maxCapacity: null,
          createdAt: '2026-06-25T12:00:00.000Z',
          updatedAt: '2026-06-25T12:00:00.000Z',
        },
        {
          id: 'loc-2',
          tenantId: 'tenant-1',
          code: 'MOV-02',
          name: 'Técnico zona norte',
          type: StockLocationType.MOBILE_TECHNICIAN,
          status: StockLocationStatus.ACTIVE,
          responsibleRefId: MOBILE_RESPONSIBLE_ID,
          maxCapacity: '1.00',
          createdAt: '2026-06-25T12:00:00.000Z',
          updatedAt: '2026-06-25T12:00:00.000Z',
        },
      ];
      const custody = params?.custody as string | undefined;
      const filtered =
        custody === 'mobile'
          ? allLocations.filter((l) => l.type === StockLocationType.MOBILE_TECHNICIAN)
          : allLocations;
      return Promise.resolve({
        data: filtered,
        meta: { ...EMPTY_LIST_META, nextCursor: null, total: filtered.length },
      });
    });
    usersApiMock.list.mockResolvedValue({
      data: MOCK_TENANT_USERS,
      meta: { ...EMPTY_LIST_META, nextCursor: null, total: MOCK_TENANT_USERS.length },
    });
    inventoryApiMock.searchItemsForPicker.mockImplementation(
      (_params?: Record<string, unknown>, _opts?: Record<string, unknown>) =>
        Promise.resolve({
          data: [
            {
              id: 'item-1',
              label: 'ONT-001 - ONT WiFi 6',
              sublabel: 'CPE · Serializado',
            },
          ],
          total: 1,
        }),
    );
    inventoryApiMock.searchAssetsForPicker.mockResolvedValue({
      data: [],
      total: 0,
    });
    inventoryApiMock.searchLocationsForPicker.mockResolvedValue({
      data: [
        {
          id: 'loc-1',
          label: 'BOD-01 - Bodega principal',
          sublabel: 'Principal',
        },
      ],
      total: 1,
    });
    inventoryApiMock.createLocation.mockResolvedValue({
      id: 'loc-2',
      tenantId: 'tenant-1',
      code: 'MOV-01',
      name: 'Móvil zona norte',
      type: StockLocationType.MOBILE_TECHNICIAN,
      status: StockLocationStatus.ACTIVE,
      responsibleRefId: MOBILE_RESPONSIBLE_ID,
      maxCapacity: '10.00',
      createdAt: '2026-06-26T12:00:00.000Z',
      updatedAt: '2026-06-26T12:00:00.000Z',
    });
    inventoryApiMock.updateLocation.mockResolvedValue({
      id: 'loc-1',
      tenantId: 'tenant-1',
      code: 'BOD-01',
      name: 'Bodega principal actualizada',
      type: StockLocationType.MAIN_WAREHOUSE,
      status: StockLocationStatus.ACTIVE,
      responsibleRefId: UPDATED_RESPONSIBLE_ID,
      maxCapacity: '24.00',
      createdAt: '2026-06-25T12:00:00.000Z',
      updatedAt: '2026-06-26T12:00:00.000Z',
    });
    inventoryApiMock.listAssets.mockResolvedValue({
      data: [],
      meta: { ...EMPTY_LIST_META, nextCursor: null, total: 0 },
    });
    inventoryApiMock.listUsefulLifeAlerts.mockResolvedValue({
      data: [],
      total: 0,
      page: 1,
      pageSize: 20,
      limit: 20,
    });
    inventoryApiMock.listLoans.mockResolvedValue({ data: [], total: 0, page: 1, limit: 50 });
    inventoryApiMock.listReplenishmentSuggestions.mockResolvedValue([]);
    inventoryApiMock.stockOverview.mockResolvedValue({
      data: [],
      meta: { ...EMPTY_LIST_META, nextCursor: null, total: 0 },
      levelCounts: { all: 0, belowMinimum: 0, belowReorder: 0, ok: 0 },
    });
    inventoryApiMock.custodySummary.mockResolvedValue({
      data: [],
      meta: { ...EMPTY_LIST_META, nextCursor: null, total: 0 },
    });
    inventoryApiMock.listIssues.mockResolvedValue({
      data: [],
      meta: { ...EMPTY_LIST_META, nextCursor: null, total: 0 },
    });
    inventoryApiMock.listCounts.mockResolvedValue({
      data: [],
      meta: { ...EMPTY_LIST_META, nextCursor: null, total: 0 },
    });
    inventoryApiMock.listBalances.mockResolvedValue({
      data: [
        {
          id: 'bal-1',
          tenantId: 'tenant-1',
          itemId: 'item-1',
          locationId: 'loc-1',
          lotId: null,
          condition: StockBalanceCondition.NEW,
          quantityOnHand: '1',
          quantityReserved: '0',
          createdAt: '2026-06-25T12:00:00.000Z',
          updatedAt: '2026-06-25T12:00:00.000Z',
        },
      ],
      meta: { ...EMPTY_LIST_META, nextCursor: null, total: 1 },
    });
    purchasingApiMock.listRequests.mockResolvedValue({
      data: [
        {
          id: 'pr-1',
          tenantId: 'tenant-1',
          requestNumber: 'PR-000001',
          title: 'Reposición de ONT',
          status: PurchaseRequestStatus.PENDING_QUOTES,
          requestType: PurchaseRequestType.REPLENISHMENT,
          priority: PurchaseRequestPriority.NORMAL,
          requestedByUserId: 'user-1',
          requestingArea: 'Operaciones',
          justification: 'Reposición por consumo de campo',
          operationalRefType: null,
          operationalRefId: null,
          exceptionReason: null,
          approvedByUserId: null,
          neededByDate: '2026-06-30',
          notes: null,
          createdAt: '2026-06-25T12:00:00.000Z',
          updatedAt: '2026-06-25T12:00:00.000Z',
        },
      ],
      meta: { ...EMPTY_LIST_META, nextCursor: null, total: 1 },
    });
    purchasingApiMock.getRequestSummary.mockResolvedValue({
      pendingQuotes: 1,
      pendingApproval: 0,
      readyForPo: 0,
      pendingReceipt: 0,
      urgent: 0,
      overdue: 0,
    });
    inventoryApiMock.getIssueSummary.mockResolvedValue({
      REQUESTED: 0,
      APPROVED: 0,
      PICKING: 0,
      READY_TO_DISPATCH: 0,
    });
    purchasingApiMock.createRequest.mockResolvedValue({
      id: 'pr-2',
      tenantId: 'tenant-1',
      requestNumber: 'PR-000002',
      title: 'Nueva solicitud',
      status: PurchaseRequestStatus.PENDING_QUOTES,
      requestType: PurchaseRequestType.REPLENISHMENT,
      priority: PurchaseRequestPriority.NORMAL,
      requestedByUserId: 'user-1',
      requestingArea: 'Operaciones',
      justification: 'Reposición programada de inventario',
      operationalRefType: null,
      operationalRefId: null,
      exceptionReason: null,
      approvedByUserId: null,
      neededByDate: null,
      notes: null,
      createdAt: '2026-06-25T12:00:00.000Z',
      updatedAt: '2026-06-25T12:00:00.000Z',
    });
    purchasingApiMock.getRequestDetail.mockResolvedValue({
      request: {
        id: 'pr-1',
        tenantId: 'tenant-1',
        requestNumber: 'PR-000001',
        title: 'Reposición de ONT',
        status: PurchaseRequestStatus.PENDING_QUOTES,
        requestType: PurchaseRequestType.REPLENISHMENT,
        priority: PurchaseRequestPriority.NORMAL,
        requestedByUserId: 'user-1',
        requestingArea: 'Operaciones',
        justification: 'Reposición por consumo de campo',
        operationalRefType: null,
        operationalRefId: null,
        exceptionReason: null,
        approvedByUserId: null,
        neededByDate: '2026-06-30',
        notes: null,
        createdAt: '2026-06-25T12:00:00.000Z',
        updatedAt: '2026-06-25T12:00:00.000Z',
      },
      lines: [],
      quotes: [],
      awards: [],
      orders: [],
      estimatedAmount: 0,
      approvalPolicy: {
        canApprove: false,
        requiresException: false,
        blockingReason: 'Falta cotización',
        approvalLevel: 'SUPERVISOR',
      },
      rfq: null,
    });
    purchasingApiMock.getProviderSummary.mockResolvedValue({
      partyRefId: 'supplier-1',
      displayName: 'Proveedor Alfa',
      primaryContact: 'Ana Operaciones',
      phone: '3001234567',
      email: 'contacto@proveedor.test',
      city: 'Bogotá',
      status: 'Activo',
      privacyRestricted: false,
    });
    purchasingApiMock.searchSuppliers.mockResolvedValue({
      data: [
        {
          partyRefId: 'supplier-1',
          displayName: 'Proveedor Alfa',
          status: PartyStatus.ACTIVE,
          privacyRestricted: false,
          supplierCode: null,
        },
      ],
      total: 1,
      page: 1,
      limit: 20,
    });
    purchasingApiMock.listSuppliers.mockResolvedValue({
      data: [],
      total: 0,
      page: 1,
      limit: 20,
    });
    purchasingApiMock.addQuote.mockResolvedValue({
      id: 'quote-1',
      tenantId: 'tenant-1',
      purchaseRequestId: 'pr-1',
      partyRefId: 'supplier-1',
      quoteNumber: 'COT-001',
      amount: '350000',
      shippingCost: '0',
      currency: 'COP',
      validUntil: null,
      notes: null,
      createdAt: '2026-06-25T12:00:00.000Z',
      updatedAt: '2026-06-25T12:00:00.000Z',
    });
    purchasingApiMock.approveRequest.mockResolvedValue({
      id: 'pr-1',
      tenantId: 'tenant-1',
      requestNumber: 'PR-000001',
      title: 'Reposición de ONT',
      status: PurchaseRequestStatus.APPROVED,
      requestType: PurchaseRequestType.REPLENISHMENT,
      priority: PurchaseRequestPriority.NORMAL,
      requestedByUserId: 'user-1',
      requestingArea: 'Operaciones',
      justification: 'Reposición por consumo de campo',
      operationalRefType: null,
      operationalRefId: null,
      exceptionReason: null,
      approvedByUserId: 'user-1',
      neededByDate: '2026-06-30',
      notes: null,
      createdAt: '2026-06-25T12:00:00.000Z',
      updatedAt: '2026-06-25T12:00:00.000Z',
    });
    purchasingApiMock.createOrder.mockResolvedValue({
      id: 'po-1',
      tenantId: 'tenant-1',
      orderNumber: 'PO-000001',
      purchaseRequestId: 'pr-1',
      partyRefId: 'supplier-1',
      status: PurchaseOrderStatus.APPROVED,
      expectedDeliveryDate: null,
      approvedByUserId: 'user-1',
      cancellationReason: null,
      cancelledByUserId: null,
      closedByUserId: null,
      notes: null,
      createdAt: '2026-06-25T12:00:00.000Z',
      updatedAt: '2026-06-25T12:00:00.000Z',
    });
    purchasingApiMock.listOrders.mockResolvedValue({
      data: [],
      meta: {
        nextCursor: null,
        total: 0,
        totalIsEstimate: false,
        page: 1,
        limit: 100,
        totalPages: 0,
        hasMore: false,
        mode: 'page',
        capabilities: { randomAccess: true, sortableFields: [] },
        sort: null,
      },
    });
    purchasingApiMock.getOrder.mockResolvedValue({
      id: 'po-1',
      tenantId: 'tenant-1',
      orderNumber: 'PO-000001',
      purchaseRequestId: 'pr-1',
      partyRefId: 'supplier-1',
      status: PurchaseOrderStatus.APPROVED,
      expectedDeliveryDate: null,
      approvedByUserId: 'user-1',
      cancellationReason: null,
      cancelledByUserId: null,
      closedByUserId: null,
      notes: null,
      createdAt: '2026-06-25T12:00:00.000Z',
      updatedAt: '2026-06-25T12:00:00.000Z',
      lines: [],
    });
    purchasingApiMock.receiveOrder.mockResolvedValue({
      receipt: {
        id: 'gr-1',
        tenantId: 'tenant-1',
        receiptNumber: 'GR-000001',
        purchaseOrderId: 'po-1',
        status: GoodsReceiptStatus.COMPLETED,
        receivedAt: '2026-06-25T12:00:00.000Z',
        receivedByUserId: 'user-1',
        notes: null,
        createdAt: '2026-06-25T12:00:00.000Z',
        updatedAt: '2026-06-25T12:00:00.000Z',
      },
      movement: {
        id: 'mov-1',
        tenantId: 'tenant-1',
        movementNumber: 'MOV-000001',
        origin: StockMovementOrigin.PURCHASE_RECEIPT,
        originContext: 'purchasing.receipt',
        originRefId: 'gr-1',
        idempotencyKey: 'receipt',
        notes: null,
        actorUserId: 'user-1',
        reversedByMovementId: null,
        isReversal: false,
        createdAt: '2026-06-25T12:00:00.000Z',
        updatedAt: '2026-06-25T12:00:00.000Z',
      },
      lines: [],
    });
    inventoryApiMock.transfer.mockResolvedValue({
      movement: {
        id: 'mov-2',
        tenantId: 'tenant-1',
        movementNumber: 'MOV-000002',
        origin: StockMovementOrigin.TRANSFER,
        originContext: 'inventory.transfer',
        originRefId: 'item-1',
        idempotencyKey: 'transfer',
        notes: null,
        actorUserId: 'user-1',
        reversedByMovementId: null,
        isReversal: false,
        createdAt: '2026-06-25T12:00:00.000Z',
        updatedAt: '2026-06-25T12:00:00.000Z',
      },
      lines: [],
    });
    inventoryApiMock.sale.mockResolvedValue({
      movement: {
        id: 'mov-3',
        tenantId: 'tenant-1',
        movementNumber: 'MOV-000003',
        origin: StockMovementOrigin.SALE,
        originContext: 'inventory.sale',
        originRefId: 'sale-1',
        idempotencyKey: 'sale',
        notes: null,
        actorUserId: 'user-1',
        reversedByMovementId: null,
        isReversal: false,
        createdAt: '2026-06-25T12:00:00.000Z',
        updatedAt: '2026-06-25T12:00:00.000Z',
      },
      lines: [],
    });
    inventoryApiMock.registerReturn.mockResolvedValue({
      movement: {
        id: 'mov-4',
        tenantId: 'tenant-1',
        movementNumber: 'MOV-000004',
        origin: StockMovementOrigin.RETURN,
        originContext: 'inventory.return',
        originRefId: 'return-1',
        idempotencyKey: 'return',
        notes: null,
        actorUserId: 'user-1',
        reversedByMovementId: null,
        isReversal: false,
        createdAt: '2026-06-25T12:00:00.000Z',
        updatedAt: '2026-06-25T12:00:00.000Z',
      },
      lines: [],
    });
    inventoryApiMock.writeOff.mockResolvedValue(
      buildWriteOffRecord({ status: WriteOffStatus.PENDING_APPROVAL }),
    );
    (inventoryApiMock.writeOffs.list as jest.Mock).mockImplementation(
      async (params?: { status?: WriteOffStatus }) => {
        if (params?.status === WriteOffStatus.PENDING_APPROVAL) {
          return {
            data: [buildWriteOffRecord()],
            meta: { total: 1, page: 1, limit: 50 },
          };
        }

        return {
          data: [
            buildWriteOffRecord({
              id: 'wo-2',
              status: WriteOffStatus.COMPLETED,
              stockMovementId: 'mov-5',
              movementNumber: 'MOV-000005',
              approvedByUserId: 'user-admin',
              approvedAt: '2026-06-26T12:00:00.000Z',
            }),
          ],
          meta: { total: 1, page: 1, limit: 50 },
        };
      },
    );
    (inventoryApiMock.writeOffs.approve as jest.Mock).mockResolvedValue(
      buildWriteOffRecord({
        status: WriteOffStatus.COMPLETED,
        stockMovementId: 'mov-5',
        movementNumber: 'MOV-000005',
        approvedByUserId: 'user-admin',
        approvedAt: '2026-06-26T12:00:00.000Z',
      }),
    );
    (inventoryApiMock.writeOffs.reject as jest.Mock).mockResolvedValue(
      buildWriteOffRecord({
        status: WriteOffStatus.REJECTED,
        rejectedByUserId: 'user-admin',
        rejectedAt: '2026-06-26T12:00:00.000Z',
        rejectionNotes: 'Stock insuficiente',
      }),
    );
  });

  it('expone etiquetas amigables para enums del módulo', () => {
    expect(getPurchaseRequestStatusLabel(PurchaseRequestStatus.PENDING_QUOTES)).toBe(
      'Pendiente de cotizaciones',
    );
    expect(formatInventoryCurrency('120000')).toContain('$');
    expect(getWriteOffReasonLabel(WriteOffReason.DAMAGED)).toBe('Daño');
  });

  it('si falla la lectura del tablero dice «Sin dato» y «Volver a cargar» lo relee', async () => {
    const user = userEvent.setup();
    inventoryApiMock.dashboard.mockRejectedValueOnce(new Error('fallo'));
    render(<InventoryClient />);

    const retry = await screen.findByRole('button', { name: 'Volver a cargar Con existencia' });
    expect(screen.getAllByText('Sin dato')).toHaveLength(4);
    const reads = inventoryApiMock.dashboard.mock.calls.length;

    await user.click(retry);

    await waitFor(() => expect(screen.queryByText('Sin dato')).not.toBeInTheDocument());
    expect(inventoryApiMock.dashboard.mock.calls.length).toBeGreaterThan(reads);
    expect(screen.getByRole('link', { name: /Bajo mínimo/ })).toHaveAttribute(
      'href',
      expect.stringContaining('stock.level=below-minimum'),
    );
  });

  it('renderiza el dashboard y el workspace de compras', async () => {
    render(<InventoryClient />);

    expect(screen.getByRole('heading', { name: 'Inventario' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Actualizar' })).not.toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText('Con existencia')).toBeInTheDocument();
    });

    expect(screen.getByText('Productos bajo mínimo')).toBeInTheDocument();
    expect(screen.getByText('Atención ahora')).toBeInTheDocument();
    expect(screen.getByTestId('summary-assets-cta')).toBeInTheDocument();
    expect(screen.queryByText('Vista previa de productos')).not.toBeInTheDocument();
    expect(screen.queryByText('Material registrado')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('tablist', { name: 'Secciones de inventario' }),
    ).not.toBeInTheDocument();
    const overview = screen.getByRole('button', { name: 'Vista general' });
    expect(overview).toHaveAttribute('aria-current', 'page');
    expect(overview).toHaveClass('bg-iwana-surface-soft');
    expect(overview.querySelector('.bg-iwana-secondary')).not.toBeNull();
    expect(screen.queryByText('Catálogo de productos')).not.toBeInTheDocument();
    expect(screen.getByText('Operación')).toBeInTheDocument();
    expect(screen.getByText('Seguimiento')).toBeInTheDocument();
    for (const name of [
      'Vista general',
      'Catálogo',
      'Existencias',
      'Compras',
      'Proveedores',
      'Bodegas',
      'Salidas',
      'Conteos',
      'Activos',
      'Movimientos',
      'Bajas',
    ]) {
      expect(screen.getByRole('button', { name })).toBeInTheDocument();
    }

    fireEvent.click(screen.getByRole('button', { name: 'Compras' }));

    await waitFor(() => {
      expect(screen.getByRole('group', { name: 'Indicadores de compras' })).toBeInTheDocument();
      expect(
        within(screen.getByRole('table', { name: 'Solicitudes' })).getByText('PR-000001'),
      ).toBeInTheDocument();
      expect(screen.getByText('Por cotizar')).toBeInTheDocument();
    });
    expect(screen.queryByText('Con existencia')).not.toBeInTheDocument();
  });

  it('lee una solicitud ya recibida como cerrada', async () => {
    purchasingApiMock.listRequests.mockResolvedValue({
      data: [
        {
          id: 'pr-recibida',
          tenantId: 'tenant-1',
          requestNumber: 'PR-000009',
          title: 'Reposición de ONT recibida',
          status: PurchaseRequestStatus.CONVERTED_TO_PO,
          fulfillmentStatus: PurchaseRequestFulfillmentStatus.RECEIVED,
          requestType: PurchaseRequestType.REPLENISHMENT,
          priority: PurchaseRequestPriority.NORMAL,
          requestedByUserId: 'user-1',
          requestingArea: 'Operaciones',
          justification: 'Reposición por consumo de campo',
          operationalRefType: null,
          operationalRefId: null,
          exceptionReason: null,
          approvedByUserId: 'user-admin',
          neededByDate: '2026-06-30',
          notes: null,
          createdAt: '2026-06-25T12:00:00.000Z',
          updatedAt: '2026-06-28T12:00:00.000Z',
        },
      ],
      meta: { ...EMPTY_LIST_META, nextCursor: null, total: 1 },
    });

    render(<InventoryClient />);

    await waitFor(() => {
      expect(screen.getByText('Con existencia')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Compras' }));

    // Ola 5: bajo `md` la lista se pinta también como `DataList`; las consultas van en la tabla.
    const requestsTable = () => screen.getByRole('table', { name: 'Solicitudes' });
    await waitFor(() => {
      expect(within(requestsTable()).getByText('PR-000009')).toBeInTheDocument();
    });

    // La celda Estado de la fila, no el selector de filtros (que sí lista el enum administrativo).
    const row = within(requestsTable()).getByText('PR-000009').closest('tr');
    expect(row).not.toBeNull();
    expect(within(row as HTMLElement).getByText('Recibida y cerrada')).toBeInTheDocument();
    expect(
      within(row as HTMLElement).queryByText('Convertida en orden de compra'),
    ).not.toBeInTheDocument();
  });

  it('«Activos a vigilar» pide los tres estados al servidor y usa su total', async () => {
    inventoryApiMock.listAssets.mockImplementation(async (params?: { status?: string }) =>
      params?.status
        ? {
            data: [
              {
                id: 'asset-9',
                serialNumber: 'SN-REPARACION',
                currentStatus: SerializedAssetStatus.IN_REPAIR,
              } as never,
            ],
            meta: { ...EMPTY_LIST_META, nextCursor: null, total: 43 },
          }
        : { data: [], meta: { ...EMPTY_LIST_META, nextCursor: null, total: 0 } },
    );

    render(<InventoryClient />);

    expect(await screen.findByText('SN-REPARACION')).toBeInTheDocument();
    expect(screen.getByText('Mostrando 1 de 43.')).toBeInTheDocument();
    expect(inventoryApiMock.listAssets).toHaveBeenCalledWith({
      status: 'IN_REPAIR,IN_TESTING,LOST',
      page: 1,
      limit: 6,
    });
  });

  it('si falla la consulta de activos a vigilar no afirma que no haya ninguno', async () => {
    inventoryApiMock.listAssets.mockImplementation(async (params?: { status?: string }) => {
      if (params?.status) throw new Error('fallo');
      return { data: [], meta: { ...EMPTY_LIST_META, nextCursor: null, total: 0 } };
    });

    render(<InventoryClient />);

    expect(await screen.findByText('Activos no disponibles')).toBeInTheDocument();
    expect(screen.queryByText('Sin activos críticos')).not.toBeInTheDocument();
    expect(screen.getByText('Con existencia')).toBeInTheDocument();
  });

  it('marca los productos bajo mínimo con texto y tono de alerta, sin lima', async () => {
    const row = (id: string, level: 'out' | 'below-minimum', available: string) => ({
      id,
      sku: id,
      name: `Producto ${id}`,
      category: { id: 'cat-cpe', name: 'CPE' },
      controlMode: 'QUANTITY' as const,
      unitOfMeasure: 'UNIT',
      onHand: available,
      reserved: '0.00',
      available,
      unavailable: '0.00',
      locationOnHand: null,
      minimumStock: '5.00',
      reorderPoint: '8.00',
      level,
    });
    inventoryApiMock.stockOverview.mockResolvedValue({
      data: [row('A', 'out', '0.00'), row('B', 'below-minimum', '2.00')],
      meta: { ...EMPTY_LIST_META, nextCursor: null, total: 9 },
      levelCounts: { all: 9, belowMinimum: 9, belowReorder: 0, ok: 0 },
    });

    render(<InventoryClient />);

    const section = (await screen.findByRole('heading', { name: 'Productos bajo mínimo' })).closest(
      'section',
    ) as HTMLElement;
    expect(await within(section).findByText('Sin disponible')).toBeInTheDocument();
    expect(within(section).getByText('Bajo mínimo')).toBeInTheDocument();
    expect(within(section).getByText('Mostrando 2 de 9.')).toBeInTheDocument();
    expect(section.querySelector('[class*="text-iwana-secondary"]')).toBeNull();
    expect(inventoryApiMock.stockOverview).toHaveBeenCalledWith({
      level: 'below-minimum',
      page: 1,
      limit: 6,
    });
  });

  it('renderiza la pestaña Salidas', async () => {
    render(<InventoryClient />);

    await waitFor(() => {
      expect(screen.getByText('Con existencia')).toBeInTheDocument();
    });

    expect(screen.getByRole('button', { name: 'Salidas' })).toBeInTheDocument();
  });

  it('Búsqueda CA-26: el enlace `/dashboard/inventory?abrir={id}` abre la ficha del equipo y deja la URL limpia', async () => {
    searchParamsMock = new URLSearchParams('abrir=asset-001');
    inventoryApiMock.getAsset.mockReset();
    inventoryApiMock.getAsset.mockResolvedValue(buildAssetDetail());

    render(<InventoryClient />);

    const drawer = await screen.findByTestId('serialized-asset-detail-drawer');
    expect(await within(drawer).findByTestId('asset-detail-section-header')).toBeInTheDocument();
    expect(inventoryApiMock.getAsset).toHaveBeenCalledTimes(1);
    expect(inventoryApiMock.getAsset).toHaveBeenCalledWith(
      'asset-001',
      expect.objectContaining({ lifecyclePage: 1 }),
    );
    expect(replaceMock).toHaveBeenCalledWith('/dashboard/inventory', { scroll: false });
  });

  it('Búsqueda CA-26: si el equipo ya no existe (404) avisa sin abrir una ficha rota y deja la URL limpia', async () => {
    searchParamsMock = new URLSearchParams('abrir=asset-gone');
    inventoryApiMock.getAsset.mockReset();
    inventoryApiMock.getAsset.mockRejectedValue(new ApiError(404, 'NOT_FOUND', 'No existe'));

    render(<InventoryClient />);

    expect(await screen.findByText('No fue posible abrir el activo')).toBeInTheDocument();
    expect(screen.getByText('El recurso solicitado ya no está disponible.')).toBeInTheDocument();
    expect(screen.queryByTestId('serialized-asset-detail-drawer')).not.toBeInTheDocument();
    expect(inventoryApiMock.getAsset).toHaveBeenCalledTimes(1);
    expect(replaceMock).toHaveBeenCalledWith('/dashboard/inventory', { scroll: false });
  });

  it('abre bodegas cuando tab=locations viene en la URL', async () => {
    searchParamsMock = new URLSearchParams('tab=locations');

    render(<InventoryClient initialTab="locations" />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Bodegas' })).toHaveAttribute(
        'aria-current',
        'page',
      );
      expect(screen.getByRole('heading', { name: 'Bodegas' })).toBeInTheDocument();
    });
  });

  it('abre el diálogo de crear bodega cuando tab=locations/Crear bodega viene en la URL', async () => {
    searchParamsMock = new URLSearchParams('tab=locations/Crear bodega');

    render(<InventoryClient initialTab="locations/Crear bodega" />);

    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: 'Crear bodega' })).toBeInTheDocument();
    });
  });

  it('permite crear una bodega desde la pestaña de bodegas', async () => {
    const user = userEvent.setup();
    render(<InventoryClient initialTab="locations" />);

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Bodegas' })).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: 'Crear bodega' }));

    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/^Nombre de la bodega/), 'Bodega zona norte');
    await user.click(within(dialog).getByRole('combobox', { name: 'Persona a cargo' }));
    await user.click(screen.getByRole('option', { name: 'Técnico Norte' }));
    await user.type(within(dialog).getByLabelText('Límite de unidades'), '10');
    await user.click(within(dialog).getByRole('button', { name: 'Crear bodega' }));

    await waitFor(() => {
      expect(inventoryApiMock.createLocation).toHaveBeenCalledWith({
        name: 'Bodega zona norte',
        type: StockLocationType.MAIN_WAREHOUSE,
        status: StockLocationStatus.ACTIVE,
        responsibleRefId: MOBILE_RESPONSIBLE_ID,
        maxCapacity: 10,
      });
    });
  });

  it('no ofrece bodegas móviles: se crean en Unidades móviles', async () => {
    const user = userEvent.setup();
    render(<InventoryClient initialTab="locations" />);

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Bodegas' })).toBeInTheDocument();
    });

    await user.click(screen.getAllByRole('button', { name: 'Crear bodega' })[0]!);

    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('combobox', { name: /^Tipo/ }));

    expect(screen.getByRole('option', { name: 'Bodega principal' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'Técnico en campo' })).not.toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'Cuadrilla en campo' })).not.toBeInTheDocument();
  });

  it('al editar una bodega móvil no cambia responsable ni estado y enlaza a su unidad', async () => {
    const user = userEvent.setup();
    render(<InventoryClient initialTab="locations" />);

    const locationsTable = await screen.findByRole('table', { name: 'Bodegas' });
    await user.click(within(locationsTable).getByRole('button', { name: /^Editar (?!Bodega)/ }));

    const dialog = await screen.findByRole('dialog');
    expect(
      within(dialog).queryByRole('combobox', { name: 'Persona a cargo' }),
    ).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('combobox', { name: 'Estado' })).not.toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Ir a la unidad' })).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Guardar cambios' }));

    await waitFor(() => {
      expect(inventoryApiMock.updateLocation).toHaveBeenCalledWith('loc-2', {
        name: 'Técnico zona norte',
        maxCapacity: 1,
      });
    });
  });

  it('permite editar responsable y capacidad de una bodega existente', async () => {
    const user = userEvent.setup();
    render(<InventoryClient initialTab="locations" />);

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Bodegas' })).toBeInTheDocument();
    });

    // `DataList` duplica el botón en jsdom: se consulta la tabla de bodegas.
    const locationsTable = await screen.findByRole('table', { name: 'Bodegas' });
    await user.click(
      within(locationsTable).getByRole('button', { name: 'Editar Bodega principal' }),
    );

    const dialog = await screen.findByRole('dialog');
    const nameInput = within(dialog).getByLabelText(/^Nombre de la bodega/);
    const capacityInput = within(dialog).getByLabelText('Límite de unidades');

    await user.clear(nameInput);
    await user.type(nameInput, 'Bodega principal actualizada');
    await user.click(within(dialog).getByRole('combobox', { name: 'Persona a cargo' }));
    await user.click(screen.getByRole('option', { name: 'Ana Pérez' }));
    await user.clear(capacityInput);
    await user.type(capacityInput, '24');
    await user.click(within(dialog).getByRole('button', { name: 'Guardar cambios' }));

    await waitFor(() => {
      expect(inventoryApiMock.updateLocation).toHaveBeenCalledWith('loc-1', {
        name: 'Bodega principal actualizada',
        status: StockLocationStatus.ACTIVE,
        responsibleRefId: UPDATED_RESPONSIBLE_ID,
        maxCapacity: 24,
      });
    });
  });

  it('redirige custody=mobile de Bodegas a Existencias filtrada por «Con técnicos»', async () => {
    searchParamsMock = new URLSearchParams('tab=locations&custody=mobile');

    render(<InventoryClient initialTab="locations" />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Existencias' })).toHaveAttribute(
        'aria-current',
        'page',
      );
      expect(inventoryApiMock.stockOverview).toHaveBeenCalledWith(
        expect.objectContaining({ custody: true }),
      );
    });
    expect(replaceMock).toHaveBeenCalledWith(
      '/dashboard/inventory?tab=stock&stock.location=custody',
      expect.objectContaining({ scroll: false }),
    );
    expect(pushMock).not.toHaveBeenCalled();
  });

  it('«Ver existencias» de una bodega abre Existencias filtrada por ella', async () => {
    const user = userEvent.setup();
    const warehouseId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    inventoryApiMock.listLocations.mockResolvedValue({
      data: [
        {
          id: warehouseId,
          tenantId: 'tenant-1',
          code: 'BOD-01',
          name: 'Bodega principal',
          type: StockLocationType.MAIN_WAREHOUSE,
          status: StockLocationStatus.ACTIVE,
          responsibleRefId: null,
          maxCapacity: null,
          createdAt: '2026-06-25T12:00:00.000Z',
          updatedAt: '2026-06-25T12:00:00.000Z',
        },
      ],
      meta: { ...EMPTY_LIST_META, nextCursor: null, total: 1 },
    });
    render(<InventoryClient initialTab="locations" />);

    const locationsTable = await screen.findByRole('table', { name: 'Bodegas' });
    await user.click(
      within(locationsTable).getByRole('button', {
        name: 'Ver existencias de Bodega principal',
      }),
    );

    await waitFor(() =>
      expect(inventoryApiMock.stockOverview).toHaveBeenCalledWith(
        expect.objectContaining({ stockLocationId: warehouseId }),
      ),
    );
    expect(pushMock).toHaveBeenCalledWith(
      `/dashboard/inventory?tab=stock&stock.location=${warehouseId}`,
      expect.objectContaining({ scroll: false }),
    );
  });

  it('limita los retornos a estados operativos permitidos', async () => {
    const user = userEvent.setup();
    render(<InventoryClient />);

    await waitFor(() => {
      expect(screen.getByText('Con existencia')).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: 'Movimientos' }));
    await user.type((await screen.findAllByLabelText('Serial (opcional)'))[1]!, 'SN-001');

    const statusSelect = await screen.findByRole('combobox', {
      name: 'Estado del activo al llegar',
    });
    expect(statusSelect).toHaveTextContent('En tránsito');
    await user.click(statusSelect);
    expect(await screen.findByRole('option', { name: 'En tránsito' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'En pruebas' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'Disponible' })).not.toBeInTheDocument();
  });

  it('permite crear una solicitud con lineas desde el compositor', async () => {
    mockPurchasingPermissions();
    const user = userEvent.setup();
    render(<InventoryClient />);

    await waitFor(() => {
      expect(screen.getByText('Con existencia')).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: 'Compras' }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Nueva solicitud' })).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: 'Nueva solicitud' }));

    await waitFor(() => {
      expect(screen.getByLabelText(/T[ií]tulo/i)).toBeInTheDocument();
    });

    const searchInput = screen.getByRole('combobox', { name: /Buscar producto/i });
    await user.type(searchInput, 'ONT');
    await user.click(await screen.findByRole('option', { name: /ONT-001 - ONT WiFi 6/i }));

    fireEvent.change(screen.getByLabelText(/T[ií]tulo/i), {
      target: { value: 'Nueva solicitud de abastecimiento' },
    });
    fireEvent.change(screen.getByLabelText(/[ÁA]rea solicitante/i), {
      target: { value: 'Operaciones' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Agregar justificación \(opcional\)/i }));
    fireEvent.change(screen.getByLabelText(/Justificaci[oó]n/i), {
      target: { value: 'Reposicion programada por consumo de campo en zona norte' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Crear solicitud' }));

    await waitFor(() => {
      expect(purchasingApiMock.createRequest).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Nueva solicitud de abastecimiento',
          requestingArea: 'Operaciones',
          lines: expect.arrayContaining([
            expect.objectContaining({
              quantityRequested: 1,
            }),
          ]),
        }),
      );
    });
  }, 15000);

  it('switches from tray mode to create mode without keeping the tray visible', async () => {
    mockPurchasingPermissions();
    const user = userEvent.setup();
    mockMatchMedia(true);
    render(<InventoryClient />);

    await waitFor(() => {
      expect(screen.getByText('Con existencia')).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: 'Compras' }));

    await waitFor(() => {
      expect(screen.getByText('Listado de solicitudes')).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: 'Nueva solicitud' }));

    expect(screen.getByText('Nueva solicitud de compra')).toBeInTheDocument();
    expect(screen.queryByText('Listado de solicitudes')).not.toBeInTheDocument();
  });

  it('returns to tray mode without resetting active filters', async () => {
    mockPurchasingPermissions();
    const user = userEvent.setup();
    mockMatchMedia(true);
    render(<InventoryClient />);

    await waitFor(() => {
      expect(screen.getByText('Con existencia')).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: 'Compras' }));

    const searchInput = await screen.findByLabelText('Buscar');
    await user.type(searchInput, 'Reposición');
    expect(searchInput).toHaveValue('Reposición');

    await user.click(screen.getByRole('button', { name: 'Nueva solicitud' }));
    await user.click(screen.getByRole('button', { name: 'Volver al listado' }));

    expect(await screen.findByText('Listado de solicitudes')).toBeInTheDocument();
    expect(screen.getByLabelText('Buscar')).toHaveValue('Reposición');
  });

  it('keeps create mode open when request creation fails', async () => {
    mockPurchasingPermissions();
    mockMatchMedia(true);
    purchasingApiMock.createRequest.mockRejectedValueOnce(
      new ApiError(500, 'PURCHASE_REQUEST_CREATE_FAILED', 'No se pudo crear la solicitud.'),
    );

    render(<InventoryClient />);

    await waitFor(() => {
      expect(screen.getByText('Con existencia')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Compras' }));
    fireEvent.click(screen.getByRole('button', { name: 'Nueva solicitud' }));

    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: /Buscar producto/i })).toBeInTheDocument();
    });

    const user = userEvent.setup();
    const searchInput = screen.getByRole('combobox', { name: /Buscar producto/i });
    await user.type(searchInput, 'ONT');
    await user.click(await screen.findByRole('option', { name: /ONT-001 - ONT WiFi 6/i }));

    fireEvent.change(screen.getByLabelText(/T[ií]tulo/i), {
      target: { value: 'Nueva solicitud fallida' },
    });
    fireEvent.change(screen.getByLabelText(/[ÁA]rea solicitante/i), {
      target: { value: 'Operaciones' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Agregar justificación \(opcional\)/i }));
    fireEvent.change(screen.getByLabelText(/Justificaci[oó]n/i), {
      target: { value: 'Reposicion programada' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Crear solicitud' }));

    await waitFor(() => {
      expect(screen.getByText('Nueva solicitud de compra')).toBeInTheDocument();
      expect(screen.queryByText('Listado de solicitudes')).not.toBeInTheDocument();
      expect(screen.getByText('No se pudo crear la solicitud')).toBeInTheDocument();
    });
  }, 10000);

  it('shows a two-step create flow on mobile instead of a long dialog', async () => {
    mockPurchasingPermissions();
    mockMatchMedia(false);
    render(<InventoryClient />);

    await waitFor(() => {
      expect(screen.getByText('Con existencia')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Sección: Vista general' }));
    fireEvent.click(screen.getByRole('button', { name: 'Compras' }));
    fireEvent.click(screen.getByRole('button', { name: 'Nueva solicitud' }));

    expect(screen.getByText(/^Paso 1 de 2/)).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: /Buscar producto/i })).toBeInTheDocument();
    expect(screen.queryByText('Listado de solicitudes')).not.toBeInTheDocument();
  });

  it('abre el drawer de trabajo y muestra la ficha del proveedor', async () => {
    render(<InventoryClient />);

    await waitFor(() => {
      expect(screen.getByText('Con existencia')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Compras' }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Abrir' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Abrir' }));

    await waitFor(() => {
      expect(purchasingApiMock.getRequestDetail).toHaveBeenCalledWith('pr-1');
      expect(screen.getByText('Trabajar solicitud')).toBeInTheDocument();
    });
  });

  it('permite rechazar una solicitud pendiente desde el workbench', async () => {
    mockPurchasingPermissions();
    purchasingApiMock.rejectRequest.mockResolvedValue({
      id: 'pr-1',
      tenantId: 'tenant-1',
      requestNumber: 'PR-000001',
      title: 'Reposición de ONT',
      status: PurchaseRequestStatus.REJECTED,
      requestType: PurchaseRequestType.REPLENISHMENT,
      priority: PurchaseRequestPriority.NORMAL,
      requestedByUserId: 'user-1',
      requestingArea: 'Operaciones',
      justification: 'Reposición por consumo de campo',
      operationalRefType: null,
      operationalRefId: null,
      exceptionReason: null,
      approvedByUserId: null,
      neededByDate: '2026-06-30',
      notes: null,
      createdAt: '2026-06-25T12:00:00.000Z',
      updatedAt: '2026-06-25T12:00:00.000Z',
    });

    render(<InventoryClient />);

    await waitFor(() => {
      expect(screen.getByText('Con existencia')).toBeInTheDocument();
    });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Compras' }));
    });

    await act(async () => {
      fireEvent.click(await screen.findByRole('button', { name: 'Abrir' }));
    });

    await waitFor(() => {
      expect(screen.getByText('Trabajar solicitud')).toBeInTheDocument();
    });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Rechazar' }));
    });

    const reasonField = await screen.findByLabelText('Motivo del rechazo');
    await act(async () => {
      fireEvent.change(reasonField, {
        target: { value: 'Cotización fuera de presupuesto' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Confirmar rechazo' }));
    });

    await waitFor(() => {
      expect(purchasingApiMock.rejectRequest).toHaveBeenCalledWith('pr-1', {
        reason: 'Cotización fuera de presupuesto',
      });
    });
  });

  it('adjudica líneas desde el workbench cuando la solicitud está aprobada', async () => {
    mockPurchasingPermissions();
    purchasingApiMock.getRequestDetail.mockResolvedValue({
      request: {
        id: 'pr-1',
        tenantId: 'tenant-1',
        requestNumber: 'PR-000001',
        title: 'Reposición de ONT',
        status: PurchaseRequestStatus.APPROVED,
        requestType: PurchaseRequestType.REPLENISHMENT,
        priority: PurchaseRequestPriority.NORMAL,
        requestedByUserId: 'user-1',
        requestingArea: 'Operaciones',
        justification: 'Reposición por consumo de campo',
        operationalRefType: null,
        operationalRefId: null,
        exceptionReason: null,
        approvedByUserId: 'user-1',
        neededByDate: '2026-06-30',
        notes: null,
        createdAt: '2026-06-25T12:00:00.000Z',
        updatedAt: '2026-06-25T12:00:00.000Z',
      },
      lines: [
        {
          id: 'line-1',
          tenantId: 'tenant-1',
          purchaseRequestId: 'pr-1',
          sourceKind: 'INVENTORY_ITEM' as never,
          inventoryItemId: 'item-1',
          freeTextDescription: null,
          quantityRequested: '5',
          unitOfMeasure: 'unidad',
          suggestedPartyRefId: null,
          lineStatus: 'OPEN' as never,
          notes: null,
          createdAt: '2026-06-25T12:00:00.000Z',
          updatedAt: '2026-06-25T12:00:00.000Z',
        },
      ],
      quotes: [
        {
          id: 'quote-1',
          tenantId: 'tenant-1',
          purchaseRequestId: 'pr-1',
          partyRefId: 'supplier-1',
          quoteNumber: 'COT-100',
          amount: '900000',
          shippingCost: '0',
          currency: 'COP',
          validUntil: null,
          notes: null,
          lines: [
            {
              id: 'ql-1',
              tenantId: 'tenant-1',
              supplierQuoteId: 'quote-1',
              purchaseRequestLineId: 'line-1',
              quantity: '5',
              unitCost: '180000',
              lineAmount: '900000',
              createdAt: '2026-06-25T12:00:00.000Z',
              updatedAt: '2026-06-25T12:00:00.000Z',
            },
          ],
          createdAt: '2026-06-25T12:00:00.000Z',
          updatedAt: '2026-06-25T12:00:00.000Z',
        },
      ],
      awards: [],
      orders: [],
      estimatedAmount: 900000,
      approvalPolicy: {
        canApprove: false,
        requiresException: false,
        blockingReason: null,
        approvalLevel: 'MANAGER',
      },
      rfq: null,
    });
    purchasingApiMock.createAwards.mockResolvedValue([]);

    render(<InventoryClient />);

    await waitFor(() => {
      expect(screen.getByText('Con existencia')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Compras' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Abrir' }));

    await waitFor(() => {
      expect(screen.getByText('Trabajar solicitud')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('tab', { name: 'Adjudicación' }));
    const radios = await screen.findAllByRole('radio');
    expect(radios).toHaveLength(1);
    fireEvent.click(radios[0] as HTMLElement);
    fireEvent.click(await screen.findByRole('button', { name: 'Guardar adjudicación' }));

    await waitFor(() => {
      expect(purchasingApiMock.createAwards).toHaveBeenCalledWith(
        'pr-1',
        expect.objectContaining({
          awards: [
            expect.objectContaining({
              purchaseRequestLineId: 'line-1',
              awardedPartyRefId: 'supplier-1',
              awardedQuantity: 5,
              supplierQuoteId: 'quote-1',
            }),
          ],
        }),
      );
    });
  });

  it('revoca una adjudicación con confirmación y refresca el detalle', async () => {
    mockPurchasingPermissions();
    const user = userEvent.setup();
    purchasingApiMock.getRequestDetail.mockResolvedValue({
      request: {
        id: 'pr-1',
        tenantId: 'tenant-1',
        requestNumber: 'PR-000001',
        title: 'Reposición de ONT',
        status: PurchaseRequestStatus.APPROVED,
        requestType: PurchaseRequestType.REPLENISHMENT,
        priority: PurchaseRequestPriority.NORMAL,
        requestedByUserId: 'user-1',
        requestingArea: 'Operaciones',
        justification: 'Reposición por consumo de campo',
        operationalRefType: null,
        operationalRefId: null,
        exceptionReason: null,
        approvedByUserId: 'user-1',
        neededByDate: '2026-06-30',
        notes: null,
        createdAt: '2026-06-25T12:00:00.000Z',
        updatedAt: '2026-06-25T12:00:00.000Z',
      },
      lines: [
        {
          id: 'line-1',
          tenantId: 'tenant-1',
          purchaseRequestId: 'pr-1',
          sourceKind: 'INVENTORY_ITEM' as never,
          inventoryItemId: 'item-1',
          freeTextDescription: null,
          quantityRequested: '5',
          unitOfMeasure: 'unidad',
          suggestedPartyRefId: null,
          lineStatus: 'AWARDED' as never,
          notes: null,
          createdAt: '2026-06-25T12:00:00.000Z',
          updatedAt: '2026-06-25T12:00:00.000Z',
        },
        {
          id: 'line-2',
          tenantId: 'tenant-1',
          purchaseRequestId: 'pr-1',
          sourceKind: 'INVENTORY_ITEM' as never,
          inventoryItemId: 'item-1',
          freeTextDescription: null,
          quantityRequested: '3',
          unitOfMeasure: 'unidad',
          suggestedPartyRefId: null,
          lineStatus: 'OPEN' as never,
          notes: null,
          createdAt: '2026-06-25T12:00:00.000Z',
          updatedAt: '2026-06-25T12:00:00.000Z',
        },
      ],
      quotes: [
        {
          id: 'quote-1',
          tenantId: 'tenant-1',
          purchaseRequestId: 'pr-1',
          partyRefId: 'supplier-1',
          quoteNumber: 'COT-100',
          amount: '900000',
          shippingCost: '0',
          currency: 'COP',
          validUntil: null,
          notes: null,
          lines: [
            {
              id: 'ql-1',
              tenantId: 'tenant-1',
              supplierQuoteId: 'quote-1',
              purchaseRequestLineId: 'line-1',
              quantity: '5',
              unitCost: '180000',
              lineAmount: '900000',
              createdAt: '2026-06-25T12:00:00.000Z',
              updatedAt: '2026-06-25T12:00:00.000Z',
            },
          ],
          createdAt: '2026-06-25T12:00:00.000Z',
          updatedAt: '2026-06-25T12:00:00.000Z',
        },
      ],
      awards: [
        {
          id: 'award-1',
          tenantId: 'tenant-1',
          purchaseRequestLineId: 'line-1',
          supplierQuoteId: 'quote-1',
          awardedPartyRefId: 'supplier-1',
          awardedQuantity: '5',
          awardNotes: null,
          createdAt: '2026-06-25T12:00:00.000Z',
          updatedAt: '2026-06-25T12:00:00.000Z',
        },
      ],
      orders: [],
      estimatedAmount: 900000,
      approvalPolicy: {
        canApprove: false,
        requiresException: false,
        blockingReason: null,
        approvalLevel: 'MANAGER',
      },
      rfq: null,
    });
    purchasingApiMock.revokeAward.mockResolvedValue({
      awardId: 'award-1',
      lineStatusAfter: 'PENDING_QUOTE' as never,
      coverage: 'NOT_AWARDED' as never,
    });

    render(<InventoryClient />);

    await waitFor(() => {
      expect(screen.getByText('Con existencia')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Compras' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Abrir' }));

    await waitFor(() => {
      expect(screen.getByText('Trabajar solicitud')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('tab', { name: 'Adjudicación' }));
    await user.click(
      await screen.findByRole('button', { name: 'Revocar adjudicación de ONT WiFi 6' }),
    );
    await user.click(screen.getByRole('button', { name: 'Revocar adjudicación' }));

    await waitFor(() => {
      expect(purchasingApiMock.revokeAward).toHaveBeenCalledWith('pr-1', 'award-1');
    });
  });

  it('renderiza la pestaña Catálogo con filtros y tabla enriquecida', async () => {
    jest.useFakeTimers();
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });

    try {
      render(<InventoryClient />);

      await waitFor(() => {
        expect(screen.getByText('Con existencia')).toBeInTheDocument();
      });

      openCatalogProductsTab();

      await act(async () => {
        jest.advanceTimersByTime(1);
      });

      await waitFor(() => {
        expect(screen.getByText('Catálogo de productos')).toBeInTheDocument();
        expect(screen.getByLabelText('Buscar producto')).toBeInTheDocument();
        expect(screen.getAllByText('ONT-001').length).toBeGreaterThanOrEqual(1);
        expect(screen.getByText('Proveedor Alfa')).toBeInTheDocument();
        const productsTab = screen.getByRole('tab', { name: 'Productos', selected: true });
        // El estado activo lo pinta la receta subrayada del DS (`data-state`), no clases locales.
        expect(productsTab).toHaveAttribute('data-state', 'active');
      });

      await user.type(screen.getByLabelText('Buscar producto'), 'ONT');

      await act(async () => {
        jest.advanceTimersByTime(350);
      });

      await waitFor(() => {
        expect(
          inventoryApiMock.listItems.mock.calls.some(
            ([params]) => params && 'search' in params && params.search === 'ONT',
          ),
        ).toBe(true);
      });
    } finally {
      jest.runOnlyPendingTimers();
      jest.useRealTimers();
    }
  });

  it('F4 CA-F4-04: buscar por código de barras usa el buscador genérico (el search del backend ya lo resuelve)', async () => {
    jest.useFakeTimers();

    try {
      render(<InventoryClient />);

      await waitFor(() => {
        expect(screen.getByText('Con existencia')).toBeInTheDocument();
      });

      openCatalogProductsTab();

      await act(async () => {
        jest.advanceTimersByTime(1);
      });

      await waitFor(() => {
        expect(screen.getByLabelText('Buscar producto')).toBeInTheDocument();
      });

      // Sin buscador duplicado: el mismo search que filtra por SKU/nombre
      // resuelve barcode en el backend (list → OR sobre item.barcode).
      // fireEvent.change: fija el valor completo de una vez (debounce 300ms).
      fireEvent.change(screen.getByLabelText('Buscar producto'), {
        target: { value: '4006381333931' },
      });

      await act(async () => {
        jest.advanceTimersByTime(350);
      });

      await waitFor(() => {
        expect(
          inventoryApiMock.listItems.mock.calls.some(
            ([params]) => params && 'search' in params && params.search === '4006381333931',
          ),
        ).toBe(true);
      });
    } finally {
      jest.runOnlyPendingTimers();
      jest.useRealTimers();
    }
  });

  it('abre el alta mínima desde catálogo y crea un producto con datos base', async () => {
    render(<InventoryClient />);

    await waitFor(() => {
      expect(screen.getByText('Con existencia')).toBeInTheDocument();
    });

    openCatalogProductsTab();

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Nuevo producto' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Nuevo producto' }));

    await waitFor(() => {
      expect(screen.getByRole('dialog', { name: 'Nuevo producto' })).toBeInTheDocument();
    });

    expect(screen.queryByRole('tab', { name: 'General' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Código')).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Nombre'), {
      target: { value: 'Switch acceso capa 2' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Crear producto' }));

    await waitFor(() => {
      expect(inventoryApiMock.createItem).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'Switch acceso capa 2',
          categoryId: 'cat-cpe',
          itemKind: InventoryItemKind.STOCK,
          trackingMode: InventoryTrackingMode.CONSUMABLE,
          unitOfMeasure: 'UNIT',
          purchasable: true,
          inventoryControlled: true,
          status: InventoryItemStatus.ACTIVE,
        }),
      );
    });

    expect(inventoryApiMock.createItem.mock.calls[0]?.[0]).not.toHaveProperty('sku');

    await waitFor(() => {
      expect(
        screen.getByText(
          'Producto creado. Ya puedes usarlo en el catálogo y completar su configuración después.',
        ),
      ).toBeInTheDocument();
    });
  });

  describe('solo la última petición del catálogo aplica su resultado', () => {
    type CatalogPage = Awaited<ReturnType<typeof inventoryApi.listItems>>;
    type CatalogRequest = {
      params: Parameters<typeof inventoryApi.listItems>[0];
      resolve: (page: CatalogPage) => void;
      reject: (error: Error) => void;
    };
    let requests: CatalogRequest[];

    function page(names: string[], nextCursor: string | null = null): CatalogPage {
      return {
        data: names.map((name) => buildCatalogItem({ id: name, sku: `SKU-${name}`, name })),
        meta: {
          ...EMPTY_LIST_META,
          total: names.length,
          nextCursor,
          hasMore: nextCursor !== null,
        },
      };
    }

    async function settle(action: () => void, ms = 0) {
      await act(async () => {
        action();
        await jest.advanceTimersByTimeAsync(ms);
      });
    }

    async function search(value: string) {
      // 200 ms del `ListToolbar` (DS) y, ya renderizado el filtro, 300 ms del debounce del catálogo.
      await settle(
        () => fireEvent.change(screen.getByLabelText('Buscar producto'), { target: { value } }),
        200,
      );
      await settle(() => undefined, 300);
    }

    async function openCatalog(initial: CatalogPage) {
      render(<InventoryClient />);
      await settle(() => undefined);
      openCatalogProductsTab();
      await settle(() => undefined, 1);
      expect(requests).toHaveLength(1);
      await settle(() => requests[0]!.resolve(initial), 1);
    }

    const visible = (name: string) => screen.queryAllByText(name).length > 0;

    beforeEach(() => {
      jest.useFakeTimers();
      requests = [];
      // limit 6 es la vista previa de loadBootstrap, ajena al catálogo.
      inventoryApiMock.listItems.mockImplementation((params) =>
        params?.limit === 6
          ? Promise.resolve(page([]))
          : new Promise((resolve, reject) => requests.push({ params, resolve, reject })),
      );
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('conserva el producto creado cuando un GET anterior al alta llega el último', async () => {
      await openCatalog(page(['Existente']));
      await search('e');
      expect(requests).toHaveLength(2);

      await settle(() => fireEvent.click(screen.getByRole('button', { name: 'Nuevo producto' })));
      await settle(() =>
        fireEvent.change(screen.getByLabelText('Nombre'), { target: { value: 'Creado' } }),
      );
      await settle(() => fireEvent.click(screen.getByRole('button', { name: 'Crear producto' })));
      expect(inventoryApiMock.createItem).toHaveBeenCalledTimes(1);
      expect(requests).toHaveLength(3);

      await settle(() => requests[2]!.resolve(page(['Existente', 'Creado'])));
      expect(visible('Creado')).toBe(true);

      await settle(() => requests[1]!.resolve(page(['Existente'])));
      expect(visible('Creado')).toBe(true);
    });

    it('ignora la respuesta de un filtro anterior', async () => {
      await openCatalog(page(['Existente']));
      await search('a');
      await search('ab');
      expect(requests.map(({ params }) => params?.search)).toEqual([undefined, 'a', 'ab']);

      await settle(() => requests[2]!.resolve(page(['Filtro nuevo'])));
      await settle(() => requests[1]!.resolve(page(['Filtro viejo'])));

      expect(visible('Filtro nuevo')).toBe(true);
      expect(visible('Filtro viejo')).toBe(false);
    });

    it('no muestra el error ni termina la carga por una petición anterior', async () => {
      await openCatalog(page(['Existente']));
      await search('a');
      await settle(() => fireEvent.click(screen.getByRole('button', { name: 'Actualizar' })));
      expect(requests).toHaveLength(3);
      const refreshButton = screen.getByRole('button', { name: /Actualizar/ });
      // contrato 2026-12-08 §3.1: `loading` usa aria-disabled + aria-busy, no `disabled`
      expect(refreshButton).toHaveAttribute('aria-disabled', 'true');
      expect(refreshButton).toHaveAttribute('aria-busy', 'true');

      await settle(() => requests[1]!.reject(new Error('fallo viejo')));
      expect(screen.queryByText('No fue posible cargar el catálogo')).not.toBeInTheDocument();
      expect(refreshButton).toHaveAttribute('aria-disabled', 'true');

      await settle(() => requests[2]!.resolve(page(['Vigente'])));
      // §3.1: terminada la carga el botón vuelve a estar habilitado y sin estado ocupado.
      expect(refreshButton).toBeEnabled();
      expect(refreshButton).not.toHaveAttribute('aria-disabled', 'true');
      expect(refreshButton).not.toHaveAttribute('aria-busy', 'true');
      expect(visible('Vigente')).toBe(true);
    });

    it('muestra el error de la última petición aunque una anterior responda bien después', async () => {
      await openCatalog(page(['Existente']));
      await search('a');
      await search('ab');

      await settle(() => requests[2]!.reject(new Error('fallo vigente')));
      await settle(() => requests[1]!.resolve(page(['Filtro viejo'])));

      expect(screen.getByText('No fue posible cargar el catálogo')).toBeInTheDocument();
      expect(visible('Filtro viejo')).toBe(false);
    });

    it('«Cargar más» agrega su página sin relanzar la primera', async () => {
      await openCatalog(page(['Uno'], 'cursor-2'));
      await settle(() => fireEvent.click(screen.getByRole('button', { name: /Cargar más/ })), 1);
      expect(requests.map(({ params }) => params?.cursor)).toEqual([undefined, 'cursor-2']);

      await settle(() => requests[1]!.resolve(page(['Dos'], 'cursor-3')), 1);
      expect(visible('Uno')).toBe(true);
      expect(visible('Dos')).toBe(true);
      expect(requests).toHaveLength(2);

      await settle(() => fireEvent.click(screen.getByRole('button', { name: /Cargar más/ })), 1);
      expect(requests[2]!.params?.cursor).toBe('cursor-3');
    });

    it('descarta un «Cargar más» en vuelo si cambia el filtro', async () => {
      await openCatalog(page(['Uno'], 'cursor-2'));
      await settle(() => fireEvent.click(screen.getByRole('button', { name: /Cargar más/ })));
      await search('a');
      expect(requests.map(({ params }) => params?.cursor)).toEqual([
        undefined,
        'cursor-2',
        undefined,
      ]);

      await settle(() => requests[2]!.resolve(page(['Filtrado'])));
      await settle(() => requests[1]!.resolve(page(['Dos'], 'cursor-3')));

      expect(visible('Filtrado')).toBe(true);
      expect(visible('Dos')).toBe(false);
      expect(screen.queryByRole('button', { name: /Cargar más/ })).not.toBeInTheDocument();
    });

    it('«Cargar más» no desplaza una actualización en vuelo', async () => {
      await openCatalog(page(['Uno'], 'cursor-2'));
      await settle(() => fireEvent.click(screen.getByRole('button', { name: 'Actualizar' })));
      await settle(() => fireEvent.click(screen.getByRole('button', { name: /Cargar más/ })), 1);
      expect(requests).toHaveLength(2);

      await settle(() => requests[1]!.resolve(page(['Uno', 'Creado'], 'cursor-2')));
      expect(visible('Creado')).toBe(true);
    });
  });

  describe('respuestas fuera de orden en las demás cargas', () => {
    type HeldCall<T> = {
      args: unknown[];
      resolve: (value: T) => void;
      reject: (error: Error) => void;
    };
    type AsyncMethod = (...args: never[]) => Promise<unknown>;
    let restore: Array<() => void>;

    /** Retiene las llamadas para responderlas en el orden que pida la prueba. */
    function hold<F extends AsyncMethod>(
      method: F,
      when: (...args: Parameters<F>) => boolean = () => true,
    ) {
      const mock = method as unknown as jest.Mock;
      const original = mock.getMockImplementation();
      const calls: Array<HeldCall<Awaited<ReturnType<F>>>> = [];
      mock.mockImplementation((...args: Parameters<F>) =>
        when(...args)
          ? new Promise((resolve, reject) => calls.push({ args, resolve, reject }))
          : original?.(...args),
      );
      restore.push(() => mock.mockImplementation(original));
      return calls;
    }

    async function settle(action: () => void = () => undefined, ms = 1) {
      act(action);
      await act(async () => {
        await jest.advanceTimersByTimeAsync(ms);
      });
    }

    /** Responde todo lo retenido hasta que no salgan más llamadas. */
    async function drain<T>(calls: Array<HeldCall<T>>, value: T) {
      let answered = 0;
      while (answered < calls.length) {
        const from = answered;
        answered = calls.length;
        await settle(() => calls.slice(from).forEach((call) => call.resolve(value)));
      }
      return calls.length;
    }

    function list<T>(data: T[], nextCursor: string | null = null) {
      return {
        data,
        meta: {
          ...EMPTY_LIST_META,
          total: data.length,
          nextCursor,
          hasMore: nextCursor !== null,
        },
      };
    }

    const items = (...names: string[]) =>
      names.map((name) => buildCatalogItem({ id: name, sku: `SKU-${name}`, name }));
    const ids = (rows: Array<{ id: string }>) => rows.map((row) => row.id);
    const openTab = (name: string) =>
      settle(() => fireEvent.click(screen.getByRole('button', { name })));

    let sampleCategory: InventoryCategoryRecord;
    let sampleLocation: Awaited<ReturnType<typeof inventoryApi.listLocations>>['data'][number];
    let sampleBalance: Awaited<ReturnType<typeof inventoryApi.listBalances>>['data'][number];
    let sampleSupplier: Awaited<ReturnType<typeof purchasingApi.listSuppliers>>['data'][number];
    const categories = (...values: string[]) =>
      values.map((id) => ({ ...sampleCategory, id, name: id, code: id }));
    const locations = (...values: string[]) =>
      values.map((id) => ({ ...sampleLocation, id, name: id, code: id }));
    const balances = (...values: string[]) => values.map((id) => ({ ...sampleBalance, id }));

    async function start() {
      render(<InventoryClient />);
      await settle();
    }

    beforeEach(async () => {
      jest.useFakeTimers();
      restore = [];
      sampleCategory = (await inventoryApi.listCategories({})).data[0]!;
      sampleLocation = (await inventoryApi.listLocations({})).data[0]!;
      sampleBalance = (await inventoryApi.listBalances({})).data[0]!;
      sampleSupplier = (await purchasingApi.listSuppliers({})).data[0]!;
    });

    afterEach(() => {
      restore.forEach((undo) => undo());
      jest.useRealTimers();
    });

    describe('loadCategories', () => {
      async function openCategories(nextCursor: string | null = null) {
        await start();
        const calls = hold(inventoryApi.listCategories);
        await openTab('Catálogo');
        const count = await drain(calls, list(categories('base'), nextCursor));
        return { calls, count };
      }
      const search = (value: string) =>
        settle(() => mockProps.categories.onSearchChange(value), 300);

      it('ignora la respuesta de una búsqueda anterior', async () => {
        const { calls, count } = await openCategories();
        await search('a');
        await search('ab');
        expect(calls).toHaveLength(count + 2);
        await settle(() => calls[count + 1]!.resolve(list(categories('nueva'))));
        await settle(() => calls[count]!.resolve(list(categories('vieja'))));
        expect(ids(mockProps.categories.categories)).toEqual(['nueva']);
      });

      it('un fallo anterior no muestra error ni termina la carga vigente', async () => {
        const { calls, count } = await openCategories();
        await search('a');
        await settle(() => fireEvent.click(screen.getByRole('button', { name: 'Actualizar' })));
        await settle(() => calls[count]!.reject(new Error('fallo viejo')));
        expect(screen.queryByText('No fue posible cargar las categorías')).not.toBeInTheDocument();
        expect(mockProps.categories.isRefreshing).toBe(true);
        await settle(() => calls[count + 1]!.resolve(list(categories('nueva'))));
        expect(mockProps.categories.isRefreshing).toBe(false);
      });

      it('«Cargar más» agrega sin relanzar la primera página', async () => {
        const { calls, count } = await openCategories('c2');
        await settle(() => mockProps.categories.onLoadMore!());
        await settle(() => calls[count]!.resolve(list(categories('dos'), 'c3')));
        expect(calls[count]!.args[0]).toEqual(expect.objectContaining({ cursor: 'c2' }));
        expect(ids(mockProps.categories.categories)).toEqual(['base', 'dos']);
        expect(calls).toHaveLength(count + 1);
      });

      it('«Cargar más» no desplaza una actualización en vuelo', async () => {
        const { calls, count } = await openCategories('c2');
        await settle(() => fireEvent.click(screen.getByRole('button', { name: 'Actualizar' })));
        await settle(() => mockProps.categories.onLoadMore!());
        expect(calls).toHaveLength(count + 1);
        await settle(() => calls[count]!.resolve(list(categories('base', 'creada'), 'c2')));
        expect(ids(mockProps.categories.categories)).toEqual(['base', 'creada']);
      });
    });

    describe('ubicaciones de Existencias', () => {
      it('pide todas las páginas: el filtro y el traslado las necesitan completas', async () => {
        await start();
        const calls = hold(inventoryApi.listLocations);
        await openTab('Existencias');
        await settle(() => calls[0]!.resolve(list(locations('bodega'), 'c2')));
        expect(calls[1]!.args[0]).toEqual(expect.objectContaining({ cursor: 'c2' }));
        await settle(() => calls[1]!.resolve(list(locations('otra'))));
        expect(ids(mockProps.stock.locations)).toEqual(['bodega', 'otra']);
      });

      it('un fallo de una carga anterior no muestra error', async () => {
        await start();
        const calls = hold(inventoryApi.listLocations);
        await openTab('Existencias');
        const old = [...calls];
        await openTab('Bodegas');
        await settle(() =>
          calls.slice(old.length).forEach((c) => c.resolve(list(locations('nueva')))),
        );
        await settle(() => old.forEach((c) => c.reject(new Error('x'))));
        expect(screen.queryByText('No fue posible cargar Inventario')).not.toBeInTheDocument();
      });
    });

    describe('loadLocationsTab', () => {
      it('ignora una carga anterior y no drena sus existencias', async () => {
        await start();
        const calls = hold(inventoryApi.listLocations);
        await openTab('Bodegas');
        const old = calls.length;
        await openTab('Vista general');
        await openTab('Bodegas');
        expect(calls.length).toBeGreaterThan(old);
        await settle(() => calls.slice(old).forEach((c) => c.resolve(list(locations('nueva')))));
        inventoryApiMock.listBalances.mockClear();
        await settle(() => calls.slice(0, old).forEach((c) => c.resolve(list(locations('vieja')))));
        expect(ids(mockProps.locations.locations)).toEqual(['nueva']);
        expect(inventoryApi.listBalances).not.toHaveBeenCalled();
      });

      it('«Cargar más» agrega sin relanzar y sin desplazar una carga en vuelo', async () => {
        await start();
        const calls = hold(inventoryApi.listLocations);
        await openTab('Bodegas');
        const count = await drain(calls, list(locations('base'), 'c2'));
        await settle(() => mockProps.locations.onLoadMore!());
        await settle(() => calls[count]!.resolve(list(locations('dos'), 'c3')));
        expect(ids(mockProps.locations.locations)).toEqual(['base', 'dos']);
        expect(calls).toHaveLength(count + 1);

        await openTab('Vista general');
        await openTab('Bodegas');
        const reloading = calls.length;
        await settle(() => mockProps.locations.onLoadMore!());
        expect(calls).toHaveLength(reloading);
      });
    });

    describe('cargas que comparten estado', () => {
      it('Existencias no pisa bodegas ni saldos de Bodegas', async () => {
        await start();
        const held = hold(inventoryApi.listLocations);
        const heldBalances = hold(inventoryApi.listBalances);
        await openTab('Existencias');
        const oldLocations = [...held];
        await openTab('Bodegas');
        await settle(() =>
          held.slice(oldLocations.length).forEach((c) => c.resolve(list(locations('nueva')))),
        );
        await settle(() => heldBalances.forEach((c) => c.resolve(list(balances('nuevo')))));
        await settle(() => oldLocations.forEach((c) => c.resolve(list(locations('vieja')))));
        expect(ids(mockProps.locations.locations)).toEqual(['nueva']);
        expect(ids(mockProps.locations.balances)).toEqual(['nuevo']);
      });

      it('Bodegas no pisa bodegas ni saldos de Existencias', async () => {
        await start();
        const held = hold(inventoryApi.listLocations);
        await openTab('Bodegas');
        const old = [...held];
        await openTab('Existencias');
        await settle(() =>
          held.slice(old.length).forEach((c) => c.resolve(list(locations('nueva')))),
        );
        await settle(() => old.forEach((c) => c.resolve(list(locations('vieja')))));
        expect(ids(mockProps.stock.locations)).toEqual(['nueva']);
      });

      it('una operación que termina en otra pestaña vuelve a leer las existencias', async () => {
        await start();
        await openTab('Compras');
        const creates = hold(purchasingApi.createRequest);
        await settle(() => void mockProps.purchasing.onCreateRequest({} as never));
        await openTab('Existencias');
        const reads = inventoryApiMock.stockOverview.mock.calls.length;
        await settle(() => creates[0]!.resolve({ id: 'sol-1' } as never));
        await settle();
        expect(inventoryApiMock.stockOverview.mock.calls.length).toBeGreaterThan(reads);
      });

      it('tras un movimiento recarga existencias, custodia y resumen y lo avisa', async () => {
        await start();
        await openTab('Existencias');
        const reads = inventoryApiMock.stockOverview.mock.calls.length;
        const custody = inventoryApiMock.custodySummary.mock.calls.length;
        const dashboard = inventoryApiMock.dashboard.mock.calls.length;
        await settle(() => mockProps.stock.onStockChanged('Traslado registrado: MOV-1'));
        await settle();
        expect(screen.getByText('Traslado registrado: MOV-1')).toBeInTheDocument();
        expect(inventoryApiMock.stockOverview.mock.calls.length).toBeGreaterThan(reads);
        expect(inventoryApiMock.custodySummary.mock.calls.length).toBeGreaterThan(custody);
        expect(inventoryApiMock.dashboard.mock.calls.length).toBeGreaterThan(dashboard);
      });
    });

    describe('loadCatalogOptions', () => {
      it('solo aplica la última búsqueda: datos, error y fin de búsqueda', async () => {
        await start();
        await openTab('Compras');
        const calls = hold(inventoryApi.listCatalogOptions);
        await settle(() => {
          void mockProps.purchasing.onCatalogSearch!('a');
        });
        await settle(() => {
          void mockProps.purchasing.onCatalogSearch!('ab');
        });
        await settle(() => calls[0]!.reject(new Error('fallo viejo')));
        expect(
          screen.queryByText('No fue posible cargar el catálogo de compras'),
        ).not.toBeInTheDocument();
        expect(mockProps.purchasing.isCatalogSearching).toBe(true);
        await settle(() => calls[1]!.resolve([]));
        expect(mockProps.purchasing.isCatalogSearching).toBe(false);
      });

      it('la búsqueda vigente devuelve lo que encontró y, si falla, rechaza y muestra el error', async () => {
        await start();
        await openTab('Compras');
        const option = mockProps.purchasing.catalogOptions[0]!;
        const calls = hold(inventoryApi.listCatalogOptions);
        let found: Promise<unknown> = Promise.resolve();
        await settle(() => {
          found = mockProps.purchasing.onCatalogSearch!('a');
        });
        await settle(() => calls[0]!.resolve([{ ...option, id: 'hallada' }]));
        expect(ids((await found) as Array<{ id: string }>)).toEqual(['hallada']);

        let failed: Promise<unknown> = Promise.resolve();
        await settle(() => {
          failed = mockProps.purchasing.onCatalogSearch!('b').then(
            () => 'resuelve',
            () => 'rechaza',
          );
        });
        await settle(() => calls[1]!.reject(new Error('fallo')));
        expect(await failed).toBe('rechaza');
        expect(
          screen.getByText('No fue posible cargar el catálogo de compras'),
        ).toBeInTheDocument();
      });

      it('ignora las opciones de una búsqueda anterior', async () => {
        await start();
        await openTab('Compras');
        const option = mockProps.purchasing.catalogOptions[0]!;
        const calls = hold(inventoryApi.listCatalogOptions);
        await settle(() => {
          void mockProps.purchasing.onCatalogSearch!('a');
        });
        await settle(() => {
          void mockProps.purchasing.onCatalogSearch!('ab');
        });
        await settle(() => calls[1]!.resolve([{ ...option, id: 'nueva' }]));
        await settle(() => calls[0]!.resolve([{ ...option, id: 'vieja' }]));
        expect(ids(mockProps.purchasing.catalogOptions)).toEqual(['nueva']);
      });
    });

    describe('detalles', () => {
      type Order = Awaited<ReturnType<typeof purchasingApi.getOrder>>;
      const order = (id: string) =>
        ({ id, status: PurchaseOrderStatus.APPROVED, lines: [] }) as unknown as Order;

      it('la orden abierta antes no pisa la actual, ni con su fallo', async () => {
        await start();
        await openTab('Compras');
        const calls = hold(purchasingApi.getOrder);
        await settle(() => {
          void mockProps.purchasing.onSelectOrder('a');
          void mockProps.purchasing.onSelectOrder('b');
          void mockProps.purchasing.onSelectOrder('c');
        });
        await settle(() => calls[2]!.resolve(order('c')));
        await settle(() => calls[0]!.resolve(order('a')));
        expect(mockProps.purchasing.latestOrder?.id).toBe('c');
        await settle(() => calls[1]!.reject(new Error('fallo viejo')));
        expect(mockProps.purchasing.latestOrder?.id).toBe('c');
      });

      it('si la orden no carga lo informa y lo olvida al volver a pedirla', async () => {
        await start();
        await openTab('Compras');
        const calls = hold(purchasingApi.getOrder);
        await settle(() => {
          void mockProps.purchasing.onSelectOrder('a');
        });
        await settle(() => calls[0]!.reject(new ApiError(500, 'ERROR', 'Sin conexión')));
        expect(mockProps.purchasing.orderLoadError).toBe('Sin conexión');

        await settle(() => {
          void mockProps.purchasing.onSelectOrder('a');
        });
        expect(mockProps.purchasing.orderLoadError).toBeNull();
      });

      it.each(['con orden', 'sin orden', 'con fallo'])(
        'la orden de una solicitud anterior no pisa la actual (%s)',
        async (outcome) => {
          await start();
          await openTab('Compras');
          const lists = hold(purchasingApi.listOrders);
          const orders = hold(purchasingApi.getOrder);
          await settle(() => {
            void mockProps.purchasing.onPrepareOrderDrawer('solicitud-a');
            void mockProps.purchasing.onSelectOrder('b');
          });
          await settle(() => orders[0]!.resolve(order('b')));
          await settle(() => {
            const request = lists.at(-1)!;
            if (outcome === 'con fallo') request.reject(new Error('fallo viejo'));
            else request.resolve(list(outcome === 'con orden' ? [order('a')] : []) as never);
          });
          await settle(() => orders.slice(1).forEach((c) => c.resolve(order('a'))));
          expect(mockProps.purchasing.latestOrder?.id).toBe('b');
          expect(orders).toHaveLength(1);
        },
      );

      it('la recepción de una orden no pisa la que se abrió después', async () => {
        await start();
        await openTab('Compras');
        const receipts = hold(purchasingApi.receiveOrder);
        const orders = hold(purchasingApi.getOrder);
        await settle(() => {
          void mockProps.purchasing.onReceiveOrder('a', {} as never);
          void mockProps.purchasing.onSelectOrder('b');
        });
        await settle(() => receipts[0]!.resolve({ id: 'r', lines: [] } as never));
        await settle(() => orders.find((c) => c.args[0] === 'b')!.resolve(order('b')));
        await settle(() => orders.find((c) => c.args[0] === 'a')!.resolve(order('a')));
        expect(mockProps.purchasing.latestOrder?.id).toBe('b');
      });

      it('el producto abierto antes no pisa el actual, ni con su fallo', async () => {
        await start();
        openCatalogProductsTab();
        await settle();
        const calls = hold(inventoryApi.getItem);
        const [a, b, c] = items('a', 'b', 'c');
        await settle(() => [a, b, c].forEach((item) => mockProps.products.onRowClick(item!)));
        await settle(() => calls[2]!.resolve(c!));
        await settle(() => calls[0]!.resolve(a!));
        await settle(() => calls[1]!.reject(new Error('fallo viejo')));
        expect(mockProps.itemDrawer.item?.id).toBe('c');
        expect(screen.queryByText('No fue posible cargar el catálogo')).not.toBeInTheDocument();
      });

      it('la categoría abierta antes no pisa la actual ni el alta, ni con su fallo', async () => {
        await start();
        await openTab('Catálogo');
        const calls = hold(inventoryApi.getCategory);
        const [a, b] = categories('a', 'b');
        await settle(() => [a, b].forEach((row) => mockProps.categories.onRowClick(row!)));
        await settle(() => calls[1]!.resolve(b!));
        await settle(() => calls[0]!.resolve(a!));
        expect(mockProps.categoryDrawer.category?.id).toBe('b');
        await settle(() => mockProps.categoryDrawer.onClose());

        await settle(() => [a, b].forEach((row) => mockProps.categories.onRowClick(row!)));
        await settle(() => mockProps.categories.onCreateCategory!());
        await settle(() => calls[2]!.resolve(a!));
        await settle(() => calls[3]!.reject(new Error('fallo viejo')));
        expect(mockProps.categoryDrawer.open).toBe(true);
        expect(mockProps.categoryDrawer.category).toBeNull();
        expect(screen.queryByText('No fue posible cargar las categorías')).not.toBeInTheDocument();
      });

      it('el proveedor abierto antes no pisa el actual ni el alta, ni con su fallo', async () => {
        await start();
        await openTab('Proveedores');
        const calls = hold(purchasingApi.getSupplier);
        const a = { ...sampleSupplier, partyRefId: 'a' };
        const b = { ...sampleSupplier, partyRefId: 'b' };
        await settle(() => [a, b].forEach((row) => mockProps.suppliers.onRowClick(row)));
        await settle(() => calls[1]!.resolve(b));
        await settle(() => calls[0]!.resolve(a));
        expect(mockProps.supplierDrawer.supplier?.partyRefId).toBe('b');
        await settle(() => mockProps.supplierDrawer.onClose());

        await settle(() => [a, b].forEach((row) => mockProps.suppliers.onRowClick(row)));
        await settle(() => mockProps.suppliers.onCreate());
        await settle(() => calls[2]!.resolve(a));
        await settle(() => calls[3]!.reject(new Error('fallo viejo')));
        expect(mockProps.supplierDrawer.open).toBe(true);
        expect(mockProps.supplierDrawer.supplier).toBeNull();
        expect(mockProps.supplierDrawer.error).toBeNull();
      });
    });

    describe('sugerencia de la categoría inline', () => {
      async function openInline() {
        await start();
        openCatalogProductsTab();
        await settle();
        fireEvent.click(screen.getByRole('button', { name: 'Nuevo producto' }));
        await settle();
        fireEvent.click(screen.getByRole('button', { name: 'Crear categoría aquí' }));
        await settle();
        return hold(inventoryApi.suggestCategoryPrefix);
      }
      const suggestion = (codePrefix: string) => ({ code: codePrefix, codePrefix, sortOrder: 2 });
      const changeName = (value: string, ms = 300) =>
        settle(
          () =>
            fireEvent.change(screen.getByLabelText('Nombre de la categoría'), {
              target: { value },
            }),
          ms,
        );
      const prefix = () => screen.getByLabelText('Prefijo de código');

      it('una respuesta o un fallo anterior no pisa la sugerencia nueva', async () => {
        const calls = await openInline();
        await changeName('Consumibles FO');
        await changeName('Antenas RD');
        await changeName('Cables UTP');
        expect(calls).toHaveLength(3);
        await settle(() => calls[2]!.resolve(suggestion('NVO')));
        await settle(() => calls[0]!.resolve(suggestion('VJO')));
        expect(prefix()).toHaveValue('NVO');
        await settle(() => calls[1]!.reject(new Error('fallo viejo')));
        expect(prefix()).toHaveValue('NVO');
      });

      it('aplicar la sugerencia no dispara otra consulta con el mismo nombre', async () => {
        const calls = await openInline();
        await changeName('Consumibles FO');
        expect(calls).toHaveLength(1);
        await settle(() => calls[0]!.resolve(suggestion('NVO')));
        await settle(() => undefined, 1000);
        expect(prefix()).toHaveValue('NVO');
        expect(calls).toHaveLength(1);
      });

      it('una respuesta anterior no pisa el prefijo escrito a mano ni reinicia la espera', async () => {
        const calls = await openInline();
        await changeName('Consumibles FO');
        await settle(() => fireEvent.change(prefix(), { target: { value: 'XYZ' } }), 299);
        await settle(() => calls[0]!.resolve(suggestion('VJO')), 0);
        expect(prefix()).toHaveValue('XYZ');
        expect(calls).toHaveLength(1);
        await settle(() => undefined, 1);
        expect(calls).toHaveLength(2);
      });
    });
  });

  it('permite crear una categoría inline y la usa en el alta del producto', async () => {
    const baseCategory: InventoryCategoryRecord = {
      id: 'cat-cpe',
      tenantId: 'tenant-1',
      code: 'CPE',
      codePrefix: 'CPE',
      name: 'CPE',
      description: null,
      status: InventoryCategoryStatus.ACTIVE,
      sortOrder: 0,
      productCount: 1,
      createdAt: '2026-06-25T12:00:00.000Z',
      updatedAt: '2026-06-25T12:00:00.000Z',
    };
    const newCategory: InventoryCategoryRecord = {
      id: 'cat-fiber',
      tenantId: 'tenant-1',
      code: 'FIBRAFO',
      codePrefix: 'FIBFO',
      name: 'Fibra óptica',
      description: null,
      status: InventoryCategoryStatus.ACTIVE,
      sortOrder: 1,
      productCount: 0,
      createdAt: '2026-06-30T12:00:00.000Z',
      updatedAt: '2026-06-30T12:00:00.000Z',
    };
    let categoryList = [baseCategory];

    inventoryApiMock.listCategories.mockImplementation(async () => ({
      data: categoryList,
      meta: { ...EMPTY_LIST_META, nextCursor: null, total: categoryList.length },
    }));
    inventoryApiMock.createCategory.mockImplementation(async () => {
      categoryList = [baseCategory, newCategory];
      return newCategory;
    });

    render(<InventoryClient />);

    await waitFor(() => {
      expect(screen.getByText('Con existencia')).toBeInTheDocument();
    });

    openCatalogProductsTab();
    fireEvent.click(await screen.findByRole('button', { name: 'Nuevo producto' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Crear categoría aquí' }));

    fireEvent.change(screen.getByLabelText('Nombre de la categoría'), {
      target: { value: 'Fibra óptica' },
    });

    await waitFor(() => {
      expect(screen.getByLabelText('Prefijo de código')).toHaveValue('FIBFO');
    });

    fireEvent.change(screen.getByLabelText('Descripción corta'), {
      target: { value: 'Accesorios y materiales' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar categoría' }));

    await waitFor(() => {
      expect(inventoryApiMock.createCategory).toHaveBeenCalledWith(
        expect.objectContaining({
          codePrefix: 'FIB',
          name: 'Fibra óptica',
          description: 'Accesorios y materiales',
          status: InventoryCategoryStatus.ACTIVE,
          sortOrder: 1,
        }),
      );
    });

    fireEvent.change(screen.getByLabelText('Nombre'), {
      target: { value: 'Patch cord monomodo' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Crear producto' }));

    await waitFor(() => {
      expect(inventoryApiMock.createItem).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'Patch cord monomodo',
          categoryId: 'cat-fiber',
        }),
      );
    });
  });

  it('muestra el mensaje del servidor cuando no puede registrar costos', async () => {
    const message =
      'No tienes permiso para registrar costos de inventario. Guarda el producto sin los campos de costo.';
    inventoryApiMock.createItem.mockRejectedValueOnce(
      new ApiError(403, 'INVENTORY_COSTS_FORBIDDEN', message),
    );

    render(<InventoryClient />);

    await waitFor(() => {
      expect(screen.getByText('Con existencia')).toBeInTheDocument();
    });

    openCatalogProductsTab();
    fireEvent.click(await screen.findByRole('button', { name: 'Nuevo producto' }));
    fireEvent.change(screen.getByLabelText('Nombre'), {
      target: { value: 'Router WiFi 7' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Crear producto' }));

    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(
      screen.queryByText('No tienes permisos para operar Inventario.'),
    ).not.toBeInTheDocument();
  });

  it('muestra el error de creación de producto dentro del alta rápida', async () => {
    inventoryApiMock.createItem.mockRejectedValueOnce(
      new ApiError(500, 'INVENTORY_ITEM_CREATE_FAILED', 'No se pudo guardar el producto.'),
    );

    render(<InventoryClient />);

    await waitFor(() => {
      expect(screen.getByText('Con existencia')).toBeInTheDocument();
    });

    openCatalogProductsTab();
    fireEvent.click(await screen.findByRole('button', { name: 'Nuevo producto' }));
    fireEvent.change(screen.getByLabelText('Nombre'), {
      target: { value: 'Router WiFi 7' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Crear producto' }));

    await waitFor(() => {
      expect(inventoryApiMock.createItem).toHaveBeenCalled();
    });

    expect(await screen.findByText('No fue posible crear el producto')).toBeInTheDocument();
  });

  it('muestra el error de creación de categoría inline', async () => {
    inventoryApiMock.createCategory.mockRejectedValueOnce(
      new ApiError(409, 'INVENTORY_CATEGORY_DUPLICATE', 'La categoría ya existe.'),
    );

    render(<InventoryClient />);

    await waitFor(() => {
      expect(screen.getByText('Con existencia')).toBeInTheDocument();
    });

    openCatalogProductsTab();
    fireEvent.click(await screen.findByRole('button', { name: 'Nuevo producto' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Crear categoría aquí' }));
    fireEvent.change(screen.getByLabelText('Nombre de la categoría'), {
      target: { value: 'Fibra óptica' },
    });

    await waitFor(() => {
      expect(screen.getByLabelText('Prefijo de código')).toHaveValue('FIBFO');
    });

    fireEvent.click(screen.getByRole('button', { name: 'Guardar categoría' }));

    await waitFor(() => {
      expect(inventoryApiMock.createCategory).toHaveBeenCalled();
    });

    expect(await screen.findByText('No fue posible crear la categoría')).toBeInTheDocument();
  });

  it('abre la edición del producto con las cinco secciones y envía el payload completo del catálogo', async () => {
    render(<InventoryClient />);

    await waitFor(() => {
      expect(screen.getByText('Con existencia')).toBeInTheDocument();
    });

    openCatalogProductsTab();

    const skuCells = await screen.findAllByText('ONT-001');
    // El último es la celda de la tabla de catálogo (renderiza después del resumen)
    const skuCell = skuCells[skuCells.length - 1]!;
    fireEvent.click(skuCell.closest('tr') as HTMLElement);

    await waitFor(() => {
      expect(inventoryApiMock.getItem).toHaveBeenCalledWith('item-1');
    });

    const dialog = await screen.findByRole('dialog', { name: /Editar producto/i });
    expect(dialog).toBeInTheDocument();
    expect(within(dialog).getByText(/ONT WiFi 6/i)).toBeInTheDocument();
    expect(within(dialog).queryByRole('tab', { name: 'General' })).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('tab', { name: 'Compras' })).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('tab', { name: 'Inventario' })).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('tab', { name: 'Activos' })).not.toBeInTheDocument();
    expect(
      within(dialog).queryByRole('tab', { name: 'Relación comercial' }),
    ).not.toBeInTheDocument();
    expect(within(dialog).getByLabelText('Categoría')).toBeInTheDocument();
    expect(within(dialog).getByLabelText('Control de material')).toBeInTheDocument();
    expect(within(dialog).getByLabelText('Estado')).toBeInTheDocument();
    // F1 CA-F1-01/CA-F1-07: el drawer abre con las cinco secciones y sin el párrafo retirado.
    expect(within(dialog).getByText('Datos del producto')).toBeInTheDocument();
    expect(within(dialog).getByText('Compras')).toBeInTheDocument();
    expect(within(dialog).getByText('Inventario')).toBeInTheDocument();
    expect(within(dialog).getByText('Activos')).toBeInTheDocument();
    expect(within(dialog).getByText('Relación comercial')).toBeInTheDocument();
    expect(
      within(dialog).queryByText(
        'Compras, inventario y activos se administran desde sus secciones correspondientes.',
      ),
    ).not.toBeInTheDocument();

    fireEvent.change(within(dialog).getByLabelText('Nombre'), {
      target: { value: 'ONT WiFi 6 catálogo' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Guardar cambios' }));

    await waitFor(() => {
      expect(inventoryApiMock.updateItem).toHaveBeenCalledWith('item-1', {
        name: 'ONT WiFi 6 catálogo',
        description: 'Terminal óptica de campo',
        brand: 'FiberCo',
        model: 'XGS-6',
        barcode: null,
        barcodeType: null,
        itemKind: InventoryItemKind.SERIALIZED,
        categoryId: 'cat-cpe',
        trackingMode: InventoryTrackingMode.SERIALIZED,
        unitOfMeasure: 'UNIT',
        status: InventoryItemStatus.ACTIVE,
        commercialReferenceId: '11111111-1111-4111-8111-111111111111',
        purchasable: true,
        preferredSupplierRefId: 'supplier-1',
        supplierSku: 'FC-ONT-6',
        purchaseUnitOfMeasure: 'BOX',
        purchaseToBaseUomFactor: 10,
        baseCost: 120000,
        standardCost: 118000,
        minimumOrderQty: 10,
        orderMultiple: 5,
        leadTimeDays: 7,
        inventoryControlled: true,
        minimumStock: 2,
        reorderPoint: 5,
        targetStock: 20,
        assetControlled: true,
        usefulLifeMonths: 36,
      });
    });

    const updatePayload = inventoryApiMock.updateItem.mock.calls.at(-1)?.[1] as Record<
      string,
      unknown
    >;
    // F1 + UoM + F4: payload completo de 28 claves (10 base + 14 de Compras/Inventario/Activos + 2 de UoM + 2 de código de barras).
    expect(Object.keys(updatePayload)).toHaveLength(28);
    expect(updatePayload).toHaveProperty('purchasable', true);
    expect(updatePayload).toHaveProperty('preferredSupplierRefId', 'supplier-1');
    expect(updatePayload).toHaveProperty('inventoryControlled', true);
    expect(updatePayload).toHaveProperty('assetControlled', true);
    // Campos de UoM incorporados tras F5a/F5b (ADR-085): viajan hidratados del detalle.
    expect(updatePayload).toHaveProperty('purchaseUnitOfMeasure', 'BOX');
    expect(updatePayload).toHaveProperty('purchaseToBaseUomFactor', 10);
  });

  it('renderiza la pestaña Bajas con solicitud y bandeja de aprobación', async () => {
    render(<InventoryClient />);

    await waitFor(() => {
      expect(screen.getByText('Con existencia')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Bajas' }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Solicitar baja' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Solicitar baja' })).toBeInTheDocument();
      expect(screen.getByText('Pendientes de aprobación')).toBeInTheDocument();
      expect(screen.getByTestId('write-off-pending-row-wo-1')).toBeInTheDocument();
    });
  });

  // DEBT-001: SearchablePicker con minChars=0 + debounceMs=0 en React 19 + jsdom.
  // El mock searchItemsForPicker resuelve vía Promise.resolve, pero la microtask que
  // llama setItems(item) nunca se flushea dentro del timeout de findByRole (1000 ms).
  // Resultado: el listbox se queda en estado loading con skeletons y la opción no aparece.
  //
  // Lo que se intentó sin éxito:
  //   1. user.click(combobox)           → onFocus no dispara el efecto async estable.
  //   2. user.type(combobox, 'ONT')     → onChange dispara búsqueda pero la microtask
  //                                       nunca completa (react-dom advierte "not configured
  //                                       to support act").
  //   3. fireEvent.change(combobox, …)  → onChange de React no se dispara con evento sintético.
  //   4. await act(() => user.type(…))  → el act() de React 19 no flushea microtasks en jsdom.
  //
  // La funcionalidad de navegador real está verificada con E2E Playwright. Si en el futuro
  // se corrige la integración React 19 + jsdom (p. ej. migrate a vitest + happy-dom), este
  // skip se puede quitar.
  it.skip('registra una solicitud de baja sin aplicar movimiento inmediato', async () => {
    const user = userEvent.setup();
    render(<InventoryClient />);

    await waitFor(() => {
      expect(screen.getByText('Con existencia')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Bajas' }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Solicitar baja' })).toBeInTheDocument();
    });

    await user.click(screen.getByRole('combobox', { name: 'Producto' }));
    await user.click(await screen.findByRole('option', { name: /ONT-001/ }));
    await user.click(screen.getByRole('combobox', { name: 'Ubicación' }));
    await user.click(await screen.findByRole('option', { name: /BOD-01/ }));
    await user.click(screen.getByRole('button', { name: 'Solicitar baja' }));

    await waitFor(() => {
      expect(inventoryApiMock.writeOff).toHaveBeenCalledWith(
        expect.objectContaining({
          itemId: 'item-1',
          locationId: 'loc-1',
          reason: WriteOffReason.DAMAGED,
        }),
      );
      expect(
        screen.getByText('Solicitud registrada — pendiente de aprobación'),
      ).toBeInTheDocument();
    });
  });

  it('permite aprobar una baja pendiente de otro usuario', async () => {
    const user = userEvent.setup();
    mockResolvedPermissions([
      AccessPermissionKey.INVENTORY_STOCK_READ,
      AccessPermissionKey.INVENTORY_STOCK_ADJUST,
    ]);
    render(<InventoryClient />);

    await waitFor(() => {
      expect(screen.getByText('Con existencia')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Bajas' }));

    await waitFor(() => {
      expect(screen.getByTestId('write-off-pending-row-wo-1')).toBeInTheDocument();
    });

    await user.click(
      within(screen.getByTestId('write-off-pending-row-wo-1')).getByRole('button', {
        name: 'Aprobar',
      }),
    );

    await waitFor(() => {
      expect(inventoryApiMock.writeOffs.approve).toHaveBeenCalledWith('wo-1');
      expect(screen.getByText(/Baja aprobada/)).toBeInTheDocument();
    });
  });

  it('B1: al rechazar una baja envía el motivo en `notes`, el campo que lee la API', async () => {
    const user = userEvent.setup();
    mockResolvedPermissions([
      AccessPermissionKey.INVENTORY_STOCK_READ,
      AccessPermissionKey.INVENTORY_STOCK_ADJUST,
    ]);
    render(<InventoryClient />);

    await waitFor(() => {
      expect(screen.getByText('Con existencia')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Bajas' }));
    const row = await screen.findByTestId('write-off-pending-row-wo-1');

    await user.click(within(row).getByRole('button', { name: 'Rechazar' }));
    await user.type(
      within(row).getByRole('textbox', { name: 'Motivo del rechazo' }),
      'Falta el soporte del daño',
    );
    await user.click(within(row).getByRole('button', { name: 'Confirmar rechazo' }));

    await waitFor(() => {
      expect(inventoryApiMock.writeOffs.reject).toHaveBeenCalledWith('wo-1', {
        notes: 'Falta el soporte del daño',
      });
    });
  });

  it.each(['Aprobar', 'Confirmar rechazo'])(
    'al %s una baja, un 403 muestra el mensaje de la API',
    async (action) => {
      const user = userEvent.setup();
      mockResolvedPermissions([
        AccessPermissionKey.INVENTORY_STOCK_READ,
        AccessPermissionKey.INVENTORY_STOCK_ADJUST,
      ]);
      const message = 'Integras la unidad de esta baja. Debe decidirla otra persona.';
      const call =
        action === 'Aprobar'
          ? inventoryApiMock.writeOffs.approve
          : inventoryApiMock.writeOffs.reject;
      (call as jest.Mock).mockRejectedValue(new ApiError(403, 'FORBIDDEN', message));
      render(<InventoryClient />);
      await waitFor(() => expect(screen.getByText('Con existencia')).toBeInTheDocument());
      fireEvent.click(screen.getByRole('button', { name: 'Bajas' }));
      const row = await screen.findByTestId('write-off-pending-row-wo-1');

      if (action !== 'Aprobar') {
        await user.click(within(row).getByRole('button', { name: 'Rechazar' }));
      }
      await user.click(within(row).getByRole('button', { name: action }));

      expect(await screen.findByText(message)).toBeInTheDocument();
    },
  );

  it.each([
    ['se guarda pero la recarga falla', false, true, /La vista no se pudo actualizar/],
    ['no se guarda', true, false, /Sin conexión/],
  ])(
    'D10: la recepción que %s se informa como lo que pasó',
    async (_case, receiveFails, saved, message) => {
      const user = userEvent.setup();
      const receipt = { receipt: { purchaseOrderId: 'po-1' }, movement: null, lines: [] };
      const original = purchasingApiMock.getOrder.getMockImplementation();
      if (receiveFails) {
        purchasingApiMock.receiveOrder.mockRejectedValueOnce(
          new ApiError(500, 'ERROR', 'Sin conexión'),
        );
      } else {
        purchasingApiMock.receiveOrder.mockResolvedValueOnce(receipt as never);
        purchasingApiMock.getOrder.mockRejectedValue(new ApiError(500, 'ERROR', 'Caída'));
      }
      render(<InventoryClient />);
      await user.click(screen.getByRole('button', { name: 'Compras' }));
      await screen.findByText('Listado de solicitudes');

      let result: boolean | undefined;
      await act(async () => {
        result = await mockProps.purchasing.onReceiveOrder('po-1', {
          destinationLocationId: 'loc-1',
          lines: [],
        });
      });

      expect(result).toBe(saved);
      expect(mockProps.purchasing.receiptError).toMatch(message);
      expect(mockProps.purchasing.latestReceipt).toEqual(saved ? receipt : null);
      purchasingApiMock.getOrder.mockImplementation(original!);
    },
  );

  it('D3: una adjudicación que falla se informa como no guardada', async () => {
    const user = userEvent.setup();
    purchasingApiMock.createAwards.mockRejectedValueOnce(
      new ApiError(400, 'ERROR', 'La cantidad supera lo solicitado.'),
    );
    render(<InventoryClient />);
    await user.click(screen.getByRole('button', { name: 'Compras' }));
    await screen.findByText('Listado de solicitudes');

    let result: boolean | undefined;
    await act(async () => {
      result = await mockProps.purchasing.onCreateAwards('pr-1', []);
    });

    expect(result).toBe(false);
    expect(mockProps.purchasing.awardsError).toBe('La cantidad supera lo solicitado.');
    // Sin la persona conectada, la pantalla ofrecería aprobar la compra propia.
    expect(mockProps.purchasing.currentUserId).toBe('user-admin');
  });

  it('B7: sin inventory.purchasing.manage no ofrece crear solicitudes ni proveedores', async () => {
    const user = userEvent.setup();
    mockResolvedPermissions([
      AccessPermissionKey.INVENTORY_STOCK_READ,
      AccessPermissionKey.INVENTORY_PURCHASING_READ,
    ]);
    render(<InventoryClient />);

    await user.click(screen.getByRole('button', { name: 'Compras' }));
    expect(await screen.findByText('Listado de solicitudes')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Nueva solicitud' })).not.toBeInTheDocument();
    // La compra de mostrador exige `inventory.stock.manage`.
    expect(screen.queryByRole('button', { name: /mostrador/i })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Proveedores' }));
    expect(await screen.findByRole('button', { name: 'Actualizar' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Nuevo proveedor' })).not.toBeInTheDocument();
  });

  // CA-H6-03 / ADR-120 D-1: aprobar bajas depende de `inventory.stock.adjust`, no de la categoría.
  it.each([UserRole.ADMIN, UserRole.NOC] as const)(
    'muestra Aprobar y Rechazar con inventory.stock.adjust (%s) (CA-H6-03)',
    async (role) => {
      useAuthMock.mockReturnValue({
        user: buildAuthUser({ role }),
        isAuthenticated: true,
        isLoading: false,
        login: jest.fn(),
        completeMfaLogin: jest.fn(),
        logout: jest.fn(),
        refreshProfile: jest.fn(),
      });
      mockResolvedPermissions([
        AccessPermissionKey.INVENTORY_STOCK_READ,
        AccessPermissionKey.INVENTORY_STOCK_ADJUST,
      ]);

      render(<InventoryClient />);

      await waitFor(() => {
        expect(screen.getByText('Con existencia')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByRole('button', { name: 'Bajas' }));

      const pendingRow = await screen.findByTestId('write-off-pending-row-wo-1');
      expect(within(pendingRow).getByRole('button', { name: 'Aprobar' })).toBeInTheDocument();
      expect(within(pendingRow).getByRole('button', { name: 'Rechazar' })).toBeInTheDocument();
    },
  );

  // ADR-120 D-1 / D-8: el técnico entra a Inventario por `stock.read` y no ajusta ni aprueba bajas;
  // un administrador sin la clave tampoco, y la ausencia de permisos confirmados cierra la acción.
  it.each([
    ['TECHNICIAN con lectura', UserRole.TECHNICIAN, [AccessPermissionKey.INVENTORY_STOCK_READ]],
    ['NOC con lectura', UserRole.NOC, [AccessPermissionKey.INVENTORY_STOCK_READ]],
    ['ADMIN sin la clave', UserRole.ADMIN, [AccessPermissionKey.INVENTORY_STOCK_READ]],
  ] as const)(
    'no ofrece ajustar, cerrar conteos ni aprobar bajas: %s',
    async (_label, role, permissions) => {
      useAuthMock.mockReturnValue({
        user: buildAuthUser({ id: 'user-operator', role }),
        isAuthenticated: true,
        isLoading: false,
        login: jest.fn(),
        completeMfaLogin: jest.fn(),
        logout: jest.fn(),
        refreshProfile: jest.fn(),
      });
      mockResolvedPermissions([...permissions]);

      render(<InventoryClient initialTab="stock" />);

      await waitFor(() => expect(mockProps.stock?.canAdjust).toBe(false));
      fireEvent.click(screen.getByRole('button', { name: 'Bajas' }));
      const pendingRow = await screen.findByTestId('write-off-pending-row-wo-1');
      expect(within(pendingRow).queryByRole('button', { name: 'Aprobar' })).not.toBeInTheDocument();
    },
  );

  it('NOC ajusta existencias solo cuando tiene inventory.stock.adjust', async () => {
    useAuthMock.mockReturnValue({
      user: buildAuthUser({ id: 'user-noc', role: UserRole.NOC }),
      isAuthenticated: true,
      isLoading: false,
      login: jest.fn(),
      completeMfaLogin: jest.fn(),
      logout: jest.fn(),
      refreshProfile: jest.fn(),
    });
    mockResolvedPermissions([AccessPermissionKey.INVENTORY_STOCK_READ]);
    const { unmount } = render(<InventoryClient initialTab="stock" />);
    await waitFor(() => expect(mockProps.stock?.canAdjust).toBe(false));
    unmount();

    mockResolvedPermissions([
      AccessPermissionKey.INVENTORY_STOCK_READ,
      AccessPermissionKey.INVENTORY_STOCK_ADJUST,
    ]);
    render(<InventoryClient initialTab="stock" />);
    await waitFor(() => expect(mockProps.stock?.canAdjust).toBe(true));
  });

  it.each([UserRole.NOC, UserRole.SUPPORT] as const)(
    'oculta Aprobar y Rechazar cuando canApproveWriteOff no aplica (%s) (CA-H6-03)',
    async (role) => {
      useAuthMock.mockReturnValue({
        user: buildAuthUser({ id: 'user-operator', role }),
        isAuthenticated: true,
        isLoading: false,
        login: jest.fn(),
        completeMfaLogin: jest.fn(),
        logout: jest.fn(),
        refreshProfile: jest.fn(),
      });
      // Solicitar exige `inventory.stock.manage`; aprobar, `inventory.stock.adjust`.
      mockResolvedPermissions([
        AccessPermissionKey.INVENTORY_STOCK_READ,
        AccessPermissionKey.INVENTORY_STOCK_MANAGE,
      ]);

      render(<InventoryClient />);

      await waitFor(() => {
        expect(screen.getByText('Con existencia')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByRole('button', { name: 'Bajas' }));

      const pendingRow = await screen.findByTestId('write-off-pending-row-wo-1');
      expect(within(pendingRow).queryByRole('button', { name: 'Aprobar' })).not.toBeInTheDocument();
      expect(
        within(pendingRow).queryByRole('button', { name: 'Rechazar' }),
      ).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Solicitar baja' })).toBeInTheDocument();
    },
  );

  // Regla nueva (ADR-120 D-1): sin permisos confirmados no hay atajo por rol; ajustar y aprobar se ocultan.
  it.each(['loading', 'degraded'] as const)(
    'con permisos en %s ajustar y aprobar bajas quedan ocultos, también para ADMIN',
    async (status) => {
      useAuthMock.mockReturnValue({
        user: buildAuthUser({ role: UserRole.ADMIN }),
        isAuthenticated: true,
        isLoading: false,
        login: jest.fn(),
        completeMfaLogin: jest.fn(),
        logout: jest.fn(),
        refreshProfile: jest.fn(),
      });
      usePermissionsMock.mockReturnValue({
        status,
        effectivePermissions: new Set<AccessPermissionKey>(),
        hasPermission: () => false,
        hasAnyPermission: () => false,
        retry: permissionsRetryMock,
      });

      render(<InventoryClient initialTab="stock" />);

      await waitFor(() => expect(mockProps.stock?.canAdjust).toBe(false));
      fireEvent.click(screen.getByRole('button', { name: 'Bajas' }));
      const pendingRow = await screen.findByTestId('write-off-pending-row-wo-1');
      expect(within(pendingRow).queryByRole('button', { name: 'Aprobar' })).not.toBeInTheDocument();
    },
  );

  it('muestra historial con enlace al movimiento cuando la baja está completada', async () => {
    render(<InventoryClient />);

    await waitFor(() => {
      expect(screen.getByText('Con existencia')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Bajas' }));

    await waitFor(() => {
      expect(screen.getByTestId('write-off-history-row-wo-2')).toBeInTheDocument();
      expect(
        within(screen.getByRole('table', { name: 'Historial de solicitudes de baja' })).getByRole(
          'button',
          { name: 'Ver MOV-000005' },
        ),
      ).toBeInTheDocument();
    });
  });

  it('abre subvista Vida útil bajo Activos y enlaza a reposición F2', async () => {
    inventoryApiMock.listUsefulLifeAlerts.mockResolvedValue({
      data: [
        {
          id: 'asset-ul-1',
          serialNumber: 'SN-UL-001',
          assetTag: null,
          sku: 'ONT-01',
          itemName: 'ONT WiFi 6',
          status: 'por-vencer',
          monthsRemaining: 2,
          monthsTotal: 36,
          purchaseDate: '2023-07-01',
          warrantyUntil: null,
        },
      ],
      total: 1,
      page: 1,
      pageSize: 20,
      limit: 20,
    });

    const user = userEvent.setup();
    render(<InventoryClient />);

    await waitFor(() => {
      expect(screen.getByText('Con existencia')).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: 'Activos' }));
    await user.click(screen.getByRole('tab', { name: 'Vida útil' }));

    await waitFor(() => {
      expect(screen.getByTestId('useful-life-alerts-panel')).toBeInTheDocument();
      expect(
        within(screen.getByRole('table', { name: 'Alertas de vida útil' })).getByText(
          'ONT-01 · SN-UL-001',
        ),
      ).toBeInTheDocument();
      expect(
        within(screen.getByTestId('useful-life-alert-row-asset-ul-1')).getByText('Por vencer'),
      ).toBeInTheDocument();
    });

    expect(inventoryApiMock.listUsefulLifeAlerts).toHaveBeenCalled();

    await user.click(screen.getByTestId('useful-life-alerts-replenishment-cta'));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Existencias' })).toHaveAttribute(
        'aria-current',
        'page',
      );
      expect(screen.getByRole('tab', { name: 'Reposición', selected: true })).toBeInTheDocument();
    });
  });

  it('enlaza stock bajo del resumen a la subvista de reposición', async () => {
    const user = userEvent.setup();
    render(<InventoryClient />);

    await waitFor(() => {
      expect(screen.getByTestId('summary-replenishment-cta')).toBeInTheDocument();
    });

    await user.click(screen.getByTestId('summary-replenishment-cta'));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Existencias' })).toHaveAttribute(
        'aria-current',
        'page',
      );
      expect(screen.getByRole('tab', { name: 'Reposición', selected: true })).toBeInTheDocument();
    });
  });
});

describe('InventoryClient CA-2Ab — estado restringido inline (grupo Abastecimiento)', () => {
  const EMPTY_PAGE = { data: [], meta: { ...EMPTY_LIST_META, nextCursor: null, total: 0 } };

  function mockUserWithRole(role: UserRole = UserRole.TECHNICIAN) {
    useAuthMock.mockReturnValue({
      user: buildAuthUser({ id: 'user-solo-stock', role }),
      isAuthenticated: true,
      isLoading: false,
      login: jest.fn(),
      completeMfaLogin: jest.fn(),
      logout: jest.fn(),
      refreshProfile: jest.fn(),
    });
  }

  beforeEach(() => {
    mockMatchMedia(true);
    replaceMock.mockReset();
    pushMock.mockReset();
    replaceMock.mockImplementation((href: string) => navigateMock(String(href)));
    pushMock.mockImplementation((href: string) => navigateMock(String(href)));
    pathnameMock = '/dashboard/inventory';
    searchParamsMock = new URLSearchParams();
    mockUserWithRole();
    mockDegradedPermissions();
    permissionsRetryMock.mockReset();
    inventoryApiMock.dashboard.mockResolvedValue({
      itemsCount: 0,
      locationsCount: 0,
      serializedAssetsCount: 0,
      balancesCount: 0,
      totalOnHand: 0,
      estimatedTotalValue: 0,
      stockIndicators: {
        products: 0,
        productsWithStock: 0,
        belowMinimum: 0,
        outOfStock: 0,
        serializedInWarehouses: 0,
        serializedWithTechnicians: 0,
      },
      balancesByLocation: [],
      balancesByCategory: [],
      serializedAssetsByStatus: [],
      serializedAssetsByResponsibleType: [],
    });
    inventoryApiMock.listItems.mockResolvedValue(EMPTY_PAGE);
    inventoryApiMock.listAssets.mockResolvedValue(EMPTY_PAGE);
    inventoryApiMock.listReplenishmentSuggestions.mockResolvedValue([]);
    inventoryApiMock.stockOverview.mockResolvedValue({
      data: [],
      meta: { ...EMPTY_LIST_META, nextCursor: null, total: 0 },
      levelCounts: { all: 0, belowMinimum: 0, belowReorder: 0, ok: 0 },
    });
    inventoryApiMock.custodySummary.mockResolvedValue({
      data: [],
      meta: { ...EMPTY_LIST_META, nextCursor: null, total: 0 },
    });
    purchasingApiMock.listSuppliers.mockResolvedValue({
      data: [],
      total: 0,
      page: 1,
      limit: 20,
    });
    usersApiMock.list.mockResolvedValue(EMPTY_PAGE);
  });

  it('CA-2A-03: rol solo-stock con contexto resuelto no ve Compras ni Proveedores en el subnav', () => {
    mockResolvedPermissions([AccessPermissionKey.INVENTORY_STOCK_READ]);

    render(<InventoryClient />);

    expect(screen.queryByRole('button', { name: 'Compras' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Proveedores' })).not.toBeInTheDocument();
    for (const name of [
      'Vista general',
      'Catálogo',
      'Bodegas',
      'Existencias',
      'Salidas',
      'Conteos',
      'Activos',
      'Movimientos',
      'Bajas',
    ]) {
      expect(screen.getByRole('button', { name })).toBeInTheDocument();
    }
    // Los eyebrows de los grupos restantes están presentes.
    expect(screen.getByText('Maestros')).toBeInTheDocument();
    expect(screen.getByText('Operación')).toBeInTheDocument();
    expect(screen.getByText('Seguimiento')).toBeInTheDocument();
  });

  it('CA-2Ab-05: deep-link ?tab=suppliers muestra el estado restringido inline y conserva la URL', () => {
    mockResolvedPermissions([AccessPermissionKey.INVENTORY_STOCK_READ]);
    searchParamsMock = new URLSearchParams('tab=suppliers');

    render(<InventoryClient />);

    expect(screen.getByText('Acceso restringido')).toBeInTheDocument();
    // v2.41 §3.41.15: la superficie es la de `Card` (región con nombre), no un shell con clases propias.
    expect(screen.getByRole('region', { name: 'No tienes acceso a esta sección' })).toHaveAttribute(
      'data-variant',
      'default',
    );
    expect(
      screen.getByRole('heading', { level: 2, name: 'No tienes acceso a esta sección' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'Tu tipo de usuario y sus perfiles asignados no incluyen el acceso necesario para usar esta sección.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Volver a Vista general' })).toBeInTheDocument();

    // El workspace de la pestaña no se monta (ni siquiera en el DOM).
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();

    // El subnav no marca ningún aria-current: el destino no existe para este usuario.
    const nav = screen.getByRole('navigation', { name: 'Secciones de inventario' });
    const navButtons = within(nav).getAllByRole('button');
    expect(navButtons.some((button) => button.getAttribute('aria-current') === 'page')).toBe(false);

    // No redirige: la URL se conserva para que el usuario comparta el enlace exacto.
    expect(replaceMock).not.toHaveBeenCalled();
    expect(searchParamsMock.get('tab')).toBe('suppliers');
  });

  it('CA-2Ab-05: Volver a Vista general retira solo tab del query y conserva el resto', async () => {
    const user = userEvent.setup();
    mockResolvedPermissions([AccessPermissionKey.INVENTORY_STOCK_READ]);
    searchParamsMock = new URLSearchParams('tab=suppliers&commercialRefId=ref-123');

    render(<InventoryClient />);

    await user.click(screen.getByRole('button', { name: 'Volver a Vista general' }));

    const lastCall = pushMock.mock.calls.at(-1)?.[0] as string;
    expect(lastCall).not.toContain('tab=');
    expect(lastCall).toContain('commercialRefId=ref-123');
    expect(await screen.findByRole('heading', { name: 'Inventario' })).toBeInTheDocument();
    expect(screen.queryByText('Acceso restringido')).not.toBeInTheDocument();
  });

  it.each(['purchasing/nueva-ot', 'suppliers/x'])(
    'CA-2Ab-05: deep-link con sufijo ?tab=%s muestra el estado restringido inline',
    (tabParam) => {
      mockResolvedPermissions([AccessPermissionKey.INVENTORY_STOCK_READ]);
      searchParamsMock = new URLSearchParams(`tab=${tabParam}`);

      render(<InventoryClient />);

      // La resolución se hace sobre la base del tab: el estado inline aparece.
      expect(
        screen.getByRole('heading', { level: 2, name: 'No tienes acceso a esta sección' }),
      ).toBeInTheDocument();
      expect(screen.queryByRole('tablist')).not.toBeInTheDocument();

      // No redirige: el deep-link con sufijo se conserva íntegro en la URL.
      expect(replaceMock).not.toHaveBeenCalled();
      expect(searchParamsMock.get('tab')).toBe(tabParam);
    },
  );

  it('CA-2A-03: deep-link ?tab=suppliers con permisos en loading mantiene el workspace visible (fail-open)', async () => {
    usePermissionsMock.mockReturnValue({
      status: 'loading' as const,
      effectivePermissions: new Set<AccessPermissionKey>(),
      hasPermission: () => false,
      hasAnyPermission: () => false,
      retry: permissionsRetryMock,
    });
    searchParamsMock = new URLSearchParams('tab=suppliers');

    render(<InventoryClient />);

    // El estado restringido NO aparece mientras el contexto no está resuelto.
    expect(screen.queryByText('Acceso restringido')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: 'No tienes acceso a esta sección' }),
    ).not.toBeInTheDocument();

    // El grupo Abastecimiento sigue expuesto en el nav (fail-open).
    expect(screen.getByRole('button', { name: 'Proveedores' })).toBeInTheDocument();

    // El workspace de la pestaña se monta (el panel carga su listado).
    expect(
      await screen.findByText(
        'Administra la ficha comercial de los proveedores vinculados a compras.',
      ),
    ).toBeInTheDocument();
  });

  it('rol con inventory.purchasing.read ve Compras y Proveedores', () => {
    mockResolvedPermissions([
      AccessPermissionKey.INVENTORY_STOCK_READ,
      AccessPermissionKey.INVENTORY_PURCHASING_READ,
    ]);

    render(<InventoryClient />);

    expect(screen.getByRole('button', { name: 'Compras' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Proveedores' })).toBeInTheDocument();
    expect(screen.queryByText('Acceso restringido')).not.toBeInTheDocument();
  });

  it('ADMIN con set resuelto vacío (tripwire) conserva el grupo Abastecimiento visible', () => {
    mockUserWithRole(UserRole.ADMIN);
    mockResolvedPermissions([]);

    render(<InventoryClient />);

    expect(screen.getByRole('button', { name: 'Compras' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Proveedores' })).toBeInTheDocument();
  });

  // ADR-120 D-8: ya no hay atajo por rol; un conjunto no vacío sin la clave oculta Abastecimiento.
  it('ADMIN con un conjunto no vacío sin purchasing.read no ve Abastecimiento', () => {
    mockUserWithRole(UserRole.ADMIN);
    mockResolvedPermissions([AccessPermissionKey.INVENTORY_STOCK_READ]);

    render(<InventoryClient />);

    expect(screen.queryByRole('button', { name: 'Compras' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Proveedores' })).not.toBeInTheDocument();
  });

  it.each(['loading', 'degraded'] as const)(
    'en %s el grupo Abastecimiento permanece visible (fail-open)',
    (status) => {
      usePermissionsMock.mockReturnValue({
        status,
        effectivePermissions: new Set<AccessPermissionKey>(),
        hasPermission: () => false,
        hasAnyPermission: () => false,
        retry: permissionsRetryMock,
      });

      render(<InventoryClient />);

      expect(screen.getByRole('button', { name: 'Compras' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Proveedores' })).toBeInTheDocument();
      expect(screen.queryByText('Acceso restringido')).not.toBeInTheDocument();
    },
  );

  it('en tripwire (ready + set vacío, no-ADMIN) el grupo permanece visible (fail-open)', () => {
    mockResolvedPermissions([]);

    render(<InventoryClient />);

    expect(screen.getByRole('button', { name: 'Compras' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Proveedores' })).toBeInTheDocument();
    expect(screen.queryByText('Acceso restringido')).not.toBeInTheDocument();
  });
});

describe('InventoryClient — nombres accesibles de tabpanels exteriores (a11y)', () => {
  const EXPECTED_LABELS: Record<string, string> = Object.fromEntries(
    INVENTORY_NAV_GROUPS.flatMap((group) => group.items.map((item) => [item.id, item.label])),
  );

  beforeEach(() => {
    mockMatchMedia(true);
    replaceMock.mockReset();
    pushMock.mockReset();
    replaceMock.mockImplementation((href: string) => navigateMock(String(href)));
    pushMock.mockImplementation((href: string) => navigateMock(String(href)));
    pathnameMock = '/dashboard/inventory';
    searchParamsMock = new URLSearchParams();
    useAuthMock.mockReturnValue({
      user: buildAuthUser(),
      isAuthenticated: true,
      isLoading: false,
      login: jest.fn(),
      completeMfaLogin: jest.fn(),
      logout: jest.fn(),
      refreshProfile: jest.fn(),
    });
    mockDegradedPermissions();
  });

  it('el panel activo de Salidas expone su nombre accesible', async () => {
    expect(EXPECTED_LABELS.issues).toBe('Salidas');

    render(<InventoryClient initialTab="issues" />);

    expect(await screen.findByRole('tabpanel', { name: 'Salidas' })).toBeInTheDocument();
  });

  it.each([
    ['catalog', 'Catálogo'],
    ['purchasing', 'Compras'],
    ['suppliers', 'Proveedores'],
    ['stock', 'Existencias'],
    ['locations', 'Bodegas'],
    ['issues', 'Salidas'],
    ['counts', 'Conteos'],
    ['assets', 'Activos'],
    ['movements', 'Movimientos'],
    ['writeoffs', 'Bajas'],
  ] as const)('el panel %s expone el nombre accesible %s', async (tabId, label) => {
    expect(EXPECTED_LABELS[tabId]).toBe(label);

    render(<InventoryClient initialTab={tabId} />);

    // Existencias repite el nombre en su vista interior: el exterior es el primero del documento.
    expect((await screen.findAllByRole('tabpanel', { name: label }))[0]).toBeInTheDocument();
  });
});

describe('sin permiso para gestionar existencias', () => {
  const views: Array<[string, string]> = [
    ['catalog', 'Nueva categoría'],
    ['locations', 'Crear bodega'],
    ['issues', 'Crear salida'],
    ['counts', 'Nuevo conteo'],
    ['movements', 'Registrar venta'],
    ['writeoffs', 'Solicitar baja'],
  ];

  function renderTab(tab: string, permissions: AccessPermissionKey[]) {
    searchParamsMock = new URLSearchParams(`tab=${tab}`);
    mockResolvedPermissions(permissions);
    render(<InventoryClient initialTab={tab} />);
  }

  beforeEach(() => {
    mockMatchMedia(true);
    pathnameMock = '/dashboard/inventory';
    useAuthMock.mockReturnValue({
      user: buildAuthUser(),
      isAuthenticated: true,
      isLoading: false,
    });
    inventoryApiMock.listItems.mockResolvedValue({
      data: [buildCatalogItem()],
      meta: { ...EMPTY_LIST_META, nextCursor: null, total: 1 },
    });
  });

  it.each(views)('con permiso, la vista %s ofrece «%s»', async (tab, action) => {
    renderTab(tab, [
      AccessPermissionKey.INVENTORY_STOCK_READ,
      AccessPermissionKey.INVENTORY_STOCK_MANAGE,
    ]);

    expect((await screen.findAllByRole('button', { name: action })).length).toBeGreaterThan(0);
  });

  it.each(views)('solo con lectura, la vista %s no ofrece «%s»', async (tab, action) => {
    renderTab(tab, [AccessPermissionKey.INVENTORY_STOCK_READ]);

    await screen.findAllByRole('tabpanel');
    await act(async () => undefined);
    expect(screen.queryByRole('button', { name: action })).not.toBeInTheDocument();
  });

  it.each([true, false])(
    'en Productos, el alta y la baja siguen el permiso (%s)',
    async (manage) => {
      renderTab('catalog', [
        AccessPermissionKey.INVENTORY_STOCK_READ,
        ...(manage ? [AccessPermissionKey.INVENTORY_STOCK_MANAGE] : []),
      ]);
      fireEvent.click(await screen.findByRole('tab', { name: 'Productos' }));
      await screen.findAllByText('ONT WiFi 6');

      expect(screen.queryAllByRole('button', { name: 'Nuevo producto' }).length > 0).toBe(manage);
      expect(screen.queryAllByRole('button', { name: /Eliminar/ }).length > 0).toBe(manage);
    },
  );
});
