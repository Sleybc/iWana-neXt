import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StockCountStatus } from '@iwana/shared';
import { ApiError, inventoryApi } from '@/lib/api-client';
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
      getCountSummary: jest
        .fn()
        .mockResolvedValue({ COUNTING: 0, CLOSED: 0, CANCELLED: 0, total: 0 }),
      listBalances: jest.fn(),
      searchItemsForPicker: jest.fn(),
    },
  };
});

jest.mock('./InventoryLocationPicker', () => ({
  InventoryLocationPicker: ({ onChange }: { onChange: (id: string, item: unknown) => void }) => (
    <button type="button" onClick={() => onChange('loc-1', { id: 'loc-1', label: 'Bodega' })}>
      Elegir bodega
    </button>
  ),
}));

const listCountsMock = inventoryApi.listCounts as jest.Mock;
const countSummaryMock = inventoryApi.getCountSummary as jest.Mock;
const searchItemsForPickerMock = inventoryApi.searchItemsForPicker as jest.Mock;
const listBalancesMock = inventoryApi.listBalances as jest.Mock;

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
  within(screen.getByRole('table', { name: /^Conteos/ })).getByRole('button', {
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
    countSummaryMock.mockResolvedValue({ COUNTING: 0, CLOSED: 0, CANCELLED: 0, total: 0 });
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

const countLine = (id: string, overrides: Record<string, unknown> = {}) => ({
  id,
  tenantId: 'tenant-1',
  countId: 'count-1',
  itemId: `item-${id}`,
  lotId: null,
  condition: 'NEW',
  expectedQty: '10.00',
  countedQty: null,
  variance: null,
  itemSku: `SKU-${id}`,
  itemName: `Producto ${id}`,
  createdAt: '2026-07-18T12:00:00.000Z',
  ...overrides,
});

function renderCounts(
  lines: ReturnType<typeof countLine>[],
  overrides: Partial<Parameters<typeof StockCountsWorkspace>[0]> = {},
) {
  listCountsMock.mockResolvedValue({ data: [baseCount], meta: pageMeta(1) });
  const props = {
    locations,
    categories: [],
    canClose: true,
    onCreate: jest.fn().mockResolvedValue({ ...baseCount, lines }),
    onUpdate: jest.fn().mockResolvedValue({ ...baseCount, lines }),
    onClose: jest.fn().mockResolvedValue(undefined),
    onCancel: jest.fn(),
    onOpenDetail: jest.fn().mockResolvedValue({ ...baseCount, lines }),
    onRefresh: jest.fn(),
    ...overrides,
  };
  render(<StockCountsWorkspace {...props} />);
  return props;
}

async function openCount() {
  await waitFor(() => expect(openButton()).toBeInTheDocument());
  fireEvent.click(openButton());
  await screen.findByRole('button', { name: 'Guardar cantidades' });
}

const qty = (sku: string) => screen.getByLabelText(`Cantidad contada ${sku}`);
const type = (sku: string, value: string) => fireEvent.change(qty(sku), { target: { value } });
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const confirmation = () => screen.findByRole('alertdialog', { name: 'Cerrar conteo' });
const confirmClose = async () =>
  fireEvent.click(within(await confirmation()).getByRole('button', { name: 'Cerrar conteo' }));

describe('StockCountsWorkspace · sin contar no es cero (A1)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    searchParamsMock = new URLSearchParams();
    listBalancesMock.mockResolvedValue({ data: [], meta: { nextCursor: null, total: 0 } });
  });

  it('al crear un conteo no precarga lo esperado como contado', async () => {
    renderCounts([countLine('a')]);
    await waitFor(() => expect(openButton()).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'Nuevo conteo' }));
    fireEvent.click(screen.getByRole('button', { name: 'Elegir bodega' }));
    click('Iniciar conteo');

    await screen.findByRole('button', { name: 'Guardar cantidades' });
    expect(qty('SKU-a')).toHaveValue(null);
  });

  it('guardar envía solo lo contado; un 0 escrito sí cuenta', async () => {
    const props = renderCounts([countLine('a'), countLine('b'), countLine('c')]);
    await openCount();
    type('SKU-a', '0');
    type('SKU-b', '7.5');
    click('Guardar cantidades');

    await waitFor(() =>
      expect(props.onUpdate).toHaveBeenCalledWith('count-1', {
        lines: [
          { id: 'a', countedQty: 0 },
          { id: 'b', countedQty: 7.5 },
        ],
      }),
    );
  });

  it('vaciar una línea guardada la devuelve a sin contar', async () => {
    const props = renderCounts([countLine('a', { countedQty: '4.00' }), countLine('b')]);
    await openCount();
    type('SKU-a', '');
    click('Guardar cantidades');

    await waitFor(() =>
      expect(props.onUpdate).toHaveBeenCalledWith('count-1', {
        lines: [{ id: 'a', countedQty: null }],
      }),
    );
  });

  it('no guarda si no hay nada contado', async () => {
    const props = renderCounts([countLine('a')]);
    await openCount();
    click('Guardar cantidades');

    expect(
      await screen.findByText('Escribe al menos una cantidad contada antes de guardar.'),
    ).toBeInTheDocument();
    expect(props.onUpdate).not.toHaveBeenCalled();
  });

  it.each([
    [['a'], 'Falta 1 línea por contar y conservará su existencia actual.'],
    [['a', 'b'], 'Faltan 2 líneas por contar y conservarán su existencia actual.'],
  ])('al cerrar con %p sin contar lo dice en la confirmación', async (missing, message) => {
    const props = renderCounts([countLine('z'), ...missing.map((id) => countLine(id))]);
    await openCount();
    type('SKU-z', '3');
    click('Cerrar conteo');

    expect(await confirmation()).toHaveTextContent(message);
    await confirmClose();
    await waitFor(() => expect(props.onClose).toHaveBeenCalledWith('count-1'));
    expect(props.onUpdate).toHaveBeenCalledWith('count-1', {
      lines: [{ id: 'z', countedQty: 3 }],
    });
  });

  it('sin ninguna línea contada cierra sin enviar cantidades ni ajustar', async () => {
    const props = renderCounts([countLine('a')]);
    await openCount();
    click('Cerrar conteo');

    expect(await confirmation()).toHaveTextContent('No se ajustará ninguna existencia.');
    await confirmClose();
    await waitFor(() => expect(props.onClose).toHaveBeenCalledWith('count-1'));
    expect(props.onUpdate).not.toHaveBeenCalled();
  });

  it('un valor negativo se avisa en su campo y no se envía', async () => {
    const props = renderCounts([countLine('a'), countLine('b')]);
    await openCount();
    type('SKU-a', '-2');
    type('SKU-b', '1');
    click('Guardar cantidades');

    await waitFor(() => expect(qty('SKU-a')).toHaveAttribute('aria-invalid', 'true'));
    expect(qty('SKU-a')).toHaveAccessibleDescription('Escribe un número igual o mayor que cero.');
    click('Cerrar conteo');
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(props.onUpdate).not.toHaveBeenCalled();
  });

  it('un texto que el navegador no puede leer como número no se toma por vacío', async () => {
    const props = renderCounts([countLine('a', { countedQty: '4.00' })]);
    await openCount();
    type('SKU-a', '');
    Object.defineProperty(qty('SKU-a'), 'validity', { value: { badInput: true } });
    click('Guardar cantidades');

    await waitFor(() => expect(qty('SKU-a')).toHaveAttribute('aria-invalid', 'true'));
    expect(props.onUpdate).not.toHaveBeenCalled();
  });

  it('si guardar falla no cierra', async () => {
    const props = renderCounts([countLine('a')], {
      onUpdate: jest.fn().mockRejectedValue(new Error('No se pudo guardar.')),
    });
    await openCount();
    type('SKU-a', '1');
    click('Cerrar conteo');
    await confirmClose();

    expect(await screen.findByText('No se pudo guardar.')).toBeInTheDocument();
    expect(props.onClose).not.toHaveBeenCalled();
  });

  it('volver a la lista no arrastra el error del detalle', async () => {
    renderCounts([countLine('a')]);
    await openCount();
    click('Guardar cantidades');
    await screen.findByText('Escribe al menos una cantidad contada antes de guardar.');
    click('Volver');

    expect(
      screen.queryByText('Escribe al menos una cantidad contada antes de guardar.'),
    ).not.toBeInTheDocument();
  });
});

