import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StockCountStatus } from '@iwana/shared';
import { inventoryApi } from '@/lib/api-client';
import { StockCountsWorkspace } from './StockCountsWorkspace';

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
      listCounts: jest.fn(),
      searchItemsForPicker: jest.fn(),
    },
  };
});

jest.mock('./InventoryLocationPicker', () => ({
  InventoryLocationPicker: () => <div data-testid="location-picker" />,
}));

const listCountsMock = inventoryApi.listCounts as jest.Mock;
const searchItemsForPickerMock = inventoryApi.searchItemsForPicker as jest.Mock;

const locations = [
  {
    id: 'loc-1',
    name: 'Bodega principal',
  },
] as never;

const baseCount = {
  id: 'count-1',
  tenantId: 'tenant-1',
  countNumber: 'CNT-000001',
  status: StockCountStatus.COUNTING,
  locationId: 'loc-1',
  categoryId: null,
  notes: null,
  createdByUserId: 'admin-1',
  closedByUserId: null,
  closedAt: null,
  stockMovementId: null,
  createdAt: '2026-07-18T12:00:00.000Z',
  updatedAt: '2026-07-18T12:00:00.000Z',
};

const pageMeta = (total: number, page = 1, limit = 20) => ({
  total,
  page,
  limit,
  totalPages: Math.max(1, Math.ceil(total / limit)),
  hasMore: page * limit < total,
  mode: 'page' as const,
  nextCursor: null,
  capabilities: { randomAccess: true, sortableFields: [] as string[] },
});

// `DataList` duplica el botón en jsdom: se consulta la tabla de conteos.
const openButton = () =>
  within(screen.getByRole('table', { name: 'Conteos físicos' })).getByRole('button', {
    name: 'Abrir',
  });

