import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { inventoryApi, type SerializedAssetRecord } from '@/lib/api-client';
import { AssetsWorkspace } from './AssetsWorkspace';

const pushMock = jest.fn();
const replaceMock = jest.fn();
let searchParamsMock = new URLSearchParams();

jest.mock('next/navigation', () => ({
  useRouter: (() => {
    let router: Record<string, unknown> | undefined;
    return () => (router ??= { push: pushMock, replace: replaceMock });
  })(),
  usePathname: () => '/dashboard/inventory',
  useSearchParams: () => searchParamsMock,
}));

jest.mock('@/lib/api-client', () => {
  const actual = jest.requireActual('@/lib/api-client');
  return {
    ...actual,
    inventoryApi: {
      ...actual.inventoryApi,
      listAssets: jest.fn(),
      listLoans: jest.fn().mockResolvedValue({ data: [], total: 0, page: 1, limit: 20 }),
      listUsefulLifeAlerts: jest.fn().mockResolvedValue({
        data: [],
        meta: {
          total: 0,
          page: 1,
          limit: 20,
          mode: 'page',
          capabilities: { randomAccess: true, sortableFields: [] },
        },
      }),
    },
  };
});

const listAssetsMock = inventoryApi.listAssets as jest.Mock;

function buildAsset(overrides: Partial<SerializedAssetRecord> = {}): SerializedAssetRecord {
  return {
    id: 'asset-001',
    inventoryItemId: 'item-001',
    serialNumber: 'SN-001',
    assetTag: null,
    currentStatus: 'IN_STOCK',
    currentLocationId: 'loc-001',
    purchaseDate: '2026-01-15',
    ...overrides,
  } as SerializedAssetRecord;
}

