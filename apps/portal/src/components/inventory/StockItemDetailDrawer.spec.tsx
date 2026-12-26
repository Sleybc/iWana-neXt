import { randomUUID } from 'node:crypto';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useHasOpenLayer } from '@iwana/ui';
import {
  InventoryItemCategory,
  InventoryItemKind,
  InventoryItemStatus,
  InventoryTrackingMode,
  StockBalanceCondition,
  StockLocationType,
} from '@iwana/shared';
import { ApiError, inventoryApi, type InventoryItemRecord } from '@/lib/api-client';
import { StockItemDetailDrawer } from './StockItemDetailDrawer';
import {
  formatInventoryCostOrNone,
  INVENTORY_AVERAGE_COST_LABEL,
  INVENTORY_LAST_PURCHASE_COST_LABEL,
  INVENTORY_NO_COST_LABEL,
} from './inventory-labels';
import { setCanReadCosts } from './inventory-costs.test-double';

jest.mock('@/components/access-control/permissions-context', () =>
  require('./inventory-costs.test-double').permissionsContextDouble(),
);

afterEach(() => setCanReadCosts(true));

jest.mock('@/lib/api-client', () => {
  const actual = jest.requireActual('@/lib/api-client');
  return {
    ...actual,
    inventoryApi: {
      ...actual.inventoryApi,
      listMovements: jest.fn(),
      stockBreakdown: jest.fn(),
      listBalances: jest.fn(),
      refurbishMaterial: jest.fn(),
    },
  };
});

const listMovementsMock = inventoryApi.listMovements as jest.Mock;
const stockBreakdownMock = inventoryApi.stockBreakdown as jest.Mock;
const listBalancesMock = inventoryApi.listBalances as jest.Mock;
const refurbishMock = inventoryApi.refurbishMaterial as jest.Mock;

beforeEach(() => {
  listBalancesMock.mockResolvedValue({ data: [], meta: { nextCursor: null, total: 0 } });
});

const item: InventoryItemRecord = {
  id: 'item-1',
  tenantId: 'tenant-1',
  sku: 'ONT-001',
  name: 'ONT WiFi 6',
  description: null,
  brand: 'FiberCo',
  model: 'X6',
  itemKind: InventoryItemKind.STOCK,
  category: InventoryItemCategory.CPE,
  categoryId: 'cat-cpe',
  categoryName: 'CPE',
  categoryCode: 'CPE',
  trackingMode: InventoryTrackingMode.CONSUMABLE,
  unitOfMeasure: 'unidad',
  baseCost: '120000',
  minimumStock: '2',
  purchasable: true,
  inventoryControlled: true,
  assetControlled: false,
  preferredSupplierRefId: null,
  supplierSku: null,
  purchaseUnitOfMeasure: null,
  purchaseToBaseUomFactor: null,
  standardCost: '118000',
  lastPurchaseCost: '115000',
  averageCost: '116500',
  reorderPoint: '5',
  targetStock: '20',
  minimumOrderQty: null,
  orderMultiple: null,
  leadTimeDays: null,
  usefulLifeMonths: null,
  commercialReferenceId: null,
  status: InventoryItemStatus.ACTIVE,
  barcode: null,
  barcodeType: null,
  createdAt: '2026-06-25T12:00:00.000Z',
  updatedAt: '2026-06-25T12:00:00.000Z',
};

