import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StockMovementOrigin } from '@iwana/shared';
import { inventoryApi } from '@/lib/api-client';
import { StockKardexPanel } from './StockKardexPanel';
import { formatInventoryCostOrNone, INVENTORY_UNIT_COST_LABEL } from './inventory-labels';
import { setCanReadCosts } from './inventory-costs.test-double';

jest.mock('@/components/access-control/permissions-context', () =>
  require('./inventory-costs.test-double').permissionsContextDouble(),
);

afterEach(() => setCanReadCosts(true));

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
      listMovements: jest.fn(),
      listLocations: jest.fn(),
    },
  };
});

const listMovementsMock = inventoryApi.listMovements as jest.Mock;

function movementFixture(
  id: string,
  number: string,
  origin = StockMovementOrigin.PURCHASE_RECEIPT,
) {
  return {
    id,
    movementNumber: number,
    origin,
    originContext: 'inventory',
    originRefId: null,
    adjustmentReason: null,
    notes: null,
    actorUserId: null,
    isReversal: false,
    createdAt: '2026-07-01T10:00:00.000Z',
    lines: [] as Array<Record<string, unknown>>,
  };
}

// `DataList` duplica el texto en jsdom: las consultas de movimientos van sobre la tabla.
const kardexTable = () => screen.getByRole('table', { name: 'Movimientos de inventario' });

describe('StockKardexPanel ADR-065', () => {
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

  it('loads and renders kardex movements', async () => {
    listMovementsMock.mockResolvedValue({
      data: [
        {
          ...movementFixture('mov-001', 'MOV-000001'),
          lines: [
            {
              id: 'line-001',
              itemId: 'item-001',
              itemName: 'Cable',
              itemSku: 'CAB-01',
              locationId: 'loc-001',
              locationName: 'Central',
              lotId: null,
              lotNumber: null,
              serializedAssetId: null,
              quantity: '5.00',
              unitCost: null,
            },
          ],
        },
      ],
      total: 1,
      page: 1,
      limit: 20,
    });

    render(<StockKardexPanel />);

    await waitFor(() => {
      expect(within(kardexTable()).getByText('MOV-000001')).toBeInTheDocument();
    });
    expect(listMovementsMock).toHaveBeenCalled();
  });

  it('ADR-065: reemplaza página (conjuntos disjuntos, sin Cargar más)', async () => {
    const pending: Array<{ page: number; resolve: () => void }> = [];
    listMovementsMock.mockImplementation((params?: { page?: number }) => {
      const page = params?.page ?? 1;
      const data =
        page === 1
          ? Array.from({ length: 20 }, (_, i) =>
              movementFixture(`mov-p1-${i}`, `MOV-P1-${String(i).padStart(3, '0')}`),
            )
          : Array.from({ length: 20 }, (_, i) =>
              movementFixture(
                `mov-p2-${i}`,
                `MOV-P2-${String(i).padStart(3, '0')}`,
                StockMovementOrigin.SALE,
              ),
            );
      return new Promise((resolve) => {
        pending.push({ page, resolve: () => resolve({ data, total: 40, page, limit: 20 }) });
      });
    });

    const user = userEvent.setup();
    const view = render(<StockKardexPanel />);
    expect(pending.map(({ page }) => page)).toEqual([1]);
    await act(async () => {
      pending[0]!.resolve();
    });

    expect(within(kardexTable()).getByText('MOV-P1-000')).toBeInTheDocument();
    expect(screen.getAllByText(/Mostrando 1\u201320 de 40 movimientos/i).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'Cargar más' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Página siguiente' }));
    view.rerender(<StockKardexPanel />);
    expect(pending.map(({ page }) => page)).toEqual([1, 2]);
    await act(async () => {
      pending[1]!.resolve();
    });

    expect(within(kardexTable()).getByText('MOV-P2-000')).toBeInTheDocument();
    expect(screen.queryByText('MOV-P1-000')).not.toBeInTheDocument();
  });

  it('un movimiento repartido en dos lotes muestra cada línea con su cantidad', async () => {
    const user = userEvent.setup();
    const line = (lotNumber: string, quantity: string) => ({
      id: `line-${lotNumber}`,
      itemId: 'item-001',
      itemSku: 'CAB-01',
      locationId: 'loc-001',
      locationName: 'Central',
      lotId: lotNumber,
      lotNumber,
      serializedAssetId: null,
      quantity,
      unitCost: null,
    });
    listMovementsMock.mockResolvedValue({
      data: [
        {
          ...movementFixture('mov-lots', 'MOV-000043', StockMovementOrigin.SALE),
          lines: [line('L-1', '-2.00'), line('L-2', '-3.00')],
        },
      ],
      total: 1,
      page: 1,
      limit: 20,
    });
    render(<StockKardexPanel />);
    await waitFor(() => {
      expect(within(kardexTable()).getByText('MOV-000043')).toBeInTheDocument();
    });

    await user.click(within(kardexTable()).getByLabelText('Expandir líneas'));

    const lines = within(kardexTable()).getAllByRole('listitem');
    expect(lines.map((entry) => entry.textContent)).toEqual([
      expect.stringMatching(/Lote L-1 · -2$/),
      expect.stringMatching(/Lote L-2 · -3$/),
    ]);
  });

  it('muestra costo unitario en líneas de salida cuando viene poblado (CA-F4-05)', async () => {
    const user = userEvent.setup();
    listMovementsMock.mockResolvedValue({
      data: [
        {
          id: 'mov-out-001',
          movementNumber: 'MOV-000042',
          origin: StockMovementOrigin.SALE,
          originContext: 'inventory.sale',
          originRefId: null,
          adjustmentReason: null,
          notes: null,
          actorUserId: null,
          isReversal: false,
          createdAt: '2026-07-02T10:00:00.000Z',
          lines: [
            {
              id: 'line-out-001',
              itemId: 'item-001',
              itemName: 'Cable',
              itemSku: 'CAB-01',
              locationId: 'loc-001',
              locationName: 'Central',
              lotId: null,
              lotNumber: null,
              serializedAssetId: null,
              quantity: '-2.00',
              unitCost: '116500.00',
            },
          ],
        },
      ],
      total: 1,
      page: 1,
      limit: 20,
    });

    render(<StockKardexPanel />);

    await waitFor(() => {
      expect(within(kardexTable()).getByText('MOV-000042')).toBeInTheDocument();
    });

    await user.click(within(kardexTable()).getByLabelText('Expandir líneas'));

    const expectedCost = formatInventoryCostOrNone('116500.00');
    expect(
      within(kardexTable()).getByText((_, element) => {
        if (element?.tagName !== 'LI') {
          return false;
        }
        const text = element.textContent ?? '';
        return text.includes(INVENTORY_UNIT_COST_LABEL) && text.includes(expectedCost);
      }),
    ).toBeInTheDocument();
  });
});

describe('StockKardexPanel · filtro de bodega al volver (B4)', () => {
  it('nombra la bodega que ya viene filtrada en la URL', async () => {
    jest.clearAllMocks();
    searchParamsMock = new URLSearchParams('kardex.locationId=loc-1');
    listMovementsMock.mockResolvedValue({ data: [], total: 0, page: 1, limit: 20 });
    (inventoryApi.listLocations as jest.Mock).mockResolvedValue({
      data: [{ id: 'loc-1', name: 'Bodega central' }],
      meta: { nextCursor: null, total: 1 },
    });

    render(<StockKardexPanel />);

    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: 'Bodega' })).toHaveValue('Bodega central'),
    );
  });
});

