import { fireEvent, render, screen, within } from '@testing-library/react';
import { Button } from '@iwana/ui';
import {
  AssetLifecycleEventType,
  InventoryResponsibleType,
  SerializedAssetStatus,
  StockBalanceCondition,
  StockLocationType,
  StockMovementOrigin,
} from '@iwana/shared';
import { buildAssetDetail } from './serialized-asset-detail.fixture';
import { SerializedAssetDetailDrawer } from './SerializedAssetDetailDrawer';
import { formatInventoryOpaqueRef } from './inventory-labels';
import { setCanReadCosts } from './inventory-costs.test-double';

jest.mock('@/components/access-control/permissions-context', () =>
  require('./inventory-costs.test-double').permissionsContextDouble(),
);

afterEach(() => setCanReadCosts(true));

describe('SerializedAssetDetailDrawer · ficha 360 Fase 05A', () => {
  it('renderiza las siete secciones con datos compuestos', () => {
    render(
      <SerializedAssetDetailDrawer
        open
        detail={buildAssetDetail()}
        onClose={jest.fn()}
        onOpenKardex={jest.fn()}
      />,
    );

    expect(screen.getByTestId('asset-detail-section-header')).toBeInTheDocument();
    expect(screen.getByTestId('asset-detail-section-location')).toBeInTheDocument();
    expect(screen.getByTestId('asset-detail-section-purchase-origin')).toBeInTheDocument();
    expect(screen.getByTestId('asset-detail-section-useful-life')).toBeInTheDocument();
    expect(screen.getByTestId('asset-detail-section-lifecycle')).toBeInTheDocument();
    expect(screen.getByTestId('asset-detail-section-movements')).toBeInTheDocument();
    expect(screen.getByTestId('asset-detail-section-loans')).toBeInTheDocument();

    expect(screen.getByText('ONT-001 · ONT WiFi 6')).toBeInTheDocument();
    expect(screen.getByText('OC-0001')).toBeInTheDocument();
    expect(screen.getByText('Proveedor Alfa')).toBeInTheDocument();
    expect(screen.getByText('Recepción')).toBeInTheDocument();
    expect(screen.getByText('MOV-0001')).toBeInTheDocument();
  });

  it.each([
    [SerializedAssetStatus.IN_TESTING, 'Terminar pruebas', 'testing'],
    [SerializedAssetStatus.IN_REPAIR, 'Terminar reparación', 'repair'],
  ])('en %s ofrece «%s» solo si puede cerrarla', (currentStatus, name, action) => {
    const onFinishReview = jest.fn();
    const detail = buildAssetDetail({ currentStatus });
    const { rerender } = render(
      <SerializedAssetDetailDrawer open detail={detail} onClose={jest.fn()} />,
    );
    expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();

    rerender(
      <SerializedAssetDetailDrawer
        open
        detail={detail}
        onClose={jest.fn()}
        onFinishReview={onFinishReview}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name }));

    expect(onFinishReview).toHaveBeenCalledWith(detail, action);
    expect(screen.getAllByRole('button', { name: /^Terminar/ })).toHaveLength(1);
  });

  it('no anuncia como técnico la bodega que figura como responsable', () => {
    const [event] = buildAssetDetail().lifecycle.data;
    render(
      <SerializedAssetDetailDrawer
        open
        detail={buildAssetDetail({
          lifecycle: {
            data: [{ ...event!, locationId: 'loc-1', responsibleRefId: 'loc-1' }],
            total: 1,
            page: 1,
            limit: 20,
          },
        })}
        onClose={jest.fn()}
      />,
    );

    expect(screen.queryByText(/^Técnico · /)).not.toBeInTheDocument();
  });

  it('muestra estados vacíos explicativos cuando faltan secciones', () => {
    render(
      <SerializedAssetDetailDrawer
        open
        detail={buildAssetDetail({
          purchaseOrigin: null,
          usefulLife: {
            monthsTotal: null,
            monthsElapsed: null,
            monthsRemaining: null,
            warrantyUntil: null,
            status: 'sin-dato',
          },
          lifecycle: { data: [], total: 0, page: 1, limit: 20 },
          movements: { data: [], total: 0, page: 1, limit: 20 },
          loans: { data: [], total: 0 },
        })}
        onClose={jest.fn()}
      />,
    );

    expect(screen.getByText('Sin origen de compra registrado')).toBeInTheDocument();
    expect(screen.getByText('Sin datos de vida útil')).toBeInTheDocument();
    expect(screen.getByText('Sin eventos de ciclo de vida')).toBeInTheDocument();
    expect(screen.getByText('Sin movimientos registrados')).toBeInTheDocument();
    expect(screen.getByText('Sin comodatos registrados')).toBeInTheDocument();
  });

  it('muestra referencia opaca de suscriptor en sitio de cliente', () => {
    const subscriberRefId = 'a1b2c3d4-e5f6-7890-abcd-ef1234567890';
    render(
      <SerializedAssetDetailDrawer
        open
        detail={buildAssetDetail({
          subscriberRefId,
          currentLocation: {
            id: 'loc-customer',
            code: 'CLI-01',
            name: 'Sitio cliente',
            type: StockLocationType.CUSTOMER_SITE,
          },
        })}
        onClose={jest.fn()}
      />,
    );

    expect(
      screen.getByText(
        `En sitio de cliente · ${formatInventoryOpaqueRef('subscriber', subscriberRefId)}`,
      ),
    ).toBeInTheDocument();
  });

  it('pagina ciclo de vida y movimientos con Ver más', () => {
    const onLoadMoreLifecycle = jest.fn();
    const onLoadMoreMovements = jest.fn();

    render(
      <SerializedAssetDetailDrawer
        open
        detail={buildAssetDetail({
          lifecycle: {
            data: [
              {
                id: 'evt-1',
                eventType: AssetLifecycleEventType.RECEIVED,
                fromStatus: null,
                toStatus: SerializedAssetStatus.AVAILABLE,
                locationId: null,
                locationName: null,
                responsibleRefId: null,
                actorUserId: null,
                notes: null,
                occurredAt: '2026-01-15T10:00:00.000Z',
                stockMovementId: null,
              },
            ],
            total: 3,
            page: 1,
            limit: 1,
          },
          movements: {
            data: [
              {
                id: 'mov-1',
                movementNumber: 'MOV-0001',
                origin: StockMovementOrigin.TRANSFER,
                originContext: 'TRANSFER',
                originRefId: null,
                adjustmentReason: null,
                notes: null,
                actorUserId: null,
                isReversal: false,
                createdAt: '2026-02-01T10:00:00.000Z',
                lines: [
                  {
                    id: 'line-1',
                    itemId: 'item-001',
                    itemName: 'ONT WiFi 6',
                    itemSku: 'ONT-001',
                    locationId: 'loc-main',
                    locationName: 'Bodega principal',
                    lotId: null,
                    lotNumber: null,
                    serializedAssetId: 'asset-001',
                    quantity: '-1',
                    unitCost: '120000',
                  },
                ],
              },
            ],
            total: 2,
            page: 1,
            limit: 1,
          },
        })}
        onClose={jest.fn()}
        onLoadMoreLifecycle={onLoadMoreLifecycle}
        onLoadMoreMovements={onLoadMoreMovements}
      />,
    );

    const lifecycleSection = screen.getByTestId('asset-detail-section-lifecycle');
    fireEvent.click(
      within(lifecycleSection).getByRole('button', { name: 'Ver más eventos del ciclo de vida' }),
    );
    expect(onLoadMoreLifecycle).toHaveBeenCalledTimes(1);

    const movementsSection = screen.getByTestId('asset-detail-section-movements');
    fireEvent.click(
      within(movementsSection).getByRole('button', { name: 'Ver más movimientos de inventario' }),
    );
    expect(onLoadMoreMovements).toHaveBeenCalledTimes(1);
  });

  it('dispara apertura del kardex filtrado por activo', () => {
    const onOpenKardex = jest.fn();
    render(
      <SerializedAssetDetailDrawer
        open
        detail={buildAssetDetail()}
        onClose={jest.fn()}
        onOpenKardex={onOpenKardex}
      />,
    );

    fireEvent.click(screen.getByTestId('asset-detail-open-kardex'));
    expect(onOpenKardex).toHaveBeenCalledWith('asset-001');
  });

  it('sin onOpenKardex (ficha del suscriptor) no ofrece «Ver en kardex»', () => {
    render(<SerializedAssetDetailDrawer open detail={buildAssetDetail()} onClose={jest.fn()} />);

    // El drawer sí está pintado con el activo: la ausencia no es por falta de contenido.
    expect(screen.getAllByText('SN-001').length).toBeGreaterThan(0);
    expect(screen.queryByTestId('asset-detail-open-kardex')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Ver en kardex/i })).not.toBeInTheDocument();
  });

  it('muestra skeleton mientras carga', () => {
    render(<SerializedAssetDetailDrawer open isLoading onClose={jest.fn()} detail={null} />);
    expect(screen.getByTestId('asset-detail-loading')).toBeInTheDocument();
  });

  it('enlaza evento de ciclo de vida con movimiento cargado en la ficha', () => {
    render(
      <SerializedAssetDetailDrawer
        open
        detail={buildAssetDetail({
          lifecycle: {
            data: [
              {
                id: 'evt-linked',
                eventType: AssetLifecycleEventType.INSTALLED,
                fromStatus: SerializedAssetStatus.ASSIGNED_TO_TECHNICIAN,
                toStatus: SerializedAssetStatus.INSTALLED_COMODATO,
                locationId: 'loc-customer',
                locationName: 'Sitio cliente',
                responsibleRefId: null,
                actorUserId: null,
                notes: null,
                occurredAt: '2026-03-01T10:00:00.000Z',
                stockMovementId: 'mov-linked',
              },
            ],
            total: 1,
            page: 1,
            limit: 20,
          },
          movements: {
            data: [
              {
                id: 'mov-linked',
                movementNumber: 'MOV-0099',
                origin: StockMovementOrigin.EXECUTION_ORDER,
                originContext: 'tasks.execution-order',
                originRefId: null,
                adjustmentReason: null,
                notes: null,
                actorUserId: null,
                isReversal: false,
                createdAt: '2026-03-01T10:00:00.000Z',
                lines: [],
              },
            ],
            total: 1,
            page: 1,
            limit: 20,
          },
        })}
        onClose={jest.fn()}
      />,
    );

    const link = screen.getByTestId('asset-detail-lifecycle-movement-link-evt-linked');
    expect(link).toBeInTheDocument();
    fireEvent.click(link);
    expect(screen.getByText('MOV-0099')).toBeInTheDocument();
  });

  it('muestra comodatos reales en la sección Comodatos', () => {
    const subscriberRefId = 'a1b2c3d4-e5f6-7890-abcd-ef1234567890';
    const contractRefId = 'b2c3d4e5-f6a7-8901-bcde-f12345678901';

    render(
      <SerializedAssetDetailDrawer
        open
        detail={buildAssetDetail({
          loans: {
            total: 1,
            data: [
              {
                id: 'loan-001',
                serializedAssetId: 'asset-001',
                subscriberRefId,
                contractRefId,
                installedAt: '2026-06-01T10:00:00.000Z',
                removedAt: null,
                executionOrderRefId: 'eo-001',
                stockMovementId: 'mov-001',
                status: 'abierto',
              },
            ],
          },
        })}
        onClose={jest.fn()}
      />,
    );

    const loansSection = screen.getByTestId('asset-detail-section-loans');
    expect(
      within(loansSection).getByText(formatInventoryOpaqueRef('subscriber', subscriberRefId)),
    ).toBeInTheDocument();
    expect(
      within(loansSection).getByText(formatInventoryOpaqueRef('contract', contractRefId)),
    ).toBeInTheDocument();
    expect(within(loansSection).getByText('Abierto')).toBeInTheDocument();
  });
});