describe('StockItemDetailDrawer · costos F4 / G6 P2', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    listMovementsMock.mockResolvedValue({ data: [], total: 0, page: 1, limit: 10 });
    stockBreakdownMock.mockResolvedValue({
      itemId: 'item-1',
      onHand: '0.00',
      reserved: '0.00',
      available: '0.00',
      locations: [],
    });
  });

  it('usa meta-tiles de catálogo (surface-soft + eyebrow-muted) para costos', async () => {
    render(<StockItemDetailDrawer open item={item} onClose={jest.fn()} />);

    await waitFor(() => {
      expect(screen.getByText(INVENTORY_AVERAGE_COST_LABEL)).toBeInTheDocument();
    });

    const averageLabel = screen.getByText(INVENTORY_AVERAGE_COST_LABEL);
    const averageTile = averageLabel.closest('div');
    expect(averageTile).toHaveClass(
      'rounded-2xl',
      'bg-iwana-surface-soft',
      'dark:bg-dark-surface-3',
    );
    expect(averageLabel).toHaveClass('portal-eyebrow-muted');
    expect(
      screen.getByText(
        (_, element) => element?.textContent === formatInventoryCostOrNone('116500'),
      ),
    ).toBeInTheDocument();
    expect(screen.getByText(INVENTORY_LAST_PURCHASE_COST_LABEL)).toBeInTheDocument();
  });

  it('muestra Sin costo cuando averageCost y lastPurchaseCost están vacíos', async () => {
    render(
      <StockItemDetailDrawer
        open
        item={{ ...item, averageCost: '0', lastPurchaseCost: null }}
        onClose={jest.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getAllByText(INVENTORY_NO_COST_LABEL).length).toBeGreaterThanOrEqual(2);
    });
  });

  it('abrir registra la capa modal y desmontar con el panel abierto la libera: el shell no queda inerte (§3.16, req. 4)', async () => {
    function LayerProbe() {
      return (
        <output aria-label="Capas abiertas">{useHasOpenLayer() ? 'abierta' : 'ninguna'}</output>
      );
    }
    const drawer = <StockItemDetailDrawer open item={item} onClose={jest.fn()} />;

    const { rerender } = render(
      <>
        <LayerProbe />
        {drawer}
      </>,
    );

    await waitFor(() =>
      expect(screen.getByLabelText('Capas abiertas')).toHaveTextContent('abierta'),
    );

    // Navegar fuera con el panel abierto desmonta la capa sin pasar por el cierre.
    rerender(<LayerProbe />);

    await waitFor(() =>
      expect(screen.getByLabelText('Capas abiertas')).toHaveTextContent('ninguna'),
    );
  });

  it('velo y panel comparten la capa z-modal, por encima del chrome (ADR-075)', async () => {
    const onClose = jest.fn();
    render(<StockItemDetailDrawer open item={item} onClose={onClose} />);

    // El velo NO es un `<button>`: es hermano del panel `aria-modal`, fuera de
    // su subárbol, y toda AT que honre `aria-modal` lo omite. Se localiza por
    // `data-portal-veil`, el marcador que declara `ModalLayer`. La consulta
    // sale de `document.body` porque la capa está portalada: preguntarle al
    // contenedor de render devolvería siempre vacío y el aserto sería vacuo.
    const velo = document.body.querySelector<HTMLElement>('[data-portal-veil]');
    expect(velo).not.toBeNull();
    expect(velo?.tagName).toBe('DIV');
    expect(velo).toHaveAttribute('aria-hidden', 'true');
    // El velo vive DENTRO de la capa del drawer: `--z-shell-raised` (200) no
    // puede cubrir el Sidebar, que ocupa `--z-shell-panel` (300).
    expect(velo).toHaveClass('absolute');
    expect(velo).not.toHaveClass('z-(--z-shell-raised)');
    expect(velo?.parentElement).toHaveClass('z-(--z-modal)');
    // Una sola clase para los dos temas: el token se redefine bajo `.dark`, así
    // que no hay variante `dark:` que olvidar.
    expect(velo).toHaveClass('bg-(--color-veil)');
    expect(velo?.className).not.toMatch(/dark:bg-black/);
    // El velo desenfoca el chrome que queda debajo (sidebar, header y subnav).
    expect(velo).toHaveClass('backdrop-blur-sm');

    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog).toHaveClass('relative');
    expect(dialog.parentElement).toHaveClass('z-(--z-modal)');

    // Cierra en `mousedown`, no en `click`.
    fireEvent.mouseDown(velo as HTMLElement);
    expect(onClose).toHaveBeenCalledTimes(1);

    // Flush del fetch del kardex para que la resolución de `listMovements`
    // quede dentro de act() y no genere actualizaciones fuera de act.
    await waitFor(() => {
      expect(screen.getByText('Sin movimientos')).toBeInTheDocument();
    });
  });
});

