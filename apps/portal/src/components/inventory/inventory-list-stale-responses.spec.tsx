import type { ReactElement } from 'react';
import { act, render, screen } from '@testing-library/react';
import {
  StockCountStatus,
  StockIssueStatus,
  StockIssueType,
  StockMovementOrigin,
  WriteOffReason,
  WriteOffStatus,
} from '@iwana/shared';
import { inventoryApi, purchasingApi } from '@/lib/api-client';
import { AssetLoansPanel } from './AssetLoansPanel';
import { AssetsWorkspace } from './AssetsWorkspace';
import { StockCountsWorkspace } from './StockCountsWorkspace';
import { StockIssuesWorkspace } from './StockIssuesWorkspace';
import { StockKardexPanel } from './StockKardexPanel';
import { SuppliersPanel } from './SuppliersPanel';
import { UsefulLifeAlertsPanel } from './UsefulLifeAlertsPanel';
import { WriteOffsPanel } from './WriteOffsPanel';

let searchParams = new URLSearchParams();

jest.mock('next/navigation', () => {
  const router = { push: jest.fn(), replace: jest.fn() };
  return {
    useRouter: () => router,
    usePathname: () => '/dashboard/inventory',
    useSearchParams: () => searchParams,
  };
});

jest.mock('@/lib/api-client', () => {
  const actual = jest.requireActual('@/lib/api-client');
  const never = () => new Promise(() => undefined);
  return {
    ...actual,
    purchasingApi: { ...actual.purchasingApi, listSuppliers: jest.fn() },
    inventoryApi: {
      ...actual.inventoryApi,
      listCounts: jest.fn(),
      listIssues: jest.fn(),
      listMovements: jest.fn(),
      listAssets: jest.fn(),
      listLoans: jest.fn(),
      listUsefulLifeAlerts: jest.fn(),
      writeOffs: { ...actual.inventoryApi.writeOffs, list: jest.fn() },
      getIssueSummary: jest.fn(never),
      listLocations: jest.fn(never),
      getItem: jest.fn(never),
      getAsset: jest.fn(never),
    },
  };
});

const pageOf = (row: unknown) => ({
  data: [row],
  total: 1,
  page: 1,
  limit: 20,
  meta: {
    total: 1,
    page: 1,
    limit: 20,
    totalPages: 1,
    hasMore: false,
    mode: 'page',
    nextCursor: null,
    capabilities: { randomAccess: true, sortableFields: [] },
  },
});

const date = '2026-07-18T12:00:00.000Z';
const noop = jest.fn();

interface Case {
  name: string;
  list: jest.Mock;
  view: () => ReactElement;
  /** URL de la primera lectura y de la que la reemplaza. */
  urls: [string, string];
  row: (label: string) => Record<string, unknown>;
  find: (label: string) => HTMLElement | null;
}

const byTestId = (prefix: string) => (label: string) => screen.queryByTestId(`${prefix}-${label}`);
const byText = (label: string) => screen.queryAllByText(label, { exact: false })[0] ?? null;