describe('StockKardexPanel · sin permiso de costos', () => {
  it('las líneas no muestran costo unitario', async () => {
    setCanReadCosts(false);
    searchParamsMock = new URLSearchParams();
    listMovementsMock.mockResolvedValue({
      data: [
        {
          ...movementFixture('mov-cost', 'MOV-000050'),
          lines: [
            {
              id: 'line-cost',
              itemId: 'item-001',
              itemSku: 'CAB-01',
              locationId: 'loc-001',
              locationName: 'Central',
              lotId: null,
              lotNumber: null,
              serializedAssetId: null,
              quantity: '5.00',
              unitCost: '116500.00',
            },
          ],
        },
      ],
      total: 1,
      page: 1,
      limit: 20,
    });

    render(<StockKardexPanel />);
    await waitFor(() => {
      expect(within(kardexTable()).getByText('MOV-000050')).toBeInTheDocument();
    });
    await userEvent.setup().click(within(kardexTable()).getByLabelText('Expandir líneas'));

    expect(within(kardexTable()).getByRole('listitem').textContent).toMatch(/Central · 5$/);
    expect(screen.queryByText(new RegExp(INVENTORY_UNIT_COST_LABEL))).not.toBeInTheDocument();
  });
});

describe('StockKardexPanel · filtro por equipo', () => {
  const initialFilters = { serializedAssetId: 'asset-1' };

  beforeEach(() => {
    jest.clearAllMocks();
    searchParamsMock = new URLSearchParams('serializedAssetId=asset-1');
    replaceMock.mockImplementation((href: string) => {
      searchParamsMock = new URLSearchParams(String(href).split('?')[1] ?? '');
    });
    listMovementsMock.mockResolvedValue({ data: [], total: 0, page: 1, limit: 20 });
    jest
      .spyOn(inventoryApi, 'getAsset')
      .mockResolvedValue({ id: 'asset-1', serialNumber: 'SN-0001' } as never);
  });

  it('lo conserva al volver a leer y al cambiar otro filtro, y lo muestra', async () => {
    const view = render(<StockKardexPanel initialFilters={initialFilters} />);
    expect(await screen.findByText('Equipo: SN-0001')).toBeInTheDocument();

    view.rerender(<StockKardexPanel initialFilters={initialFilters} />);
    fireEvent.change(screen.getByLabelText('Desde'), { target: { value: '2026-07-01' } });
    view.rerender(<StockKardexPanel initialFilters={initialFilters} />);

    await waitFor(() =>
      expect(listMovementsMock).toHaveBeenLastCalledWith(
        expect.objectContaining({ serializedAssetId: 'asset-1', dateFrom: '2026-07-01' }),
      ),
    );
  });

  it.each(['Quitar filtro: Equipo: SN-0001', 'Limpiar filtros'])(
    '«%s» pide quitarlo de la dirección',
    async (name) => {
      const user = userEvent.setup();
      const onRemoveAsset = jest.fn();
      render(<StockKardexPanel initialFilters={initialFilters} onRemoveAsset={onRemoveAsset} />);
      await screen.findByText('Equipo: SN-0001');

      await user.click(screen.getByRole('button', { name }));

      expect(onRemoveAsset).toHaveBeenCalledWith(name === 'Limpiar filtros');
    },
  );
});