describe('StockCountsWorkspace · lote, condición y totales (B6)', () => {
  const twins = [
    countLine('a', { itemId: 'item-1', itemSku: 'CAB-01', lotId: 'lot-1' }),
    countLine('b', { itemId: 'item-1', itemSku: 'CAB-01', condition: 'REFURBISHED' }),
  ];

  beforeEach(() => {
    jest.clearAllMocks();
    searchParamsMock = new URLSearchParams();
    Element.prototype.scrollIntoView = jest.fn();
    listBalancesMock.mockResolvedValue({
      data: [{ id: 'bal-1', lotId: 'lot-1', lotNumber: 'L-2026-01' }],
      meta: { nextCursor: null, total: 1 },
    });
  });

  it('distingue dos líneas del mismo producto por lote y condición', async () => {
    renderCounts(twins);
    await openCount();

    expect(await screen.findByText('Lote L-2026-01 · Nuevo')).toBeInTheDocument();
    expect(screen.getByText('Reacondicionado')).toBeInTheDocument();
    expect(qty('CAB-01 · Lote L-2026-01 · Nuevo')).toBeInTheDocument();
    expect(qty('CAB-01 · Reacondicionado')).toBeInTheDocument();
    expect(listBalancesMock).toHaveBeenCalledWith(expect.objectContaining({ locationId: 'loc-1' }));
  });

  it('si no se pueden leer los lotes no afirma que el lote no tiene número', async () => {
    listBalancesMock.mockRejectedValue(new Error('caída'));
    renderCounts(twins);
    await openCount();

    expect(await screen.findByText('Lote no disponible · Nuevo')).toBeInTheDocument();
  });

  it('cada escaneo del mismo código pasa a la línea siguiente', async () => {
    searchItemsForPickerMock.mockResolvedValue({
      data: [{ id: 'item-1', label: 'Cable', sublabel: 'CAB-01' }],
      total: 1,
    });
    renderCounts(twins);
    await openCount();
    await screen.findByText('Lote L-2026-01 · Nuevo');
    fireEvent.change(screen.getByRole('textbox', { name: 'Código de barras' }), {
      target: { value: '4006381333931' },
    });

    click('Ubicar línea');
    expect(await screen.findByText(/Línea 1 de 2/)).toBeInTheDocument();
    expect(qty('CAB-01 · Lote L-2026-01 · Nuevo')).toHaveFocus();
    click('Ubicar línea');
    expect(await screen.findByText(/Línea 2 de 2/)).toBeInTheDocument();
    expect(qty('CAB-01 · Reacondicionado')).toHaveFocus();
  });

  it('las tarjetas muestran el total del servidor, no lo cargado', async () => {
    countSummaryMock.mockResolvedValue({ COUNTING: 41, CLOSED: 57, CANCELLED: 3, total: 101 });
    renderCounts([]);

    const cards = await screen.findByRole('group', { name: 'Indicadores de conteos' });
    expect(await within(cards).findByText('41')).toBeInTheDocument();
    expect(within(cards).getByText('57')).toBeInTheDocument();
    expect(within(cards).getByText('3')).toBeInTheDocument();
    expect(within(cards).getByText('101')).toBeInTheDocument();
    expect(countSummaryMock).toHaveBeenCalled();
  });
});

