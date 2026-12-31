import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  InventoryItemKind,
  InventoryTrackingMode,
  StockBalanceCondition,
  StockLocationStatus,
  StockLocationType,
} from '@iwana/shared';
import type {
  InventoryItemRecord,
  StockBalanceRecord,
  StockLocationRecord,
} from '@/lib/api-client';
import { STOCK_COMMITTED_NEXT_STEP_TEXT } from './inventory-labels';
import { StockTransferDialog } from './StockTransferDialog';
import { UNREADABLE_NUMBER_MESSAGE } from './decimal-cents';

jest.mock('./mobile-units/MobileUnitDeliveryNotice', () => ({
  MobileUnitDeliveryNotice: ({ unitId, moment }: { unitId: string; moment: string }) => (
    <p>
      Confirman en {unitId}. {moment}
    </p>
  ),
}));

function makeLocation(overrides: Partial<StockLocationRecord> = {}): StockLocationRecord {
  return {
    id: 'loc-001',
    tenantId: 'tenant-001',
    code: 'BOD-01',
    name: 'Bodega principal',
    type: StockLocationType.MAIN_WAREHOUSE,
    status: StockLocationStatus.ACTIVE,
    responsibleRefId: null,
    maxCapacity: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeItem(overrides: Partial<InventoryItemRecord> = {}): InventoryItemRecord {
  return {
    id: 'item-001',
    tenantId: 'tenant-001',
    sku: 'CAB-01',
    name: 'Cable drop',
    unitOfMeasure: 'm',
    itemKind: InventoryItemKind.STOCK,
    trackingMode: InventoryTrackingMode.CONSUMABLE,
    minimumStock: '0',
    reorderPoint: '0',
    targetStock: '0',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  } as InventoryItemRecord;
}

function makeBalance(overrides: Partial<StockBalanceRecord> = {}): StockBalanceRecord {
  return {
    id: 'bal-001',
    tenantId: 'tenant-001',
    itemId: 'item-001',
    locationId: 'loc-001',
    lotId: null,
    condition: StockBalanceCondition.NEW,
    quantityOnHand: '10.00',
    quantityReserved: '4.00',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function renderDialog(balances: StockBalanceRecord[], item = makeItem()) {
  return render(
    <StockTransferDialog
      open
      items={[item]}
      locations={[makeLocation()]}
      balances={balances}
      isSubmitting={false}
      error={null}
      onClose={jest.fn()}
      onSubmit={jest.fn()}
    />,
  );
}

describe('StockTransferDialog', () => {
  beforeEach(() => {
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      configurable: true,
      value: jest.fn().mockImplementation(() => ({
        matches: true,
        media: '',
        onchange: null,
        addEventListener: jest.fn(),
        removeEventListener: jest.fn(),
      })),
    });
  });

  it('muestra quién confirmará cuando el destino es una unidad móvil', () => {
    render(
      <StockTransferDialog
        open
        items={[makeItem()]}
        locations={[
          makeLocation(),
          makeLocation({
            id: 'unit-1',
            type: StockLocationType.MOBILE_TECHNICIAN,
            responsibleRefId: 'user-1',
          }),
        ]}
        balances={[makeBalance()]}
        preset={{
          itemId: 'item-001',
          sourceLocationId: 'loc-001',
          destinationLocationId: 'unit-1',
        }}
        isSubmitting={false}
        error={null}
        onClose={jest.fn()}
        onSubmit={jest.fn()}
      />,
    );

    expect(screen.getByText('Confirman en unit-1. Al trasladar')).toBeInTheDocument();
  });

  it('ofrece el producto cuando queda material disponible tras las reservas', async () => {
    const user = userEvent.setup();
    renderDialog([makeBalance()]);

    await user.click(screen.getByRole('combobox', { name: 'Producto' }));

    expect(screen.getByRole('option', { name: 'CAB-01 · Cable drop' })).toBeInTheDocument();
  });

  it('no ofrece productos cuyo material está totalmente reservado', async () => {
    const user = userEvent.setup();
    renderDialog([makeBalance({ quantityOnHand: '10.00', quantityReserved: '10.00' })]);

    await user.click(screen.getByRole('combobox', { name: 'Producto' }));

    expect(screen.queryByRole('option', { name: 'CAB-01 · Cable drop' })).not.toBeInTheDocument();
    expect(
      screen.getByRole('option', { name: 'Sin productos disponibles para trasladar' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Sin material disponible para trasladar')).toBeInTheDocument();
  });

  it('conserva el producto seleccionado si la página de ítems se reemplaza', async () => {
    const user = userEvent.setup();
    const item = makeItem();
    const { rerender } = render(
      <StockTransferDialog
        open
        items={[item]}
        locations={[makeLocation()]}
        balances={[makeBalance()]}
        isSubmitting={false}
        error={null}
        onClose={jest.fn()}
        onSubmit={jest.fn()}
      />,
    );

    await user.click(screen.getByRole('combobox', { name: 'Producto' }));
    await user.click(screen.getByRole('option', { name: 'CAB-01 · Cable drop' }));

    rerender(
      <StockTransferDialog
        open
        items={[makeItem({ id: 'item-999', sku: 'OTR-99', name: 'Otro producto' })]}
        locations={[makeLocation()]}
        balances={[makeBalance()]}
        isSubmitting={false}
        error={null}
        onClose={jest.fn()}
        onSubmit={jest.fn()}
      />,
    );

    expect(screen.getByRole('combobox', { name: 'Producto' })).toHaveTextContent(
      'CAB-01 · Cable drop',
    );
    await user.click(screen.getByRole('combobox', { name: 'Producto' }));
    expect(screen.getByRole('option', { name: 'CAB-01 · Cable drop' })).toBeInTheDocument();
  });

  const fixedProduct = (
    balances: StockBalanceRecord[],
    locations: StockLocationRecord[],
    onSubmit = jest.fn(),
  ) =>
    render(
      <StockTransferDialog
        open
        items={[makeItem()]}
        locations={locations}
        balances={balances}
        preset={{ itemId: 'item-001', sourceLocationId: locations[0]!.id }}
        productField={<span>Cable drop</span>}
        isSubmitting={false}
        error={null}
        onClose={jest.fn()}
        onSubmit={onSubmit}
      />,
    );

  it('valida contra el saldo de reparación y envía la condición del material dañado', async () => {
    const user = userEvent.setup();
    const onSubmit = jest.fn();
    const repair = makeLocation({
      id: 'loc-rep',
      code: 'REP-01',
      name: 'Taller',
      type: StockLocationType.REPAIR,
    });
    fixedProduct(
      [
        makeBalance({
          locationId: 'loc-rep',
          condition: StockBalanceCondition.DAMAGED,
          quantityOnHand: '3.00',
          quantityReserved: '0.00',
        }),
      ],
      [repair, makeLocation({ id: 'loc-main' })],
      onSubmit,
    );

    expect(screen.getByRole('combobox', { name: 'Condición' })).toHaveTextContent('Dañado');
    await user.click(screen.getByRole('combobox', { name: 'Destino' }));
    await user.click(screen.getByRole('option', { name: 'BOD-01 · Bodega principal' }));
    await user.type(screen.getByLabelText(/Acta o evidencia/), 'ACTA-1');
    await user.click(screen.getByRole('button', { name: 'Registrar traslado' }));

    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        sourceLocationId: 'loc-rep',
        condition: StockBalanceCondition.DAMAGED,
        quantity: 1,
      }),
    );
  });

  it('dice por qué no hay origen cuando el producto solo está en sitio del cliente', () => {
    const customer = makeLocation({
      id: 'loc-cli',
      code: 'CLI-01',
      type: StockLocationType.CUSTOMER_SITE,
    });
    render(
      <StockTransferDialog
        open
        items={[makeItem()]}
        locations={[customer]}
        balances={[makeBalance({ locationId: 'loc-cli', quantityReserved: '0.00' })]}
        preset={{ itemId: 'item-001' }}
        productField={<span>Cable drop</span>}
        isSubmitting={false}
        error={null}
        onClose={jest.fn()}
        onSubmit={jest.fn()}
      />,
    );

    expect(screen.getByText(/solo está en sitio del cliente/)).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Origen' })).toBeDisabled();
    expect(screen.getByRole('combobox', { name: 'Origen' })).toHaveTextContent(
      'Sin origen para trasladar',
    );
  });

  const serial = () => screen.queryByRole('textbox', { name: /^Serial/ });

  async function chooseProduct(item: InventoryItemRecord) {
    const user = userEvent.setup();
    renderDialog([makeBalance()], item);
    await user.click(screen.getByRole('combobox', { name: 'Producto' }));
    await user.click(screen.getByRole('option', { name: 'CAB-01 · Cable drop' }));
  }

  it.each([
    ['producto serializado', { trackingMode: InventoryTrackingMode.SERIALIZED }],
    ['activo fijo', { trackingMode: InventoryTrackingMode.FIXED_ASSET }],
    ['tipo de producto serializado', { itemKind: InventoryItemKind.SERIALIZED }],
  ])('exige el serial en un %s y fija la cantidad', async (_case, overrides) => {
    await chooseProduct(makeItem(overrides));

    expect(serial()).toHaveAccessibleDescription('Obligatorio para equipos con serial.');
    expect(screen.getByRole('spinbutton', { name: 'Cantidad' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Registrar traslado' })).toBeDisabled();
  });

  it('no pide serial en un consumible', async () => {
    await chooseProduct(makeItem());

    expect(serial()).not.toBeInTheDocument();
    expect(screen.getByRole('spinbutton', { name: 'Cantidad' })).toBeEnabled();
  });

  it('sin producto elegido mantiene el campo de serial', () => {
    renderDialog([makeBalance()]);

    expect(serial()).toBeInTheDocument();
  });

  const lots = (...quantities: Array<[string, string]>) =>
    quantities.map(([quantityOnHand, quantityReserved], index) =>
      makeBalance({
        id: `bal-lot-${index}`,
        lotId: `lot-${index}`,
        quantityOnHand,
        quantityReserved,
      }),
    );
  const twoWarehouses = [makeLocation(), makeLocation({ id: 'loc-002', code: 'BOD-02' })];

  async function fillTransfer(user: ReturnType<typeof userEvent.setup>, quantity: string) {
    await user.click(screen.getByRole('combobox', { name: 'Destino' }));
    await user.click(screen.getByRole('option', { name: 'BOD-02 · Bodega principal' }));
    await user.clear(screen.getByRole('spinbutton', { name: 'Cantidad' }));
    await user.type(screen.getByRole('spinbutton', { name: 'Cantidad' }), quantity);
    await user.type(screen.getByLabelText(/Acta o evidencia/), 'ACTA-1');
  }

  it('suma los lotes sin perder decimales y no envía lote', async () => {
    const user = userEvent.setup();
    const onSubmit = jest.fn();
    fixedProduct(lots(['0.70', '0.00'], ['0.10', '0.00']), twoWarehouses, onSubmit);

    expect(screen.getByRole('combobox', { name: 'Origen' })).toHaveTextContent('BOD-01');
    await fillTransfer(user, '0.8');
    await user.click(screen.getByRole('button', { name: 'Registrar traslado' }));

    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ quantity: 0.8 }));
    expect(onSubmit.mock.calls[0]![0]).not.toHaveProperty('lotId');
  });

  it.each([
    ['consumible', InventoryTrackingMode.CONSUMABLE],
    ['serializado', InventoryTrackingMode.SERIALIZED],
  ])('ofrece un producto %s que solo tiene existencia en lotes', async (_case, trackingMode) => {
    const user = userEvent.setup();
    renderDialog(lots(['1.00', '0.00']), makeItem({ trackingMode }));

    await user.click(screen.getByRole('combobox', { name: 'Producto' }));
    await user.click(screen.getByRole('option', { name: 'CAB-01 · Cable drop' }));
    await user.click(screen.getByRole('combobox', { name: 'Origen' }));

    expect(screen.getByRole('option', { name: 'BOD-01 · Bodega principal' })).toBeInTheDocument();
  });

  it('dice «reservado» al explicar lo que no se puede trasladar', () => {
    fixedProduct(lots(['3.00', '1.00']), twoWarehouses);
    expect(
      screen.getByText('Lo reservado por salidas pendientes no se puede trasladar.'),
    ).toBeInTheDocument();
  });

  it('sin origen libre lo explica con la palabra «reservado»', () => {
    render(
      <StockTransferDialog
        open
        items={[makeItem()]}
        locations={twoWarehouses}
        balances={lots(['1.00', '1.00'])}
        preset={{ itemId: 'item-001' }}
        productField={<span>Cable drop</span>}
        isSubmitting={false}
        error={null}
        onClose={jest.fn()}
        onSubmit={jest.fn()}
      />,
    );
    expect(screen.getByText(/está reservado, en sitio del cliente/)).toBeInTheDocument();
  });

  it.each([
    ['sin nada reservado', '0.00', false],
    ['con material reservado', '1.00', true],
  ])('al superar el disponible %s', async (_case, reserved, mentionsIssues) => {
    const user = userEvent.setup();
    fixedProduct(lots(['2.00', reserved], ['3.00', '0.00']), twoWarehouses);

    await fillTransfer(user, '9');

    const warning = screen.getByText(/Ajusta la cantidad o elige otro origen/);
    expect(warning.textContent?.includes(STOCK_COMMITTED_NEXT_STEP_TEXT)).toBe(mentionsIssues);
  });
});

describe('StockTransferDialog · separador de miles', () => {
  it('rechaza «1.000» y no deja registrar el traslado', async () => {
    const user = userEvent.setup();
    const onSubmit = jest.fn();
    render(
      <StockTransferDialog
        open
        items={[makeItem()]}
        locations={[makeLocation(), makeLocation({ id: 'loc-002', code: 'BOD-02' })]}
        balances={[makeBalance({ quantityOnHand: '5000.00', quantityReserved: '0.00' })]}
        preset={{ itemId: 'item-001', sourceLocationId: 'loc-001' }}
        productField={<span>Cable drop</span>}
        isSubmitting={false}
        error={null}
        onClose={jest.fn()}
        onSubmit={onSubmit}
      />,
    );
    await user.click(screen.getByRole('combobox', { name: 'Destino' }));
    await user.click(screen.getByRole('option', { name: 'BOD-02 · Bodega principal' }));
    await user.type(screen.getByLabelText(/Acta o evidencia/), 'ACTA-1');
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Cantidad' }), {
      target: { value: '1.000' },
    });

    expect(screen.getByText(UNREADABLE_NUMBER_MESSAGE)).toBeInTheDocument();
    const submit = screen.getByRole('button', { name: 'Registrar traslado' });
    await user.click(submit);
    expect(onSubmit).not.toHaveBeenCalled();
  });
});