describe('StockItemDetailDrawer · existencias del desglose', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    listMovementsMock.mockResolvedValue({ data: [], total: 0, page: 1, limit: 10 });
  });

  it('muestra las ubicaciones que devuelve el desglose, con lo comprometido', async () => {
    stockBreakdownMock.mockResolvedValue({
      itemId: 'item-1',
      onHand: '12.00',
      reserved: '2.00',
      available: '10.00',
      locations: [
        {
          id: 'loc-1',
          code: 'BOD-01',
          name: 'Bodega principal',
          type: StockLocationType.MAIN_WAREHOUSE,
          group: 'warehouse',
          responsibleRefId: null,
          onHand: '12.00',
          reserved: '2.00',
          available: '10.00',
        },
      ],
    });

    render(<StockItemDetailDrawer open item={item} onClose={jest.fn()} />);

    expect(await screen.findByText('Bodega principal')).toBeInTheDocument();
    // Lo comprometido se dice en la ubicación y en el total, junto a su disponible.
    expect(screen.getAllByText('2 reservadas')).toHaveLength(2);
    expect(stockBreakdownMock).toHaveBeenCalledWith('item-1');
  });

  it('si el desglose falla lo dice y permite reintentar, sin cifras inventadas', async () => {
    stockBreakdownMock.mockRejectedValue(new Error('fallo'));

    render(<StockItemDetailDrawer open item={item} onClose={jest.fn()} />);

    expect(
      await screen.findByText('No fue posible cargar las existencias del producto.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reintentar' })).toBeInTheDocument();
    expect(screen.queryByText('Total')).not.toBeInTheDocument();
  });
});

describe('StockItemDetailDrawer · página y saldos por lote (B3, B9)', () => {
  const location = (id: string, name: string) => ({
    id,
    code: id,
    name,
    type: StockLocationType.MAIN_WAREHOUSE,
    group: 'warehouse',
    responsibleRefId: null,
    onHand: '8.00',
    reserved: '0.00',
    available: '8.00',
    unavailable: '0.00',
  });
  const balance = (id: string, overrides: Record<string, unknown>) => ({
    id,
    itemId: 'item-1',
    locationId: 'loc-1',
    lotId: null,
    condition: 'NEW',
    quantityOnHand: '0.00',
    quantityReserved: '0.00',
    ...overrides,
  });

  beforeEach(() => {
    jest.clearAllMocks();
    listMovementsMock.mockResolvedValue({ data: [], total: 30, page: 1, limit: 10 });
    stockBreakdownMock.mockImplementation(async (itemId: string) => ({
      itemId,
      onHand: '8.00',
      reserved: '2.00',
      available: '6.00',
      unavailable: '0.00',
      locations: [location('loc-1', 'Central')],
    }));
    listBalancesMock.mockResolvedValue({ data: [], meta: { nextCursor: null, total: 0 } });
  });

  it('otro producto empieza en la primera página de su kardex', async () => {
    const { rerender } = render(<StockItemDetailDrawer open item={item} onClose={jest.fn()} />);
    await screen.findByText('Página 1 de 3');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Siguiente' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Siguiente' }));
    await screen.findByText('Página 2 de 3');

    rerender(<StockItemDetailDrawer open={false} item={null} onClose={jest.fn()} />);
    rerender(<StockItemDetailDrawer open item={{ ...item, id: 'item-2' }} onClose={jest.fn()} />);

    expect(await screen.findByText('Página 1 de 3')).toBeInTheDocument();
    expect(listMovementsMock).not.toHaveBeenCalledWith({
      itemId: 'item-2',
      page: 2,
      limit: 10,
    });
  });

  it('muestra los saldos por bodega, lote y condición (RF-08)', async () => {
    listBalancesMock.mockResolvedValue({
      data: [
        balance('b1', { lotId: 'lot-1', lotNumber: 'L-001', quantityOnHand: '5.00' }),
        balance('b2', {
          condition: 'DAMAGED',
          quantityOnHand: '3.00',
          quantityReserved: '2.00',
        }),
        balance('b3', {}),
      ],
      meta: { nextCursor: null, total: 3 },
    });
    render(<StockItemDetailDrawer open item={item} onClose={jest.fn()} />);

    const table = await screen.findByRole('table', {
      name: 'Saldos por ubicación, lote y condición',
    });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows.map((row) => row.textContent)).toEqual([
      'CentralL-001Nuevo50',
      'CentralSin loteDañado32',
    ]);
    expect(listBalancesMock).toHaveBeenCalledWith(expect.objectContaining({ itemId: 'item-1' }));
  });

  it('si los saldos fallan lo dice y deja reintentar', async () => {
    listBalancesMock.mockRejectedValueOnce(new Error('caída'));
    render(<StockItemDetailDrawer open item={item} onClose={jest.fn()} />);

    expect(
      await screen.findByText('No fue posible cargar los saldos por lote y condición.'),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByText('No hay saldos por lote y condición.')).toBeInTheDocument();
  });
});

