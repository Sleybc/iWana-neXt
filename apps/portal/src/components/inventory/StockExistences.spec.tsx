import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentProps } from 'react';
import type { StockOverviewRecord } from '@iwana/shared';
import { StockExistences } from './StockExistences';

const WAREHOUSE_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

let search = new URLSearchParams();
const pushMock = jest.fn();
const replaceMock = jest.fn();

jest.mock('next/navigation', () => ({
  useRouter: (() => {
    let router: Record<string, unknown> | undefined;
    return () => (router ??= { push: pushMock, replace: replaceMock });
  })(),
  usePathname: () => '/dashboard/inventory',
  useSearchParams: () => search,
}));

const stockOverviewMock = jest.fn();
const stockBreakdownMock = jest.fn();

jest.mock('@/lib/api-client', () => ({
  inventoryApi: {
    stockOverview: (params: unknown) => stockOverviewMock(params),
    stockBreakdown: (id: string) => stockBreakdownMock(id),
  },
}));

function row(overrides: Partial<StockOverviewRecord> = {}): StockOverviewRecord {
  return {
    id: 'item-1',
    sku: 'CAB-01',
    name: 'Cable UTP',
    category: { id: 'cat-1', name: 'Cableado' },
    controlMode: 'QUANTITY',
    unitOfMeasure: 'METER',
    onHand: '12.00',
    reserved: '0.00',
    available: '12.00',
    unavailable: '0.00',
    locationOnHand: null,
    minimumStock: '5.00',
    reorderPoint: '10.00',
    level: 'ok',
    ...overrides,
  };
}

function response(data: StockOverviewRecord[], total = data.length) {
  return {
    data,
    meta: { total },
    levelCounts: { all: total, belowMinimum: 2, belowReorder: 1, ok: 4 },
  };
}

function props(overrides: Partial<ComponentProps<typeof StockExistences>> = {}) {
  return {
    locations: [],
    indicators: null,
    refreshKey: 0,
    canManage: true,
    canAdjust: true,
    canRequestPurchase: true,
    onTransfer: jest.fn(),
    onViewDetail: jest.fn(),
    onViewMovements: jest.fn(),
    onAdjust: jest.fn(),
    onRequestPurchase: jest.fn(),
    onOpenAsset: jest.fn(),
    ...overrides,
  };
}

const table = () => screen.findByRole('table', { name: 'Existencias por producto' });

