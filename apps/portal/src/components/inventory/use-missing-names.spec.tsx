import { render, screen, within } from '@testing-library/react';
import { inventoryApi } from '@/lib/api-client';
import { AssetLoansPanel } from './AssetLoansPanel';
import { AssetsWorkspace } from './AssetsWorkspace';
import { StockCountsWorkspace } from './StockCountsWorkspace';

jest.mock('next/navigation', () => {
  const router = { push: jest.fn(), replace: jest.fn() };
  const params = new URLSearchParams();
  return {
    usePathname: () => '/dashboard/inventory',
    useRouter: () => router,
    useSearchParams: () => params,
  };
});

jest.mock('@/lib/api-client', () => {
  const actual = jest.requireActual('@/lib/api-client');
  return {
    ...actual,
    inventoryApi: {
      ...actual.inventoryApi,
      listAssets: jest.fn(),
      getItem: jest.fn(),
      getAsset: jest.fn(),
      listLocations: jest.fn(),
      listCounts: jest.fn(),
      listLoans: jest.fn(),
    },
  };
});

const listAssetsMock = inventoryApi.listAssets as jest.Mock;
const getItemMock = inventoryApi.getItem as jest.Mock;
const listLocationsMock = inventoryApi.listLocations as jest.Mock;

const asset = (id: string, currentLocationId: string | null) => ({
  id,
  inventoryItemId: 'item-1',
  serialNumber: id,
  assetTag: null,
  currentStatus: 'IN_STOCK',
  currentLocationId,
  purchaseDate: null,
});

// Como al entrar directo a la sección: sin productos ni ubicaciones cargados.
const open = () =>
  render(<AssetsWorkspace items={[]} locations={[]} onOpenAssetDetail={jest.fn()} />);
const row = async (id: string) => within(await screen.findByTestId(`asset-row-${id}`));

describe('nombres de la lista de activos', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    listAssetsMock.mockResolvedValue({
      data: [asset('a', 'loc-1'), asset('b', null), asset('c', 'loc-9')],
      meta: { total: 3, page: 1, limit: 20 },
    });
  });

  it('carga lo que falta, una vez por producto, y distingue «no tiene» de «no se sabe»', async () => {
    getItemMock.mockResolvedValue({ id: 'item-1', name: 'ONT WiFi' });
    listLocationsMock.mockResolvedValue({
      data: [{ id: 'loc-1', name: 'Bodega central' }],
      meta: { nextCursor: null, total: 1 },
    });

    open();

    expect(await (await row('a')).findByText('Bodega central')).toBeInTheDocument();
    expect(await (await row('a')).findByText('ONT WiFi')).toBeInTheDocument();
    expect((await row('b')).getByText('Sin ubicación')).toBeInTheDocument();
    expect((await row('c')).getByText('Ubicación no disponible')).toBeInTheDocument();
    expect(getItemMock).toHaveBeenCalledTimes(1);
  });

  it('mientras carga no afirma que falten', async () => {
    getItemMock.mockReturnValue(new Promise(() => undefined));
    listLocationsMock.mockReturnValue(new Promise(() => undefined));

    open();

    expect((await row('a')).getAllByText('Cargando…')).toHaveLength(2);
    expect((await row('a')).queryByText(/Sin ubicación|no encontrado/)).not.toBeInTheDocument();
  });

  it('si la carga falla dice que no está disponible', async () => {
    getItemMock.mockRejectedValue(new Error('sin red'));
    listLocationsMock.mockRejectedValue(new Error('sin red'));

    open();

    expect(await (await row('a')).findByText('Ubicación no disponible')).toBeInTheDocument();
    expect(await (await row('a')).findByText('Producto no disponible')).toBeInTheDocument();
    expect((await row('a')).queryByText('Sin ubicación')).not.toBeInTheDocument();
  });
});

describe('entrar directo a Conteos', () => {
  const openCounts = () => {
    (inventoryApi.listCounts as jest.Mock).mockResolvedValue({
      data: [{ id: 'count-1', countNumber: 'CNT-1', status: 'COUNTING', locationId: 'loc-1' }],
      meta: { total: 1, page: 1, limit: 20 },
    });
    render(
      <StockCountsWorkspace
        locations={[]}
        categories={[]}
        canClose
        onCreate={jest.fn()}
        onUpdate={jest.fn()}
        onClose={jest.fn()}
        onCancel={jest.fn()}
        onOpenDetail={jest.fn()}
        onRefresh={jest.fn()}
      />,
    );
    return screen.findByTestId('count-row-count-1');
  };

  beforeEach(() => jest.clearAllMocks());

  it('carga las ubicaciones y nombra la bodega', async () => {
    listLocationsMock.mockResolvedValue({
      data: [{ id: 'loc-1', name: 'Bodega central' }],
      meta: { nextCursor: null, total: 1 },
    });

    const countRow = await openCounts();

    expect(await within(countRow).findByText('Bodega central')).toBeInTheDocument();
  });

  it('mientras carga y si falla lo dice, sin mostrar el identificador', async () => {
    let fail: (reason: Error) => void = () => undefined;
    listLocationsMock.mockReturnValue(
      new Promise((_resolve, reject) => {
        fail = reject;
      }),
    );

    const countRow = await openCounts();
    expect(within(countRow).getByText('Cargando…')).toBeInTheDocument();
    fail(new Error('sin red'));

    expect(await within(countRow).findByText('Ubicación no disponible')).toBeInTheDocument();
    expect(countRow).not.toHaveTextContent('loc-1');
  });
});

describe('entrar directo a Comodatos', () => {
  const openLoans = async () => {
    (inventoryApi.listLoans as jest.Mock).mockResolvedValue({
      data: [
        {
          id: 'loan-1',
          serializedAssetId: 'asset-9',
          subscriberRefId: 'sub-1',
          contractRefId: null,
          installedAt: '2026-07-01T00:00:00.000Z',
          removedAt: null,
          status: 'abierto',
        },
      ],
      total: 1,
      page: 1,
      limit: 20,
    });
    render(<AssetLoansPanel onOpenAssetDetail={jest.fn()} />);
    return within(await screen.findByRole('table', { name: 'Comodatos de equipos' }));
  };

  beforeEach(() => jest.clearAllMocks());

  it('carga el equipo y su producto', async () => {
    (inventoryApi.getAsset as jest.Mock).mockResolvedValue({
      id: 'asset-9',
      inventoryItemId: 'item-9',
      serialNumber: 'SN-9',
    });
    getItemMock.mockResolvedValue({ id: 'item-9', sku: 'ONT-9' });

    const table = await openLoans();

    expect(await table.findByText('ONT-9 · SN-9')).toBeInTheDocument();
  });

  it('si no puede cargarlo no afirma que le falten SKU o serial', async () => {
    (inventoryApi.getAsset as jest.Mock).mockRejectedValue(new Error('sin red'));

    const table = await openLoans();

    expect(await table.findByText('Equipo no disponible')).toBeInTheDocument();
    expect(table.queryByText(/Sin SKU|Sin serial/)).not.toBeInTheDocument();
  });
});