describe('StockCountsWorkspace', () => {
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
    listCountsMock.mockResolvedValue({ data: [], meta: pageMeta(0) });
    searchItemsForPickerMock.mockResolvedValue({ data: [], total: 0 });
  });

  it('muestra estado vacío y permite iniciar creación', async () => {
    render(
      <StockCountsWorkspace
        locations={locations}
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

    await waitFor(() => {
      expect(screen.getByText('Sin conteos')).toBeInTheDocument();
    });
    const nuevoConteoButtons = screen.getAllByRole('button', { name: 'Nuevo conteo' });
    fireEvent.click(nuevoConteoButtons[0]!);
    expect(screen.getByText('Nuevo conteo físico')).toBeInTheDocument();
  });

  it('oculta cerrar conteo cuando canClose es false', async () => {
    listCountsMock.mockResolvedValue({ data: [baseCount], meta: pageMeta(1) });
    const onOpenDetail = jest.fn().mockResolvedValue({
      ...baseCount,
      lines: [
        {
          id: 'line-1',
          tenantId: 'tenant-1',
          countId: 'count-1',
          itemId: 'item-1',
          lotId: null,
          condition: 'NEW',
          expectedQty: '10.00',
          countedQty: null,
          variance: null,
          itemSku: 'CAB-01',
          itemName: 'Cable',
          createdAt: '2026-07-18T12:00:00.000Z',
        },
      ],
    });

    render(
      <StockCountsWorkspace
        locations={locations}
        categories={[]}
        canClose={false}
        onCreate={jest.fn()}
        onUpdate={jest.fn()}
        onClose={jest.fn()}
        onCancel={jest.fn()}
        onOpenDetail={onOpenDetail}
        onRefresh={jest.fn()}
      />,
    );

    await waitFor(() => {
      expect(openButton()).toBeInTheDocument();
    });
    fireEvent.click(openButton());
    await waitFor(() => {
      expect(screen.getByText('CNT-000001')).toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: 'Cerrar conteo' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cancelar conteo' })).toBeInTheDocument();
  });

  it('muestra cerrar conteo para admin', async () => {
    listCountsMock.mockResolvedValue({ data: [baseCount], meta: pageMeta(1) });
    const onOpenDetail = jest.fn().mockResolvedValue({
      ...baseCount,
      lines: [
        {
          id: 'line-1',
          tenantId: 'tenant-1',
          countId: 'count-1',
          itemId: 'item-1',
          lotId: null,
          condition: 'NEW',
          expectedQty: '10.00',
          countedQty: '8.00',
          variance: '-2.00',
          itemSku: 'CAB-01',
          itemName: 'Cable',
          createdAt: '2026-07-18T12:00:00.000Z',
        },
      ],
    });

    render(
      <StockCountsWorkspace
        locations={locations}
        categories={[]}
        canClose
        onCreate={jest.fn()}
        onUpdate={jest.fn()}
        onClose={jest.fn()}
        onCancel={jest.fn()}
        onOpenDetail={onOpenDetail}
        onRefresh={jest.fn()}
      />,
    );

    await waitFor(() => {
      expect(openButton()).toBeInTheDocument();
    });
    fireEvent.click(openButton());
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Cerrar conteo' })).toBeInTheDocument();
    });
  });

  it('sin acceso aleatorio, «Cargar más» suma las filas en vez de sustituirlas', async () => {
    const user = userEvent.setup();
    listCountsMock.mockImplementation(async ({ page }: { page: number }) => ({
      data: [{ ...baseCount, id: `count-${page}`, countNumber: `CNT-${page}` }],
      meta: {
        ...pageMeta(2, page, 1),
        capabilities: { randomAccess: false, sortableFields: [] },
      },
    }));
    const view = () => (
      <StockCountsWorkspace
        locations={locations}
        categories={[]}
        canClose
        onCreate={jest.fn()}
        onUpdate={jest.fn()}
        onClose={jest.fn()}
        onCancel={jest.fn()}
        onOpenDetail={jest.fn()}
        onRefresh={jest.fn()}
      />
    );
    const { rerender } = render(view());

    await user.click(await screen.findByRole('button', { name: 'Cargar más' }));
    rerender(view());

    expect(await screen.findByTestId('count-row-count-2')).toBeInTheDocument();
    expect(screen.getByTestId('count-row-count-1')).toBeInTheDocument();
  });

  it('ADR-065: reemplaza página y filtra estado en servidor (sin Cargar más)', async () => {
    const user = userEvent.setup();
    const page1 = Array.from({ length: 20 }, (_, i) => ({
      ...baseCount,
      id: `count-p1-${i}`,
      countNumber: `CNT-P1-${i}`,
    }));
    const page2 = Array.from({ length: 20 }, (_, i) => ({
      ...baseCount,
      id: `count-p2-${i}`,
      countNumber: `CNT-P2-${i}`,
    }));

    listCountsMock.mockImplementation(async (params?: { page?: number; status?: string }) => {
      const page = params?.page ?? 1;
      return {
        data: page === 1 ? page1 : page2,
        meta: pageMeta(40, page),
      };
    });

    const { rerender } = render(
      <StockCountsWorkspace
        locations={locations}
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

    await waitFor(() => {
      expect(screen.getByTestId('count-row-count-p1-0')).toBeInTheDocument();
    });
    expect(listCountsMock).toHaveBeenCalledWith({ page: 1, limit: 20 });
    expect(screen.queryByRole('button', { name: 'Cargar más' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Página siguiente' }));
    rerender(
      <StockCountsWorkspace
        locations={locations}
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

    await waitFor(() => {
      expect(screen.getByTestId('count-row-count-p2-0')).toBeInTheDocument();
    });
    expect(screen.queryByTestId('count-row-count-p1-0')).not.toBeInTheDocument();
    expect(listCountsMock).toHaveBeenCalledWith(expect.objectContaining({ page: 2, limit: 20 }));
  });
});

describe('StockCountsWorkspace · F4 captura por código de barras (CA-F4-05)', () => {
  const detailLines = [
    {
      id: 'line-1',
      tenantId: 'tenant-1',
      countId: 'count-1',
      itemId: 'item-1',
      lotId: null,
      condition: 'NEW',
      expectedQty: '10.00',
      countedQty: null,
      variance: null,
      itemSku: 'CAB-01',
      itemName: 'Cable',
      createdAt: '2026-07-18T12:00:00.000Z',
    },
  ];

  function renderWithDetail() {
    listCountsMock.mockResolvedValue({ data: [baseCount], meta: pageMeta(1) });
    const onOpenDetail = jest.fn().mockResolvedValue({ ...baseCount, lines: detailLines });
    render(
      <StockCountsWorkspace
        locations={locations}
        categories={[]}
        canClose
        onCreate={jest.fn()}
        onUpdate={jest.fn()}
        onClose={jest.fn()}
        onCancel={jest.fn()}
        onOpenDetail={onOpenDetail}
        onRefresh={jest.fn()}
      />,
    );
  }

  async function openDetail() {
    await waitFor(() => {
      expect(openButton()).toBeInTheDocument();
    });
    fireEvent.click(openButton());
    // Marcador solo del detalle (el número también aparece en la fila del inbox).
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Guardar cantidades' })).toBeInTheDocument();
    });
  }

  it('introducir el código ubica la línea sin búsqueda manual', async () => {
    searchItemsForPickerMock.mockResolvedValue({
      data: [{ id: 'item-1', label: 'Cable', sublabel: 'SKU CAB-01' }],
      total: 1,
    });
    renderWithDetail();
    await openDetail();

    fireEvent.change(screen.getByRole('textbox', { name: 'Código de barras' }), {
      target: { value: '4006381333931' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Ubicar línea' }));

    expect(searchItemsForPickerMock).toHaveBeenCalledWith({ q: '4006381333931' });
    expect(await screen.findByText('Ubicado: SKU CAB-01 · Cable.')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByLabelText('Cantidad contada CAB-01')).toHaveFocus();
    });
  });

  it('avisa cuando el código no está en este conteo', async () => {
    searchItemsForPickerMock.mockResolvedValue({
      data: [{ id: 'item-9', label: 'Otro', sublabel: 'SKU OTR-09' }],
      total: 1,
    });
    renderWithDetail();
    await openDetail();

    fireEvent.change(screen.getByRole('textbox', { name: 'Código de barras' }), {
      target: { value: '8412345678905' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Ubicar línea' }));

    expect(
      await screen.findByText('Ese código es de SKU OTR-09 · Otro, que no está en este conteo.'),
    ).toBeInTheDocument();
  });
});