describe('StockExistences', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    search = new URLSearchParams('tab=stock');
    stockOverviewMock.mockResolvedValue(response([row()]));
  });

  it('sin control de inventario no muestra nivel ni reposición', async () => {
    stockOverviewMock.mockResolvedValue(response([row({ inventoryControlled: false })]));
    render(<StockExistences {...props()} />);
    const stock = await table();

    expect(within(stock).getByText('Sin control de inventario')).toBeInTheDocument();
    expect(within(stock).queryByRole('img')).not.toBeInTheDocument();
    expect(within(stock).queryByText(/reposición|mínimo|En nivel/i)).not.toBeInTheDocument();
  });

  it('sin filtros no envía parámetros vacíos', async () => {
    render(<StockExistences {...props()} />);
    await table();

    expect(stockOverviewMock).toHaveBeenCalledWith({ page: 1, limit: expect.any(Number) });
  });

  it('descarta de la URL los valores que la API rechazaría', async () => {
    search = new URLSearchParams(
      'tab=stock&stock.level=otro&stock.location=loc-x&stock.search=%20%20&stock.sortBy=precio&stock.sortDir=asc',
    );
    render(<StockExistences {...props()} />);
    await table();

    expect(stockOverviewMock).toHaveBeenCalledWith({ page: 1, limit: expect.any(Number) });
  });

  it('lee filtros, orden y página de la URL y muestra los conteos por nivel', async () => {
    search = new URLSearchParams(
      `tab=stock&stock.level=ok&stock.location=${WAREHOUSE_ID}&stock.search=cable&stock.sortBy=name&stock.sortDir=desc`,
    );
    stockOverviewMock.mockResolvedValue(
      response([row({ locationOnHand: '3.00', reserved: '2.00' })]),
    );
    render(<StockExistences {...props()} />);

    const rows = within(await table());
    expect(stockOverviewMock).toHaveBeenCalledWith(
      expect.objectContaining({
        search: 'cable',
        level: 'ok',
        stockLocationId: WAREHOUSE_ID,
        sortBy: 'name',
        sortDir: 'desc',
      }),
    );
    expect(rows.getByText('· de 12 en total')).toBeInTheDocument();
    // Con ubicación activa, disponible y comprometido se anuncian como del total.
    expect(rows.getByText('12 disponibles ·').parentElement).toHaveTextContent(
      'En total: 12 disponibles · 2 reservadas',
    );
    expect(screen.getByRole('button', { name: 'Bajo mínimo, 2 productos' })).toBeInTheDocument();
  });

  it('dice el disponible junto a lo comprometido, en tabla y en móvil, con su número', async () => {
    stockOverviewMock.mockResolvedValue(
      response([
        row({ onHand: '21.00', reserved: '3.00', available: '18.00' }),
        row({
          id: 'item-2',
          name: 'Conector',
          onHand: '2.00',
          reserved: '1.00',
          available: '1.00',
        }),
        row({ id: 'item-3', name: 'Splitter' }),
      ]),
    );
    render(<StockExistences {...props()} />);
    const rows = within(await table());
    const mobile = within(screen.getByRole('list', { name: 'Existencias por producto' }));

    for (const view of [rows, mobile]) {
      expect(view.getByText('18 disponibles ·')).toBeInTheDocument();
      expect(view.getByText('3 reservadas')).toBeInTheDocument();
      expect(view.getByText('1 disponible ·')).toBeInTheDocument();
      expect(view.getByText('1 reservada')).toBeInTheDocument();
      // Sin nada comprometido ni inutilizable no se repite la existencia.
      expect(view.queryByText('12 disponibles ·')).not.toBeInTheDocument();
      expect(view.queryByText(/En total/)).not.toBeInTheDocument();
    }
  });

  it('no corta el nombre del producto: parte de línea y se lee completo', async () => {
    const name = 'Tornillo galvanizado autoperforante de media pulgada';
    stockOverviewMock.mockResolvedValue(response([row({ name })]));
    render(<StockExistences {...props()} />);

    const cell = within(await table()).getByText(name);
    expect(cell).not.toHaveClass('truncate');
    expect(cell).toHaveClass('whitespace-normal', 'break-words');
  });

  it('suma lo no disponible solo cuando lo hay y deja trasladarlo', async () => {
    stockOverviewMock.mockResolvedValue(
      response([
        row({
          onHand: '10.00',
          reserved: '2.00',
          available: '5.00',
          unavailable: '3.00',
        }),
        row({
          id: 'item-2',
          name: 'ONU instalada',
          onHand: '1.00',
          available: '0.00',
          unavailable: '1.00',
          level: 'out',
        }),
        row({ id: 'item-3', name: 'Agotado', onHand: '0.00', available: '0.00', level: 'out' }),
      ]),
    );
    render(<StockExistences {...props()} />);
    const rows = within(await table());

    expect(rows.getByText('3 no disponibles').parentElement).toHaveTextContent(
      '5 disponibles · 2 reservadas · 3 no disponibles',
    );
    expect(rows.getByText('1 no disponible').parentElement).toHaveTextContent(
      '0 disponibles · 1 no disponible',
    );
    expect(rows.queryByText(/0 reservada/)).not.toBeInTheDocument();
    expect(rows.getByRole('button', { name: 'Trasladar ONU instalada' })).toBeEnabled();
    expect(rows.getByRole('button', { name: 'Trasladar Agotado' })).toBeDisabled();
  });

  it('el enlace antiguo custody=mobile pide lo que está con técnicos', async () => {
    search = new URLSearchParams('tab=stock&custody=mobile');
    render(<StockExistences {...props()} />);
    await table();

    expect(stockOverviewMock).toHaveBeenCalledWith(expect.objectContaining({ custody: true }));
  });

  it('descarta la respuesta tardía de un filtro anterior', async () => {
    const pending: Array<(value: unknown) => void> = [];
    stockOverviewMock.mockImplementation(() => new Promise((resolve) => pending.push(resolve)));
    const base = props();
    search = new URLSearchParams('tab=stock&stock.search=a');
    const view = render(<StockExistences {...base} />);
    search = new URLSearchParams('tab=stock&stock.search=ab');
    view.rerender(<StockExistences {...base} />);

    await act(async () => pending[1]!(response([row({ name: 'Resultado vigente' })])));
    await act(async () => pending[0]!(response([row({ name: 'Resultado viejo' })])));

    expect(within(await table()).getByText('Resultado vigente')).toBeInTheDocument();
    expect(screen.queryByText('Resultado viejo')).not.toBeInTheDocument();
  });

  it('ofrece las acciones según los permisos', async () => {
    const user = userEvent.setup();
    stockOverviewMock.mockResolvedValue(response([row({ level: 'below-minimum' })]));
    render(
      <StockExistences
        {...props({ canManage: false, canAdjust: false, canRequestPurchase: false })}
      />,
    );
    const rows = within(await table());

    expect(rows.queryByRole('button', { name: 'Trasladar Cable UTP' })).not.toBeInTheDocument();
    await user.click(rows.getByRole('button', { name: 'Más acciones de Cable UTP' }));
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
      'Ver detalle',
      'Ver movimientos',
    ]);
  });

  it('con permisos ofrece trasladar, ajustar y pedir reposición', async () => {
    const user = userEvent.setup();
    const onTransfer = jest.fn();
    stockOverviewMock.mockResolvedValue(response([row({ level: 'below-minimum' })]));
    render(<StockExistences {...props({ onTransfer })} />);
    const rows = within(await table());

    await user.click(rows.getByRole('button', { name: 'Trasladar Cable UTP' }));
    expect(onTransfer).toHaveBeenCalledWith(expect.objectContaining({ id: 'item-1' }));
    await user.click(rows.getByRole('button', { name: 'Más acciones de Cable UTP' }));
    expect(screen.getByRole('menuitem', { name: 'Ajustar' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Pedir reposición' })).toBeInTheDocument();
  });

  it('el aviso de stock bajo aplica el filtro', async () => {
    render(
      <StockExistences
        {...props({
          indicators: {
            products: 9,
            productsWithStock: 7,
            belowMinimum: 3,
            outOfStock: 1,
            serializedInWarehouses: 0,
            serializedWithTechnicians: 0,
          },
        })}
      />,
    );
    await table();

    expect(screen.getAllByRole('status')[0]).toHaveTextContent('3 productos bajo mínimo');
    expect(screen.getAllByRole('status')[0]).toHaveTextContent(
      'Uno de ellos no tiene unidades disponibles.',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Ver para reponer' }));
    expect(replaceMock).toHaveBeenCalledWith(
      expect.stringContaining('stock.level=below-minimum'),
      expect.anything(),
    );
  });

  it('un desglose que falla lo dice y permite reintentar', async () => {
    stockBreakdownMock.mockRejectedValue(new Error('x'));
    render(<StockExistences {...props()} />);
    const toggle = within(await table()).getByRole('button', { name: 'Desglose de Cable UTP' });

    fireEvent.click(toggle);

    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(await screen.findByText('No fue posible cargar el desglose.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(stockBreakdownMock).toHaveBeenCalledTimes(2);
  });

  it('distingue la falta de resultados del inventario vacío', async () => {
    stockOverviewMock.mockResolvedValue(response([]));
    const view = render(<StockExistences {...props()} />);
    expect(await screen.findByText('Aún no hay productos en el inventario')).toBeInTheDocument();
    view.unmount();

    search = new URLSearchParams('tab=stock&stock.search=zzz');
    render(<StockExistences {...props()} />);
    expect(await screen.findByText('No se encontraron productos')).toBeInTheDocument();
  });
});