describe('StockKardexPanel · baja de un equipo en tránsito', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    searchParamsMock = new URLSearchParams();
  });

  it('dice que la línea en cero no cambia el saldo', async () => {
    listMovementsMock.mockResolvedValue({
      data: [
        {
          ...movementFixture('mov-9', 'MOV-000009', StockMovementOrigin.WRITE_OFF),
          lines: [
            {
              id: 'line-9',
              itemId: 'item-1',
              itemSku: 'ONT-01',
              locationId: 'loc-1',
              locationName: 'Central',
              lotNumber: null,
              serializedAssetId: 'asset-1',
              quantity: '0.00',
              unitCost: null,
            },
          ],
        },
      ],
      total: 1,
      page: 1,
      limit: 20,
    });
    const user = userEvent.setup();
    render(<StockKardexPanel />);

    await screen.findByRole('table', { name: 'Movimientos de inventario' });
    await user.click(within(kardexTable()).getByRole('button', { name: 'Expandir líneas' }));

    expect(within(kardexTable()).getByText(/ONT-01 · Central/)).toHaveTextContent(
      'Sin cambio de saldo',
    );
  });
});

describe('StockKardexPanel · columna «Razón»', () => {
  const withNotes = (notes: string | null, origin = StockMovementOrigin.INTERNAL_CONSUMPTION) => ({
    data: [{ ...movementFixture('mov-010', 'MOV-000010', origin), notes }],
    total: 1,
    page: 1,
    limit: 20,
  });

  async function reasonCell() {
    render(<StockKardexPanel />);
    const number = await waitFor(() => within(kardexTable()).getByText('MOV-000010'));
    return number.closest('tr')!.querySelectorAll('td')[3]!;
  }

  it.each([
    ['Reposición de oficina', 'Reposición de oficina'],
    ['Reposición de oficina | ACTA', 'Reposición de oficina'],
    ['ACTA | Entregado en recepción', 'Entregado en recepción'],
    ['ACTA', '—'],
    ['Acta: ACTA | Sin novedad', 'Sin novedad'],
    ['Acta: AC-2026-01', 'Acta: AC-2026-01'],
  ])('notas «%s» se leen «%s»', async (notes, shown) => {
    listMovementsMock.mockResolvedValue(withNotes(notes));
    expect(await reasonCell()).toHaveTextContent(shown, { normalizeWhitespace: true });
    expect((await screen.findAllByText(shown)).length).toBeGreaterThan(0);
  });

  it('no muestra el texto interno de los movimientos de una orden de trabajo', async () => {
    listMovementsMock.mockResolvedValue(
      withNotes('Movimiento originado desde OT (INSTALL).', StockMovementOrigin.EXECUTION_ORDER),
    );
    expect(await reasonCell()).toHaveTextContent('—');
  });
});