const cases: Case[] = [
  {
    name: 'Proveedores',
    list: purchasingApi.listSuppliers as jest.Mock,
    view: () => <SuppliersPanel onCreate={noop} onRowClick={noop} />,
    urls: ['suppliers.search=a', 'suppliers.search=b'],
    row: (label) => ({ partyRefId: label, supplierCode: label, status: 'ACTIVE', party: null }),
    find: byText,
  },
  {
    name: 'Conteos',
    list: inventoryApi.listCounts as jest.Mock,
    view: () => (
      <StockCountsWorkspace
        locations={[]}
        categories={[]}
        canClose
        onCreate={noop}
        onUpdate={noop}
        onClose={noop}
        onCancel={noop}
        onOpenDetail={noop}
        onRefresh={noop}
      />
    ),
    urls: ['counts.status=COUNTING', 'counts.status=CLOSED'],
    row: (id) => ({
      id,
      countNumber: id,
      status: StockCountStatus.COUNTING,
      locationId: 'loc-1',
      createdAt: date,
    }),
    find: byTestId('count-row'),
  },
  {
    name: 'Salidas',
    list: inventoryApi.listIssues as jest.Mock,
    view: () => (
      <StockIssuesWorkspace
        onCreate={noop}
        onUpdate={noop}
        onCancel={noop}
        onDispatch={noop}
        onOpenDetail={noop}
        onRefresh={noop}
      />
    ),
    urls: ['stockIssues.status=REQUESTED', 'stockIssues.status=DISPATCHED'],
    row: (label) => ({
      id: label,
      type: StockIssueType.TECHNICIAN_CUSTODY,
      status: StockIssueStatus.REQUESTED,
      sourceLocationId: 'loc-1',
      sourceLocationName: label,
      destinationLocationId: null,
      createdAt: date,
      updatedAt: date,
      lines: [],
    }),
    find: byText,
  },
  {
    name: 'Kardex',
    list: inventoryApi.listMovements as jest.Mock,
    view: () => <StockKardexPanel />,
    urls: ['kardex.search=a', 'kardex.search=b'],
    row: (label) => ({
      id: label,
      movementNumber: label,
      origin: StockMovementOrigin.ADJUSTMENT,
      createdAt: date,
      lines: [],
    }),
    find: byText,
  },
  {
    name: 'Historial de bajas',
    list: inventoryApi.writeOffs.list as jest.Mock,
    view: () => (
      <WriteOffsPanel
        pending={[]}
        requestForm={{
          itemId: '',
          serializedAssetId: '',
          locationId: '',
          quantity: '1',
          reason: WriteOffReason.DAMAGED,
          notes: '',
        }}
        serialControl="unknown"
        onRequestFormChange={noop}
        isSubmittingRequest={false}
        requestError={null}
        requestSuccess={null}
        onSubmitRequest={noop}
        userLabelById={new Map()}
        isLoadingPending={false}
        pendingError={null}
        actionError={null}
        processingWriteOffId={null}
        onRefreshPending={noop}
        onApprove={noop}
        onReject={noop}
        onOpenMovement={noop}
      />
    ),
    urls: ['writeOffHistory.status=COMPLETED', 'writeOffHistory.status=REJECTED'],
    row: (id) => ({
      id,
      reason: WriteOffReason.DAMAGED,
      status: WriteOffStatus.COMPLETED,
      requestedByUserId: 'user-1',
      createdAt: date,
    }),
    find: byTestId('write-off-history-row'),
  },
  {
    name: 'Activos',
    list: inventoryApi.listAssets as jest.Mock,
    view: () => <AssetsWorkspace items={[]} locations={[]} onOpenAssetDetail={noop} />,
    urls: ['assets.status=IN_STOCK', 'assets.status=IN_REPAIR'],
    row: (id) => ({
      id,
      inventoryItemId: 'item-1',
      currentLocationId: null,
      currentStatus: 'IN_STOCK',
      serialNumber: id,
    }),
    find: byTestId('asset-row'),
  },
  {
    name: 'Comodatos',
    list: inventoryApi.listLoans as jest.Mock,
    view: () => <AssetLoansPanel onOpenAssetDetail={noop} assets={[]} items={[]} />,
    urls: ['assetLoans.status=abierto', 'assetLoans.status=cerrado'],
    row: (id) => ({
      id,
      serializedAssetId: 'asset-1',
      subscriberRefId: null,
      contractRefId: null,
      installedAt: date,
      status: 'abierto',
    }),
    find: byTestId('asset-loan-row'),
  },
  {
    name: 'Vida útil',
    list: inventoryApi.listUsefulLifeAlerts as jest.Mock,
    view: () => <UsefulLifeAlertsPanel onOpenAssetDetail={noop} onNavigateToReplenishment={noop} />,
    urls: ['usefulLife.status=vencida', 'usefulLife.status=por-vencer'],
    row: (id) => ({
      id,
      serialNumber: id,
      sku: 'ONT-01',
      itemName: 'ONT',
      status: 'vencida',
      monthsRemaining: 0,
      monthsTotal: 36,
      purchaseDate: '2023-07-01',
    }),
    find: byTestId('useful-life-alert-row'),
  },
];

describe('Listas de Inventario · solo escribe la última respuesta (B5)', () => {
  it.each(cases)('$name', async ({ list, view, urls, row, find }) => {
    jest.clearAllMocks();
    Element.prototype.scrollIntoView = jest.fn();
    // La respuesta de la primera URL se retiene hasta que la segunda ya llegó.
    let resolveStale: (value: unknown) => void = () => undefined;
    const stale = new Promise((resolve) => {
      resolveStale = resolve;
    });
    let superseded = false;
    list.mockImplementation((params?: { limit?: number }) => {
      // Las tarjetas de conteos piden una fila aparte.
      if (params?.limit === 1) return Promise.resolve(pageOf(row('total')));
      return superseded ? Promise.resolve(pageOf(row('vigente'))) : stale;
    });

    searchParams = new URLSearchParams(urls[0]);
    const { rerender } = render(view());
    superseded = true;
    searchParams = new URLSearchParams(urls[1]);
    await act(async () => rerender(view()));
    expect(find('vigente')).toBeInTheDocument();

    await act(async () => resolveStale(pageOf(row('obsoleta'))));

    expect(find('obsoleta')).not.toBeInTheDocument();
    expect(find('vigente')).toBeInTheDocument();
  });
});