describe('AssetsWorkspace ADR-065 lista', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    searchParamsMock = new URLSearchParams();
    pushMock.mockImplementation((href: string) => {
      searchParamsMock = new URLSearchParams(String(href).split('?')[1] ?? '');
    });
    replaceMock.mockImplementation((href: string) => {
      searchParamsMock = new URLSearchParams(String(href).split('?')[1] ?? '');
    });
    Element.prototype.scrollIntoView = jest.fn();
  });

  it('lista activos con page y abre detalle', async () => {
    const onOpenAssetDetail = jest.fn();
    listAssetsMock.mockResolvedValue({
      data: [buildAsset()],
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

    render(
      <AssetsWorkspace
        items={[{ id: 'item-001', name: 'ONT WiFi', sku: 'ONT-1' } as never]}
        locations={[{ id: 'loc-001', name: 'Bodega central' } as never]}
        onOpenAssetDetail={onOpenAssetDetail}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('asset-row-asset-001')).toBeInTheDocument();
    });
    expect(listAssetsMock).toHaveBeenCalledWith({ page: 1, limit: 20 });
    // `DataList` duplica el texto en jsdom: se consulta la tabla.
    const table = screen.getByRole('table', { name: 'Activos con serial' });
    expect(within(table).getByText('ONT WiFi')).toBeInTheDocument();
    const listTab = screen.getByRole('tab', { name: 'Lista de activos', selected: true });
    // El estado activo lo pinta la receta subrayada del DS (`data-state`), no clases locales.
    expect(listTab).toHaveAttribute('data-state', 'active');
    expect(screen.queryByRole('button', { name: 'Cargar más' })).not.toBeInTheDocument();

    await userEvent.click(within(table).getByRole('button', { name: 'Ver detalle' }));
    expect(onOpenAssetDetail).toHaveBeenCalledWith('asset-001');
  });

  it('distingue un equipo reacondicionado de uno nuevo', async () => {
    listAssetsMock.mockResolvedValue({
      data: [
        buildAsset({ currentStatus: 'AVAILABLE', condition: 'REFURBISHED' } as never),
        buildAsset({ id: 'asset-002', currentStatus: 'AVAILABLE', condition: 'NEW' } as never),
      ],
      meta: {
        total: 2,
        page: 1,
        limit: 20,
        totalPages: 1,
        hasMore: false,
        mode: 'page',
        nextCursor: null,
        capabilities: { randomAccess: true, sortableFields: [] },
      },
    });
    render(<AssetsWorkspace onOpenAssetDetail={jest.fn()} />);

    const refurbished = await screen.findByTestId('asset-row-asset-001');
    expect(within(refurbished).getByText('Reacondicionado')).toBeInTheDocument();
    expect(
      within(screen.getByTestId('asset-row-asset-002')).queryByText('Reacondicionado'),
    ).not.toBeInTheDocument();
  });

  it('dice que un equipo disponible está dañado, en tabla y en móvil', async () => {
    listAssetsMock.mockResolvedValue({
      data: [
        buildAsset({ currentStatus: 'AVAILABLE', condition: 'DAMAGED' } as never),
        buildAsset({ id: 'asset-002', currentStatus: 'AVAILABLE', condition: 'NEW' } as never),
      ],
      meta: {
        total: 2,
        page: 1,
        limit: 20,
        totalPages: 1,
        hasMore: false,
        mode: 'page',
        nextCursor: null,
        capabilities: { randomAccess: true, sortableFields: [] },
      },
    });
    render(<AssetsWorkspace onOpenAssetDetail={jest.fn()} />);

    const damaged = await screen.findByTestId('asset-row-asset-001');
    expect(within(damaged).getByText('Disponible')).toBeInTheDocument();
    expect(within(damaged).getByText('Dañado')).toBeInTheDocument();
    expect(
      within(screen.getByTestId('asset-row-asset-002')).queryByText('Dañado'),
    ).not.toBeInTheDocument();
    const mobile = screen.getByRole('list', { name: 'Activos con serial' });
    expect(within(mobile).getAllByText('Dañado')).toHaveLength(1);
  });

  it('ADR-065: reemplaza página (conjuntos disjuntos, sin Cargar más)', async () => {
    const user = userEvent.setup();
    const page1 = Array.from({ length: 20 }, (_, i) =>
      buildAsset({ id: `asset-p1-${i}`, serialNumber: `SN-P1-${i}` }),
    );
    const page2 = Array.from({ length: 20 }, (_, i) =>
      buildAsset({ id: `asset-p2-${i}`, serialNumber: `SN-P2-${i}` }),
    );

    listAssetsMock.mockImplementation(async (params?: { page?: number }) => {
      const page = params?.page ?? 1;
      return {
        data: page === 1 ? page1 : page2,
        meta: {
          total: 40,
          page,
          limit: 20,
          totalPages: 2,
          hasMore: page < 2,
          mode: 'page',
          nextCursor: null,
          capabilities: { randomAccess: true, sortableFields: [] },
        },
      };
    });

    const { rerender } = render(
      <AssetsWorkspace items={[]} locations={[]} onOpenAssetDetail={jest.fn()} />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('asset-row-asset-p1-0')).toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: 'Cargar más' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Página siguiente' }));
    rerender(<AssetsWorkspace items={[]} locations={[]} onOpenAssetDetail={jest.fn()} />);

    await waitFor(() => {
      expect(screen.getByTestId('asset-row-asset-p2-0')).toBeInTheDocument();
    });
    expect(screen.queryByTestId('asset-row-asset-p1-0')).not.toBeInTheDocument();
    expect(listAssetsMock).toHaveBeenCalledWith(expect.objectContaining({ page: 2, limit: 20 }));
  });

  it('sin acceso aleatorio, «Cargar más» suma las filas en vez de sustituirlas', async () => {
    const user = userEvent.setup();
    listAssetsMock.mockImplementation(async ({ page }: { page: number }) => ({
      data: [buildAsset({ id: `asset-${page}`, serialNumber: `SN-${page}` })],
      meta: {
        total: 2,
        page,
        limit: 20,
        totalPages: 2,
        hasMore: page < 2,
        mode: 'page',
        nextCursor: null,
        capabilities: { randomAccess: false, sortableFields: [] },
      },
    }));
    const view = () => <AssetsWorkspace items={[]} locations={[]} onOpenAssetDetail={jest.fn()} />;
    const { rerender } = render(view());

    await user.click(await screen.findByRole('button', { name: 'Cargar más' }));
    rerender(view());

    expect(await screen.findByTestId('asset-row-asset-2')).toBeInTheDocument();
    expect(screen.getByTestId('asset-row-asset-1')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cargar más' })).not.toBeInTheDocument();
  });

  it('ADR-065: hidrata URL de inventario y al cambiar tamaño reinicia la página', async () => {
    const user = userEvent.setup();
    searchParamsMock = new URLSearchParams('assets.page=2&assets.size=10&vista=activos');
    listAssetsMock.mockResolvedValue({
      data: [buildAsset({ id: 'asset-hydrated' })],
      meta: {
        total: 40,
        page: 2,
        limit: 10,
        totalPages: 4,
        hasMore: true,
        mode: 'page',
        nextCursor: null,
        capabilities: { randomAccess: true, sortableFields: [] },
      },
    });

    render(<AssetsWorkspace items={[]} locations={[]} onOpenAssetDetail={jest.fn()} />);

    await waitFor(() => {
      expect(screen.getByTestId('asset-row-asset-hydrated')).toBeInTheDocument();
    });
    expect(listAssetsMock).toHaveBeenCalledWith({ page: 2, limit: 10 });
    const pageSize = screen.getByRole('combobox', { name: 'Filas por página' });
    expect(pageSize).toHaveTextContent('10');

    await user.click(pageSize);
    await user.click(screen.getByRole('option', { name: '50' }));

    expect(replaceMock).toHaveBeenCalledWith(
      expect.stringContaining('assets.size=50'),
      expect.objectContaining({ scroll: false }),
    );
    expect(String(replaceMock.mock.calls.at(-1)?.[0])).not.toContain('assets.page=');
    expect(String(replaceMock.mock.calls.at(-1)?.[0])).toContain('vista=activos');
  });
});