describe('SerializedAssetDetailDrawer · sin permiso de costos', () => {
  it('no muestra el costo de compra ni la columna de costo en movimientos', () => {
    setCanReadCosts(false);
    render(
      <SerializedAssetDetailDrawer
        open
        detail={buildAssetDetail()}
        onClose={jest.fn()}
        onOpenKardex={jest.fn()}
      />,
    );

    expect(screen.getByText('MOV-0001')).toBeInTheDocument();
    expect(screen.queryByText('Costo unitario')).not.toBeInTheDocument();
    expect(screen.queryByText(/\$|Sin costo/)).not.toBeInTheDocument();
    const movements = screen.getByRole('table', { name: 'Movimientos del activo' });
    expect(within(movements).getAllByRole('columnheader')).toHaveLength(4);
    expect(within(movements).getAllByRole('cell')).toHaveLength(4);
  });
});

describe('SerializedAssetDetailDrawer · condición y envío a reparación', () => {
  const sendName = 'Enviar a reparación';
  const drawer = (
    overrides: Parameters<typeof buildAssetDetail>[0],
    onFinishReview?: jest.Mock,
  ) => (
    <SerializedAssetDetailDrawer
      open
      detail={buildAssetDetail(overrides)}
      onClose={jest.fn()}
      {...(onFinishReview ? { onFinishReview } : {})}
    />
  );

  it.each([
    [StockBalanceCondition.NEW, 'Nuevo'],
    [StockBalanceCondition.REFURBISHED, 'Reacondicionado'],
    [StockBalanceCondition.DAMAGED, 'Dañado'],
    [null, 'Sin registrar'],
  ])('muestra la condición %s como «%s»', (condition, label) => {
    render(drawer({ condition }));

    const header = screen.getByTestId('asset-detail-section-header');
    expect(within(header).getByText('Condición').closest('div')).toHaveTextContent(label);
  });

  it.each(
    [SerializedAssetStatus.AVAILABLE, SerializedAssetStatus.AVAILABLE_REFURBISHED].flatMap(
      (currentStatus) =>
        [
          StockBalanceCondition.DAMAGED,
          StockBalanceCondition.NEW,
          StockBalanceCondition.REFURBISHED,
          null,
        ].map((condition) => [currentStatus, condition] as const),
    ),
  )('en %s con condición %s ofrece enviarlo a reparación', (currentStatus, condition) => {
    const onFinishReview = jest.fn();
    render(drawer({ currentStatus, condition }, onFinishReview));

    fireEvent.click(screen.getByRole('button', { name: sendName }));

    expect(onFinishReview).toHaveBeenCalledWith(
      expect.objectContaining({ currentStatus }),
      'sendToRepair',
    );
  });

  it('solo en un equipo dañado es la acción principal de la ficha', () => {
    const variantClass = (condition: StockBalanceCondition | null) => {
      const { unmount } = render(
        drawer({ currentStatus: SerializedAssetStatus.AVAILABLE, condition }, jest.fn()),
      );
      const { className } = screen.getByRole('button', { name: sendName });
      unmount();
      return className;
    };
    const reference = (variant: 'primary' | 'secondary') => {
      const { unmount } = render(
        <Button type="button" className="mt-3" variant={variant}>
          {variant}
        </Button>,
      );
      const { className } = screen.getByRole('button', { name: variant });
      unmount();
      return className;
    };

    expect(variantClass(StockBalanceCondition.DAMAGED)).toBe(reference('primary'));
    expect(variantClass(StockBalanceCondition.NEW)).toBe(reference('secondary'));
    expect(variantClass(null)).toBe(reference('secondary'));
  });

  it.each([
    ['sin permiso para gestionar', SerializedAssetStatus.AVAILABLE, false],
    ['instalado', SerializedAssetStatus.INSTALLED_COMODATO, true],
  ])('no lo ofrece: %s', (_reason, currentStatus, canManage) => {
    render(
      drawer(
        { currentStatus, condition: StockBalanceCondition.DAMAGED },
        canManage ? jest.fn() : undefined,
      ),
    );

    expect(screen.queryByRole('button', { name: sendName })).not.toBeInTheDocument();
  });
});