describe('StockItemDetailDrawer · sin permiso de costos', () => {
  it('no muestra la sección de costos ni el costo de los movimientos', async () => {
    setCanReadCosts(false);
    listMovementsMock.mockResolvedValue({
      data: [
        {
          id: 'mov-1',
          movementNumber: 'MOV-000001',
          origin: 'sale',
          createdAt: '2026-07-02T10:00:00.000Z',
          lines: [{ id: 'line-1', itemSku: 'ONT-001', unitCost: '116500' }],
        },
      ],
      total: 1,
      page: 1,
      limit: 10,
    });
    stockBreakdownMock.mockResolvedValue({
      itemId: 'item-1',
      onHand: '0.00',
      reserved: '0.00',
      available: '0.00',
      locations: [],
    });

    render(<StockItemDetailDrawer open item={item} onClose={jest.fn()} />);

    expect(await screen.findByText('MOV-000001')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Costos' })).not.toBeInTheDocument();
    expect(screen.queryByText(INVENTORY_AVERAGE_COST_LABEL)).not.toBeInTheDocument();
    expect(screen.queryByText(INVENTORY_LAST_PURCHASE_COST_LABEL)).not.toBeInTheDocument();
    expect(screen.queryByText(/Costo unitario|\$/)).not.toBeInTheDocument();
  });
});

describe('StockItemDetailDrawer · material dañado', () => {
  // jsdom no trae `crypto.randomUUID`.
  const originalUuid = Object.getOwnPropertyDescriptor(globalThis.crypto, 'randomUUID');
  beforeAll(() => {
    Object.defineProperty(globalThis.crypto, 'randomUUID', {
      configurable: true,
      value: randomUUID,
    });
  });
  afterAll(() => {
    if (originalUuid) Object.defineProperty(globalThis.crypto, 'randomUUID', originalUuid);
    else delete (globalThis.crypto as { randomUUID?: unknown }).randomUUID;
  });

  const location = {
    id: 'loc-1',
    code: 'BOD-01',
    name: 'Bodega principal',
    type: StockLocationType.MAIN_WAREHOUSE,
    group: 'warehouse',
    responsibleRefId: null,
    onHand: '12.00',
    reserved: '0.00',
    available: '9.00',
  };
  const balance = (id: string, onHand: string, reserved: string, lotId: string | null = null) => ({
    id,
    itemId: 'item-1',
    locationId: 'loc-1',
    lotId,
    condition: StockBalanceCondition.DAMAGED,
    quantityOnHand: onHand,
    quantityReserved: reserved,
  });
  const balancesOf = (rows: unknown[]) => ({ data: rows, meta: { nextCursor: null, total: 0 } });
  const openButton = () =>
    screen.findByRole('button', { name: 'Pasar a reacondicionado en Bodega principal' });

  beforeEach(() => {
    jest.clearAllMocks();
    listMovementsMock.mockResolvedValue({ data: [], total: 0, page: 1, limit: 10 });
    stockBreakdownMock.mockResolvedValue({
      itemId: 'item-1',
      onHand: '12.00',
      reserved: '1.00',
      available: '9.00',
      locations: [location],
    });
    listBalancesMock.mockResolvedValue(
      balancesOf([balance('b1', '2.00', '1.00', 'lot-a'), balance('b2', '3.00', '0.00', 'lot-b')]),
    );
    refurbishMock.mockResolvedValue({ movement: { movementNumber: 'MOV-0009' }, lines: [] });
  });

  async function openDialog(onStockChanged = jest.fn()) {
    const user = userEvent.setup();
    render(
      <StockItemDetailDrawer
        open
        item={item}
        canManage
        onClose={jest.fn()}
        onStockChanged={onStockChanged}
      />,
    );
    await user.click(await openButton());
    const dialog = screen.getByRole('dialog', { name: 'Pasar a reacondicionado' });
    const quantity = within(dialog).getByRole('spinbutton', { name: /Cantidad/ });
    const reason = within(dialog).getByRole('textbox', { name: /Motivo/ });
    const submit = within(dialog).getByRole('button', { name: 'Pasar a reacondicionado' });
    return { user, dialog, quantity, reason, submit };
  }

  it('dice cuánto hay dañado y dónde, sumando los lotes', async () => {
    render(<StockItemDetailDrawer open item={item} onClose={jest.fn()} />);

    const section = await screen.findByRole('region', { name: 'Material dañado' });
    expect(within(section).getByText('Bodega principal')).toBeInTheDocument();
    expect(within(section).getByText('5 dañadas · 1 reservada')).toBeInTheDocument();
    expect(within(section).queryByRole('button')).not.toBeInTheDocument();
  });

  it('sin saldo dañado no muestra la sección', async () => {
    listBalancesMock.mockResolvedValue(balancesOf([]));
    render(<StockItemDetailDrawer open item={item} canManage onClose={jest.fn()} />);

    expect(await screen.findByText('No hay saldos por lote y condición.')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Material dañado' })).not.toBeInTheDocument();
  });

  it('un producto con serial se repara desde la ficha del equipo, no aquí', async () => {
    render(
      <StockItemDetailDrawer
        open
        item={{ ...item, trackingMode: InventoryTrackingMode.SERIALIZED }}
        canManage
        onClose={jest.fn()}
      />,
    );

    await screen.findByRole('table');
    expect(screen.queryByRole('region', { name: 'Material dañado' })).not.toBeInTheDocument();
  });

  it('no deja superar lo dañado sin reservar ni confirmar sin motivo', async () => {
    const { user, quantity, reason, submit } = await openDialog();

    expect(screen.getByText(/^Máximo 4 \S+: lo dañado sin reservar\.$/)).toBeInTheDocument();
    expect(submit).toBeDisabled();
    await user.type(reason, 'Se reparó el conector');
    await user.clear(quantity);
    await user.type(quantity, '5');

    expect(screen.getByText('No puede superar 4, lo dañado sin reservar.')).toBeInTheDocument();
    expect(submit).toBeDisabled();
    expect(refurbishMock).not.toHaveBeenCalled();
  });

  it('registra el cambio, dice el resultado y vuelve a leer los datos', async () => {
    const onStockChanged = jest.fn();
    const { user, quantity, reason, submit } = await openDialog(onStockChanged);
    await user.clear(quantity);
    await user.type(quantity, '2.5');
    await user.type(reason, '  Se reparó el conector ');
    const reads = listBalancesMock.mock.calls.length;

    await user.click(submit);

    expect(refurbishMock).toHaveBeenCalledWith({
      itemId: 'item-1',
      locationId: 'loc-1',
      quantity: 2.5,
      reason: 'Se reparó el conector',
      idempotencyKey: expect.any(String),
    });
    expect(await screen.findByText(/MOV-0009/)).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Pasar a reacondicionado' })).toBeNull();
    await waitFor(() => expect(listBalancesMock.mock.calls.length).toBeGreaterThan(reads));
    expect(onStockChanged).toHaveBeenCalledWith('Material reacondicionado: MOV-0009');
  });

  it('repetir lo mismo conserva la clave; cambiarlo tras un 409 estrena otra', async () => {
    refurbishMock
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockRejectedValueOnce(new ApiError(409, 'CONFLICT', 'Este cambio ya se registró.'))
      .mockResolvedValue({ movement: { movementNumber: 'MOV-0010' }, lines: [] });
    const { user, reason, submit } = await openDialog();
    await user.type(reason, 'Limpieza');

    await user.click(submit);
    await screen.findByText('No fue posible pasarlo a reacondicionado');
    await user.click(submit);
    expect(await screen.findByText('Este cambio ya se registró.')).toBeInTheDocument();
    await user.type(reason, ' y prueba');
    await user.click(submit);

    await screen.findByText(/MOV-0010/);
    const [first, second, third] = refurbishMock.mock.calls.map(([dto]) => dto.idempotencyKey);
    expect(second).toBe(first);
    expect(third).not.toBe(first);
  });

  it('cerrar y reintentar lo mismo conserva la clave', async () => {
    refurbishMock.mockRejectedValue(new TypeError('Failed to fetch'));
    const { user, dialog, reason, submit } = await openDialog();
    await user.type(reason, 'Limpieza');
    await user.click(submit);
    await screen.findByText('No fue posible pasarlo a reacondicionado');
    await user.click(within(dialog).getByRole('button', { name: 'Cancelar' }));

    await user.click(await openButton());
    const again = screen.getByRole('dialog', { name: 'Pasar a reacondicionado' });
    await user.type(within(again).getByRole('textbox', { name: /Motivo/ }), 'Limpieza');
    await user.click(within(again).getByRole('button', { name: 'Pasar a reacondicionado' }));

    await waitFor(() => expect(refurbishMock).toHaveBeenCalledTimes(2));
    expect(refurbishMock.mock.calls[1]![0].idempotencyKey).toBe(
      refurbishMock.mock.calls[0]![0].idempotencyKey,
    );
  });

  it('si todo lo dañado está reservado lo explica y no deja pasarlo', async () => {
    listBalancesMock.mockResolvedValue(balancesOf([balance('b1', '2.00', '2.00')]));
    render(<StockItemDetailDrawer open item={item} canManage onClose={jest.fn()} />);

    expect(await openButton()).toBeDisabled();
    expect(
      screen.getByText('Todo está reservado en salidas. Edítalas o cancélalas primero.'),
    ).toBeInTheDocument();
  });

  it('el botón deshabilitado anuncia su motivo', async () => {
    listBalancesMock.mockResolvedValue(balancesOf([balance('b1', '2.00', '2.00')]));
    render(<StockItemDetailDrawer open item={item} canManage onClose={jest.fn()} />);

    expect(await openButton()).toHaveAccessibleDescription(
      'Todo está reservado en salidas. Edítalas o cancélalas primero.',
    );
  });
});

describe('StockItemDetailDrawer · costo de un movimiento con varios lotes', () => {
  it('no repite el mismo costo unitario por cada lote', async () => {
    listMovementsMock.mockResolvedValue({
      data: [
        {
          id: 'mov-1',
          movementNumber: 'MOV-000001',
          origin: 'sale',
          createdAt: '2026-07-02T10:00:00.000Z',
          lines: [
            { id: 'line-1', itemSku: 'ONT-001', unitCost: '1000' },
            { id: 'line-2', itemSku: 'ONT-001', unitCost: '1000' },
            { id: 'line-3', itemSku: 'ONT-001', unitCost: '2000' },
          ],
        },
      ],
      total: 1,
      page: 1,
      limit: 10,
    });
    stockBreakdownMock.mockResolvedValue({
      itemId: 'item-1',
      onHand: '0.00',
      reserved: '0.00',
      available: '0.00',
      locations: [],
    });

    render(<StockItemDetailDrawer open item={item} onClose={jest.fn()} />);

    await screen.findByText('MOV-000001');
    expect(screen.getAllByText(/Costo unitario:/)).toHaveLength(2);
  });
});