describe('AssetsWorkspace · revisión de equipos', () => {
  const meta = {
    total: 2,
    page: 1,
    limit: 20,
    totalPages: 1,
    hasMore: false,
    mode: 'page',
    nextCursor: null,
    capabilities: { randomAccess: true, sortableFields: [] },
  };

  beforeEach(() => {
    jest.clearAllMocks();
    searchParamsMock = new URLSearchParams();
    listAssetsMock.mockResolvedValue({
      data: [
        buildAsset({ currentStatus: 'IN_TESTING' as never }),
        buildAsset({
          id: 'asset-002',
          serialNumber: 'SN-002',
          currentStatus: 'AVAILABLE' as never,
        }),
      ],
      meta,
    });
  });

  const table = async () =>
    within(await screen.findByRole('table', { name: 'Activos con serial' }));

  it('ofrece cerrar la revisión solo en la fila que la tiene pendiente', async () => {
    const onFinishReview = jest.fn();
    render(<AssetsWorkspace onOpenAssetDetail={jest.fn()} onFinishReview={onFinishReview} />);
    const rows = await table();

    expect(rows.getAllByRole('button', { name: /^Terminar/ })).toHaveLength(1);
    await userEvent.click(rows.getByRole('button', { name: 'Terminar pruebas del equipo SN-001' }));

    expect(onFinishReview).toHaveBeenCalledWith(expect.objectContaining({ id: 'asset-001' }));
  });

  it('sin permiso no la ofrece', async () => {
    render(<AssetsWorkspace onOpenAssetDetail={jest.fn()} />);
    await table();

    expect(screen.queryByRole('button', { name: /^Terminar/ })).not.toBeInTheDocument();
  });

  it('pide solo el estado de la URL e ignora uno desconocido', async () => {
    searchParamsMock = new URLSearchParams('assets.status=IN_REPAIR');
    const { unmount } = render(<AssetsWorkspace onOpenAssetDetail={jest.fn()} />);
    await table();
    expect(listAssetsMock).toHaveBeenLastCalledWith({ page: 1, limit: 20, status: 'IN_REPAIR' });
    unmount();

    searchParamsMock = new URLSearchParams('assets.status=otro');
    render(<AssetsWorkspace onOpenAssetDetail={jest.fn()} />);
    await table();
    expect(listAssetsMock).toHaveBeenLastCalledWith({ page: 1, limit: 20 });
  });
});
