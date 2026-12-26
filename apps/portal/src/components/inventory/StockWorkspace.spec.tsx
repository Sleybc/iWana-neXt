import { act, fireEvent, render, screen } from '@testing-library/react';
import { StockLocationStatus, StockLocationType } from '@iwana/shared';
import type { StockLocationRecord } from '@/lib/api-client';
import { StockWorkspace } from './StockWorkspace';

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

const inventoryApiMock = {
  getItem: jest.fn(),
  stockBreakdown: jest.fn(),
  listReplenishmentSuggestions: jest.fn(),
};

jest.mock('@/lib/api-client', () => {
  const actual = jest.requireActual('@/lib/api-client') as Record<string, unknown>;
  return {
    ...actual,
    inventoryApi: {
      getItem: (...args: unknown[]) => inventoryApiMock.getItem(...args),
      stockBreakdown: (...args: unknown[]) => inventoryApiMock.stockBreakdown(...args),
      listReplenishmentSuggestions: () => inventoryApiMock.listReplenishmentSuggestions(),
    },
  };
});

jest.mock('@/components/shared/company-zone', () => ({
  useOptionalCompanyTimeZone: () => 'America/Bogota',
}));

interface ExistencesProbe {
  onTransfer: (record: { id: string }) => void;
  onViewMovements: (itemId: string) => void;
  onRequestPurchase: (record: { id: string; name: string }) => void;
  onAdjust: (record: { id: string; name: string }) => void;
}
let existences: ExistencesProbe;
jest.mock('./StockExistences', () => ({
  StockExistences: (props: ExistencesProbe) => {
    existences = props;
    return <div>Lista de existencias</div>;
  },
}));

let returnCustody: (record: { locationId: string }) => void;
jest.mock('./StockCustodySection', () => ({
  StockCustodySection: (props: { onReturn: typeof returnCustody }) => {
    returnCustody = props.onReturn;
    return <div>Custodia</div>;
  },
}));

let transferRequest: unknown;
let onTransferred: (movementNumber: string, repeated: boolean) => void;
jest.mock('./StockTransfer', () => ({
  ...jest.requireActual('./StockTransfer'),
  StockTransfer: (props: { request: unknown; onTransferred: typeof onTransferred }) => {
    transferRequest = props.request;
    onTransferred = props.onTransferred;
    return <div>Formulario de traslado</div>;
  },
}));

jest.mock('./StockKardexPanel', () => ({
  StockKardexPanel: ({ onRemoveAsset }: { onRemoveAsset?: (clearFilters: boolean) => void }) => (
    <div>
      Panel kardex
      <button type="button" onClick={() => onRemoveAsset?.(false)}>
        Quitar equipo
      </button>
    </div>
  ),
}));
jest.mock('./StockReplenishmentPanel', () => ({
  buildComposerInitialValues: () => ({ title: 'Reposición' }),
  StockReplenishmentPanel: ({
    onGeneratePurchaseRequest,
  }: {
    onGeneratePurchaseRequest?: () => void;
  }) => (
    <div>
      <p>Panel reposición</p>
      {onGeneratePurchaseRequest ? <button type="button">Generar solicitud</button> : null}
    </div>
  ),
}));
let drawer: { onAdjust: (itemId: string) => void; item: { name: string } | null };
jest.mock('./StockItemDetailDrawer', () => ({
  StockItemDetailDrawer: (props: typeof drawer) => {
    drawer = props;
    return null;
  },
}));
let adjustment: {
  preselectedItemId?: string | null;
  preselectedItemLabel?: string | null;
  onAdjustmentRegistered: (movementNumber: string, repeated: boolean) => void;
};
jest.mock('./StockAdjustmentDialog', () => ({
  StockAdjustmentDialog: (props: typeof adjustment) => {
    adjustment = props;
    return null;
  },
}));

const warehouse = {
  id: 'loc-main',
  name: 'Bodega principal',
  type: StockLocationType.MAIN_WAREHOUSE,
  status: StockLocationStatus.ACTIVE,
} as StockLocationRecord;

function renderWorkspace(props: Partial<Parameters<typeof StockWorkspace>[0]> = {}) {
  const base = {
    locations: [warehouse],
    indicators: null,
    refreshKey: 0,
    mapError: () => 'Fallo',
    onOpenAsset: jest.fn(),
    onStockChanged: jest.fn(),
    onGeneratePurchaseRequest: jest.fn(),
    ...props,
  };
  return { ...render(<StockWorkspace {...base} />), props: base };
}