describe('SerializedAssetDetailDrawer · cantidad de un traslado', () => {
  it('muestra la unidad movida y no la suma de salida y entrada', () => {
    const line = (id: string, quantity: string) => ({
      id,
      itemId: 'item-001',
      itemName: 'ONT WiFi 6',
      itemSku: 'ONT-001',
      locationId: id,
      locationName: id,
      lotId: null,
      lotNumber: null,
      serializedAssetId: 'asset-001',
      quantity,
      unitCost: null,
    });
    render(
      <SerializedAssetDetailDrawer
        open
        detail={buildAssetDetail({
          movements: {
            data: [
              {
                id: 'mov-1',
                movementNumber: 'MOV-0007',
                origin: StockMovementOrigin.TRANSFER,
                originContext: 'TRANSFER',
                originRefId: null,
                adjustmentReason: null,
                notes: null,
                actorUserId: null,
                isReversal: false,
                createdAt: '2026-02-01T10:00:00.000Z',
                lines: [line('out', '-1'), line('in', '1')],
              },
            ],
            total: 1,
            page: 1,
            limit: 10,
          },
        })}
        onClose={jest.fn()}
      />,
    );

    const row = within(screen.getByRole('table', { name: 'Movimientos del activo' })).getByRole(
      'row',
      { name: /MOV-0007/ },
    );
    expect(within(row).getByRole('cell', { name: '1' })).toBeInTheDocument();
    expect(within(row).queryByRole('cell', { name: '0' })).not.toBeInTheDocument();
  });
});

describe('SerializedAssetDetailDrawer · baja de un equipo en tránsito', () => {
  const name = 'Registrar pérdida o robo';

  it.each([
    [SerializedAssetStatus.IN_TRANSIT, 1],
    [SerializedAssetStatus.AVAILABLE, 0],
  ])('en %s ofrece la baja %i veces', (currentStatus, times) => {
    const onWriteOff = jest.fn();
    render(
      <SerializedAssetDetailDrawer
        open
        detail={buildAssetDetail({ currentStatus, currentLocation: null })}
        onClose={jest.fn()}
        onWriteOffInTransit={onWriteOff}
      />,
    );

    expect(screen.queryAllByRole('button', { name })).toHaveLength(times);
    if (times) {
      fireEvent.click(screen.getByRole('button', { name }));
      expect(onWriteOff).toHaveBeenCalledWith(expect.objectContaining({ currentStatus }));
    }
  });
});