describe('StockCountsWorkspace · tarjetas que filtran', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    searchParamsMock = new URLSearchParams();
    listCountsMock.mockResolvedValue({ data: [], meta: pageMeta(0) });
    countSummaryMock.mockResolvedValue({ COUNTING: 2, CLOSED: 0, CANCELLED: 0, total: 2 });
    pushMock.mockImplementation((href: string) => {
      searchParamsMock = new URLSearchParams(String(href).split('?')[1] ?? '');
    });
  });

  const card = (name: RegExp) =>
    within(screen.getByRole('group', { name: 'Indicadores de conteos' })).getByRole('button', {
      name,
    });

  it('entra en «Total», sin selector de estado', async () => {
    renderCounts([]);

    await screen.findByRole('table', { name: 'Conteos' });
    expect(card(/Total/)).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    expect(listCountsMock).toHaveBeenCalledWith({ page: 1, limit: 20 });
  });

  it.each([
    ['OPEN', /En conteo/, 'COUNTING', 'Conteos: En conteo'],
    ['CLOSED', /Cerrados/, 'CLOSED', 'Conteos: Cerrados'],
  ])('status=%s en la dirección marca su tarjeta', async (status, name, sent, list) => {
    searchParamsMock = new URLSearchParams(`counts.status=${status}`);
    render(<StockCountsWorkspace {...emptyProps()} />);

    expect(await screen.findByRole('region', { name: list })).toBeInTheDocument();
    expect(card(name)).toHaveAttribute('aria-pressed', 'true');
    expect(listCountsMock).toHaveBeenCalledWith({ page: 1, limit: 20, status: sent });
    expect(await screen.findByText('No hay conteos en este grupo')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Limpiar filtro' })).not.toBeInTheDocument();
  });

  it('con estado en la dirección y ningún conteo registrado dice «Sin conteos» y deja crear', async () => {
    countSummaryMock.mockResolvedValue({ COUNTING: 0, CLOSED: 0, CANCELLED: 0, total: 0 });
    searchParamsMock = new URLSearchParams('counts.status=CLOSED');
    render(<StockCountsWorkspace {...emptyProps()} />);

    expect(await screen.findByText('Sin conteos')).toBeInTheDocument();
    expect(screen.queryByText('No hay conteos en este grupo')).not.toBeInTheDocument();
    const region = screen.getByRole('region', { name: 'Conteos: Cerrados' });
    expect(within(region).getByRole('button', { name: 'Nuevo conteo' })).toBeInTheDocument();
  });

  it('pulsar la tarjeta elegida no la quita', async () => {
    searchParamsMock = new URLSearchParams('counts.status=CLOSED');
    render(<StockCountsWorkspace {...emptyProps()} />);
    await screen.findByRole('region', { name: 'Conteos: Cerrados' });

    fireEvent.click(card(/Cerrados/));
    expect(searchParamsMock.get('counts.status')).toBe('CLOSED');
  });

  it('si falla la relectura conserva las cifras y avisa', async () => {
    const { rerender } = render(<StockCountsWorkspace {...emptyProps()} />);
    await waitFor(() => expect(card(/En conteo/)).toHaveTextContent('2'));

    countSummaryMock.mockRejectedValue(new Error('fallo'));
    rerender(<StockCountsWorkspace {...emptyProps()} listRevision={1} />);

    expect(await screen.findByRole('button', { name: 'Volver a cargar' })).toBeInTheDocument();
    expect(card(/En conteo/)).toHaveTextContent('2');
    expect(screen.queryByText('Sin dato')).not.toBeInTheDocument();
  });
});