describe('StockWorkspace', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    search = new URLSearchParams('tab=stock');
    transferRequest = null;
  });

  it('al quitar el filtro por equipo sigue en el kardex con los demás filtros', () => {
    search = new URLSearchParams('tab=stock&serializedAssetId=asset-1&kardex.itemId=item-1');
    renderWorkspace({ kardexAssetId: 'asset-1' });

    fireEvent.click(screen.getByRole('button', { name: 'Quitar equipo' }));

    const [href] = replaceMock.mock.calls.at(-1) as [string];
    const params = new URLSearchParams(href.split('?')[1]);
    expect(params.has('serializedAssetId')).toBe(false);
    expect(params.get('stock.view')).toBe('kardex');
    expect(params.get('kardex.itemId')).toBe('item-1');
  });

  it('ofrece Existencias, Kardex y Reposición, sin vistas por bodega', () => {
    renderWorkspace();

    for (const name of ['Existencias', 'Kardex', 'Reposición']) {
      expect(screen.getByRole('tab', { name })).toBeInTheDocument();
    }
    expect(screen.queryByRole('tab', { name: /Por bodega|Por producto/ })).not.toBeInTheDocument();
    expect(screen.getByText('Lista de existencias')).toBeInTheDocument();
    expect(screen.getByText('Custodia')).toBeInTheDocument();
  });

  it('abre la vista que diga la URL y la custodia solo acompaña a Existencias', () => {
    search = new URLSearchParams('tab=stock&stock.view=kardex');
    renderWorkspace();

    expect(screen.getByRole('tab', { name: 'Kardex', selected: true })).toBeInTheDocument();
    expect(screen.getByText('Panel kardex')).toBeInTheDocument();
    expect(screen.queryByText('Custodia')).not.toBeInTheDocument();
  });

  it.each([
    [false, 0],
    [true, 1],
  ])('B7: con compras=%s la reposición ofrece %d generar solicitud', (canPurchase, expected) => {
    search = new URLSearchParams('tab=stock&stock.view=replenishment');
    renderWorkspace({ canPurchase });

    expect(screen.queryAllByRole('button', { name: 'Generar solicitud' })).toHaveLength(expected);
  });

  it('cambiar de vista crea entrada en el historial', () => {
    renderWorkspace();

    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Reposición' }), { button: 0 });
    fireEvent.click(screen.getByRole('tab', { name: 'Reposición' }));

    expect(pushMock).toHaveBeenCalledWith(
      '/dashboard/inventory?tab=stock&stock.view=replenishment',
      { scroll: false },
    );
    expect(replaceMock).not.toHaveBeenCalled();
  });

  it('«Ver movimientos» abre el kardex del producto sin arrastrar filtros del kardex', () => {
    search = new URLSearchParams('tab=stock&kardex.search=MOV-1&kardex.page=3');
    renderWorkspace();

    act(() => existences.onViewMovements('item-9'));

    expect(pushMock).toHaveBeenCalledWith(
      '/dashboard/inventory?tab=stock&stock.view=kardex&kardex.itemId=item-9',
      { scroll: false },
    );
  });

  it('sin permiso de existencias no ofrece trasladar', () => {
    renderWorkspace();

    expect(screen.queryByRole('button', { name: 'Trasladar existencias' })).not.toBeInTheDocument();
  });

  it.each([
    [false, 'Traslado registrado: MOV-7'],
    [true, 'Este traslado ya estaba registrado: MOV-7'],
  ])('al terminar el traslado (repetido: %s) avisa «%s»', (repeated, notice) => {
    const { props } = renderWorkspace({ canManage: true });
    fireEvent.click(screen.getByRole('button', { name: 'Trasladar existencias' }));

    act(() => onTransferred('MOV-7', repeated));

    expect(props.onStockChanged).toHaveBeenCalledWith(notice);
    expect(screen.queryByText('Formulario de traslado')).not.toBeInTheDocument();
  });

  it('cada apertura del traslado lleva un identificador propio', () => {
    renderWorkspace({ canManage: true });

    fireEvent.click(screen.getByRole('button', { name: 'Trasladar existencias' }));
    expect(transferRequest).toEqual({ id: 1 });
    fireEvent.click(screen.getByRole('button', { name: 'Trasladar existencias' }));
    expect(transferRequest).toEqual({ id: 2 });
  });

  const at = (id: string, type: string, available: string, unavailable = '0.00') => ({
    id,
    type,
    group:
      type === 'MAIN_WAREHOUSE' ? 'warehouse' : type === 'MOBILE_TECHNICIAN' ? 'custody' : 'other',
    available,
    unavailable,
  });

  it.each([
    [
      'la bodega o el técnico con más que mover, contando lo dañado',
      [
        at('a', 'MAIN_WAREHOUSE', '2.00', '6.00'),
        at('b', 'MOBILE_TECHNICIAN', '7.00'),
        at('c', 'REPAIR', '0.00', '90.00'),
      ],
      'a',
    ],
    [
      'reparación o cuarentena cuando no hay en bodega ni con técnicos, nunca el cliente',
      [
        at('a', 'MAIN_WAREHOUSE', '0.00'),
        at('c', 'CUSTOMER_SITE', '0.00', '50.00'),
        at('d', 'SCRAP', '0.00', '40.00'),
        at('e', 'QUARANTINE', '0.00', '1.00'),
        at('f', 'REPAIR', '0.00', '3.00'),
      ],
      'f',
    ],
    [
      'sin origen si solo está en el cliente',
      [at('c', 'CUSTOMER_SITE', '0.00', '4.00')],
      undefined,
    ],
  ])('trasladar una fila parte de %s', async (_case, locations, expected) => {
    inventoryApiMock.stockBreakdown.mockResolvedValue({ locations });
    renderWorkspace({ canManage: true });

    await act(async () => existences.onTransfer({ id: 'item-1' }));

    expect(transferRequest).toEqual({ id: 1, itemId: 'item-1', sourceLocationId: expected });
  });

  it('«Trasladar de vuelta» parte del técnico hacia la bodega principal única', () => {
    renderWorkspace({ canManage: true });

    act(() => returnCustody({ locationId: 'loc-tech' }));

    expect(transferRequest).toEqual({
      id: 1,
      sourceLocationId: 'loc-tech',
      destinationLocationId: 'loc-main',
    });
  });

  it('«Pedir reposición» arma la solicitud con la sugerencia del producto', async () => {
    inventoryApiMock.listReplenishmentSuggestions.mockResolvedValue([{ itemId: 'item-1' }]);
    const { props } = renderWorkspace({ canPurchase: true });

    await act(async () => existences.onRequestPurchase({ id: 'item-1', name: 'ONT' }));

    expect(props.onGeneratePurchaseRequest).toHaveBeenCalledWith({ title: 'Reposición' });
  });

  it('sin factor de conversión no arma la solicitud y lleva a editar el producto', async () => {
    inventoryApiMock.listReplenishmentSuggestions.mockResolvedValue([
      {
        itemId: 'item-1',
        unitOfMeasure: 'METER',
        purchaseUnitOfMeasure: 'ROLL',
        suggestedPurchaseQty: null,
      },
    ]);
    const onEditItem = jest.fn();
    const { props } = renderWorkspace({ canPurchase: true, onEditItem });

    await act(async () => existences.onRequestPurchase({ id: 'item-1', name: 'Cable' }));

    expect(
      screen.getByText(/Falta el factor de conversión de rollo a metro en Cable/),
    ).toBeInTheDocument();
    expect(props.onGeneratePurchaseRequest).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Editar producto' }));
    expect(onEditItem).toHaveBeenCalledWith('item-1');
  });

  it('sin sugerencia lo explica en lugar de abrir una solicitud vacía', async () => {
    inventoryApiMock.listReplenishmentSuggestions.mockResolvedValue([]);
    const { props } = renderWorkspace({ canPurchase: true });

    await act(async () => existences.onRequestPurchase({ id: 'item-1', name: 'ONT' }));

    expect(screen.getByText(/No hay una cantidad sugerida para ONT/)).toBeInTheDocument();
    expect(props.onGeneratePurchaseRequest).not.toHaveBeenCalled();
  });
});