describe('StockTransferDialog · material dañado', () => {
  const locations = [
    makeLocation(),
    makeLocation({ id: 'loc-002', code: 'BOD-02', name: 'Bodega auxiliar' }),
    makeLocation({
      id: 'loc-tec',
      code: 'TEC-01',
      name: 'Técnico de campo',
      type: StockLocationType.MOBILE_TECHNICIAN,
      responsibleRefId: 'user-1',
    }),
  ];
  const damaged = makeBalance({ condition: StockBalanceCondition.DAMAGED, quantityReserved: '0' });
  const fresh = makeBalance({ id: 'bal-002', quantityReserved: '0' });

  function renderRoute(balances: StockBalanceRecord[], destinationLocationId?: string) {
    render(
      <StockTransferDialog
        open
        items={[makeItem()]}
        locations={locations}
        balances={balances}
        preset={{ itemId: 'item-001', sourceLocationId: 'loc-001', destinationLocationId }}
        isSubmitting={false}
        error={null}
        onClose={jest.fn()}
        onSubmit={jest.fn()}
      />,
    );
  }

  const field = (name: RegExp) => screen.getByRole('combobox', { name });

  it('con condición dañada solo ofrece destinos que la admiten', async () => {
    const user = userEvent.setup();
    renderRoute([damaged]);

    await user.click(field(/Destino/));

    expect(screen.getByRole('option', { name: /BOD-02/ })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /TEC-01/ })).not.toBeInTheDocument();
    expect(screen.getByText(/no se entrega a técnicos ni cuadrillas/)).toBeInTheDocument();
  });

  it('con destino técnico no ofrece la condición dañada', async () => {
    const user = userEvent.setup();
    renderRoute([fresh, damaged]);
    await user.click(field(/Destino/));
    await user.click(screen.getByRole('option', { name: /TEC-01/ }));

    await user.click(field(/Condición/));

    expect(screen.getByRole('option', { name: 'Nuevo' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'Dañado' })).not.toBeInTheDocument();
  });

  it('limpia el destino que ya venía elegido y lo dice en el campo', () => {
    renderRoute([damaged], 'loc-tec');

    expect(field(/Destino/)).not.toHaveTextContent('TEC-01');
    expect(field(/Destino/)).toHaveAccessibleDescription(/Quitamos el destino/);
  });
});