function emptyProps() {
  return {
    locations,
    categories: [],
    canClose: true,
    onCreate: jest.fn(),
    onUpdate: jest.fn(),
    onClose: jest.fn(),
    onCancel: jest.fn(),
    onOpenDetail: jest.fn(),
    onRefresh: jest.fn(),
  };
}

describe('StockCountsWorkspace · sin inventory.stock.manage', () => {
  it('con ajuste pero sin gestión: no edita ni cancela, y cierra sin guardar líneas', async () => {
    listCountsMock.mockResolvedValue({ data: [baseCount], meta: pageMeta(1) });
    const onUpdate = jest.fn();
    const onClose = jest.fn().mockResolvedValue(undefined);
    const onOpenDetail = jest.fn().mockResolvedValue({
      ...baseCount,
      lines: [
        {
          id: 'line-1',
          itemId: 'item-1',
          lotId: null,
          condition: 'NEW',
          expectedQty: '10.00',
          countedQty: '9.00',
          variance: '-1.00',
          itemSku: 'CAB-01',
          itemName: 'Cable',
        },
      ],
    });
    render(
      <StockCountsWorkspace
        locations={locations}
        categories={[]}
        canManage={false}
        canClose
        onCreate={jest.fn()}
        onUpdate={onUpdate}
        onClose={onClose}
        onCancel={jest.fn()}
        onOpenDetail={onOpenDetail}
        onRefresh={jest.fn()}
      />,
    );
    await screen.findByRole('table', { name: /^Conteos/ });
    expect(screen.queryByRole('button', { name: 'Nuevo conteo' })).not.toBeInTheDocument();
    fireEvent.click(openButton());
    await screen.findByRole('button', { name: 'Cerrar conteo' });

    expect(screen.queryByLabelText(/Cantidad contada/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Guardar cantidades' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancelar conteo' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Cerrar conteo' }));
    fireEvent.click(
      within(await screen.findByRole('alertdialog', { name: 'Cerrar conteo' })).getByRole(
        'button',
        {
          name: 'Cerrar conteo',
        },
      ),
    );

    await waitFor(() => expect(onClose).toHaveBeenCalledWith('count-1'));
    expect(onUpdate).not.toHaveBeenCalled();
  });
});

describe('StockCountsWorkspace · separador de miles', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    searchParamsMock = new URLSearchParams();
    listBalancesMock.mockResolvedValue({ data: [], meta: { nextCursor: null, total: 0 } });
  });

  it('rechaza «1.000» en su campo y no lo envía', async () => {
    const props = renderCounts([countLine('a')]);
    await openCount();
    type('SKU-a', '1.000');
    click('Guardar cantidades');

    await waitFor(() => expect(qty('SKU-a')).toHaveAttribute('aria-invalid', 'true'));
    expect(props.onUpdate).not.toHaveBeenCalled();
  });
});

describe('StockCountsWorkspace · unidad móvil con faltantes (ADR-123 D11)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    searchParamsMock = new URLSearchParams();
    listBalancesMock.mockResolvedValue({ data: [], meta: { nextCursor: null, total: 0 } });
  });

  it('muestra el 409 completo, conserva lo contado y lleva a Bajas', async () => {
    const message = 'No puedes cerrar el conteo: falta Cable de ejemplo y ONT de ejemplo.';
    const onOpenWriteOffs = jest.fn();
    renderCounts([countLine('a')], {
      locations: [{ id: 'loc-1', name: 'Unidad 01', type: 'MOBILE_TECHNICIAN' }] as never,
      onUpdate: jest.fn().mockResolvedValue({
        ...baseCount,
        lines: [countLine('a', { countedQty: '4.00' })],
      }),
      onClose: jest.fn().mockRejectedValue(new ApiError(409, 'CONFLICT', message)),
      onOpenWriteOffs,
    });
    await openCount();
    type('SKU-a', '4');
    click('Cerrar conteo');
    await confirmClose();

    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(qty('SKU-a')).toHaveValue(4);
    click('Ir a Bajas');
    expect(onOpenWriteOffs).toHaveBeenCalled();
  });
});