describe('StockWorkspace · ajuste y avisos (B2, B8)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    search = new URLSearchParams();
  });

  it('«Ajustar» desde la fila lleva el nombre del producto', () => {
    renderWorkspace();

    act(() => existences.onAdjust({ id: 'item-1', name: 'Cable drop' }));

    expect(adjustment.preselectedItemId).toBe('item-1');
    expect(adjustment.preselectedItemLabel).toBe('Cable drop');
  });

  it('«Ajustar» desde la ficha lleva el nombre del producto', async () => {
    inventoryApiMock.getItem.mockResolvedValue({ id: 'item-1', name: 'Cable drop' });
    renderWorkspace();
    await act(async () =>
      (existences as unknown as { onViewDetail: (id: string) => void }).onViewDetail('item-1'),
    );

    act(() => drawer.onAdjust('item-1'));

    expect(adjustment.preselectedItemLabel).toBe('Cable drop');
  });

  it.each([
    [false, 'Ajuste registrado: MOV-9'],
    [true, 'Este ajuste ya estaba registrado: MOV-9'],
  ])('un ajuste con repetido=%s se anuncia como corresponde', (repeated, notice) => {
    const { props } = renderWorkspace();

    act(() => adjustment.onAdjustmentRegistered('MOV-9', repeated));

    expect(props.onStockChanged).toHaveBeenCalledWith(notice);
  });

  it('el aviso de una acción de Existencias no sigue en el kardex', async () => {
    inventoryApiMock.listReplenishmentSuggestions.mockResolvedValue([]);
    const { rerender, props } = renderWorkspace({ canPurchase: true });
    await act(async () => existences.onRequestPurchase({ id: 'item-1', name: 'Cable drop' }));
    expect(screen.getByText(/No hay una cantidad sugerida para Cable drop/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Kardex' }));
    search = new URLSearchParams('stock.view=kardex');
    rerender(<StockWorkspace {...props} />);

    expect(screen.queryByText(/No hay una cantidad sugerida/)).not.toBeInTheDocument();
  });
});
