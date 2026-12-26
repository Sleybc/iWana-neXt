import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { InventoryItemCategory, InventoryItemKind, InventoryTrackingMode } from '@iwana/shared';
import type {
  InventoryCatalogOptionRecord,
  InventoryItemRecord,
  PurchaseTaxPresetRecord,
  StockMovementResultRecord,
} from '@/lib/api-client';
import { inventoryApi } from '@/lib/api-client';
import { formatInventoryMoney } from './inventory-labels';
import { QUOTE_TAX_RATE_ERROR } from './quote-tax-calc';
import { CounterPurchasePanel } from './CounterPurchasePanel';
import { UNREADABLE_NUMBER_MESSAGE } from './decimal-cents';
import { setCanReadCosts } from './inventory-costs.test-double';

jest.mock('@/components/access-control/permissions-context', () =>
  require('./inventory-costs.test-double').permissionsContextDouble(),
);

afterEach(() => setCanReadCosts(true));

jest.mock('./SupplierPicker', () => ({
  SupplierPicker: ({
    label = 'Proveedor',
    onChange,
  }: {
    label?: string;
    onChange: (partyRefId: string | null, displayName: string | null) => void;
  }) => (
    <button type="button" onClick={() => onChange('party-1', 'Macrotics SAS')}>
      Seleccionar {label}
    </button>
  ),
}));

jest.mock('./InventoryLocationPicker', () => ({
  InventoryLocationPicker: ({
    label,
    onChange,
  }: {
    label?: string;
    onChange: (id: string | null, item: { id: string; label: string } | null) => void;
  }) => (
    <button
      type="button"
      aria-label={label ?? 'Bodega destino'}
      onClick={() => onChange('loc-1', { id: 'loc-1', label: 'BOD-01 · Bodega central' })}
    >
      Elegir bodega
    </button>
  ),
}));

const catalogOptions: InventoryCatalogOptionRecord[] = [
  {
    id: 'item-1',
    sku: 'ONT-001',
    name: 'ONT WiFi 6',
    categoryId: 'cat-cpe',
    categoryName: 'CPE',
    categoryCode: 'CPE',
    category: InventoryItemCategory.CPE,
    itemKind: InventoryItemKind.STOCK,
    unitOfMeasure: 'unidad',
    purchaseUnitOfMeasure: 'caja',
    standardCost: '120000',
    preferredSupplierRefId: null,
    preferredSupplierName: null,
    supplierSku: null,
  },
];

const items: InventoryItemRecord[] = [];

async function fillValidCounterPurchaseForm(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: /Seleccionar Proveedor/i }));
  await user.type(screen.getByLabelText(/Factura o soporte/i), 'FAC-001');
  await user.click(screen.getByRole('button', { name: /Bodega destino/i }));

  const searchInput = screen.getByRole('combobox', { name: /Buscar producto/i });
  await user.type(searchInput, 'ONT');
  await user.click(await screen.findByRole('option', { name: /ONT-001/i }));
}

describe('CounterPurchasePanel', () => {
  it('usa shell create-mode y secciones de datos, líneas y notas', () => {
    render(
      <CounterPurchasePanel
        items={items}
        catalogOptions={catalogOptions}
        isSubmitting={false}
        error={null}
        lastResult={null}
        onSubmit={jest.fn()}
        onBack={jest.fn()}
      />,
    );

    expect(screen.getByText('Ingreso directo')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Compra de mostrador' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Datos del ingreso' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Líneas de ingreso' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Notas' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: /Buscar producto/i })).toBeInTheDocument();
    expect(screen.getByText('Sin líneas')).toBeInTheDocument();
  });

  it('muestra validación visible al registrar incompleto', async () => {
    const user = userEvent.setup();
    const onSubmit = jest.fn();

    render(
      <CounterPurchasePanel
        items={items}
        catalogOptions={catalogOptions}
        isSubmitting={false}
        error={null}
        lastResult={null}
        onSubmit={onSubmit}
      />,
    );

    await user.click(screen.getByRole('button', { name: /Registrar ingreso directo/i }));

    expect(await screen.findByText(/Selecciona un proveedor/i)).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('volver sin tocar nada no pide confirmación', async () => {
    const user = userEvent.setup();
    const onBack = jest.fn();

    render(
      <CounterPurchasePanel
        items={items}
        catalogOptions={catalogOptions}
        isSubmitting={false}
        error={null}
        lastResult={null}
        onSubmit={jest.fn()}
        onBack={onBack}
      />,
    );

    await user.click(screen.getByRole('button', { name: /Volver al listado/i }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(onBack).toHaveBeenCalled();
  });

  it('agrega producto desde búsqueda y permite registrar', async () => {
    const user = userEvent.setup();
    const onSubmit = jest.fn().mockResolvedValue(undefined);

    render(
      <CounterPurchasePanel
        items={items}
        catalogOptions={catalogOptions}
        isSubmitting={false}
        error={null}
        lastResult={null}
        onSubmit={onSubmit}
      />,
    );

    await user.click(screen.getByRole('button', { name: /Seleccionar Proveedor/i }));
    await user.type(screen.getByLabelText(/Factura o soporte/i), 'FAC-001');

    await user.click(screen.getByRole('button', { name: /Bodega destino/i }));

    const searchInput = screen.getByRole('combobox', { name: /Buscar producto/i });
    await user.type(searchInput, 'ONT');
    await user.click(await screen.findByRole('option', { name: /ONT-001/i }));

    expect(screen.getByText('ONT WiFi 6')).toBeInTheDocument();
    expect(screen.getByText('ONT-001')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Registrar ingreso directo/i }));

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledWith(
        expect.objectContaining({
          partyRefId: 'party-1',
          invoiceNumber: 'FAC-001',
          destinationLocationId: 'loc-1',
          lines: [
            expect.objectContaining({
              itemId: 'item-1',
              quantityReceived: 1,
              unitCost: 120000,
            }),
          ],
        }),
      );
    });
  });

  it('muestra la sección de tributos de la compra con IVA aplicado por defecto', async () => {
    const user = userEvent.setup();
    render(
      <CounterPurchasePanel
        items={items}
        catalogOptions={catalogOptions}
        isSubmitting={false}
        error={null}
        lastResult={null}
        onSubmit={jest.fn()}
      />,
    );

    expect(screen.getByText('Tributos de esta compra (según factura)')).toBeInTheDocument();
    // Colapsada por defecto para optimizar espacio (Fase 29).
    expect(screen.queryByRole('checkbox', { name: 'IVA' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Mostrar' }));
    expect(
      screen.getByText(
        'Informativo: sirve para estimar el pago según la factura. No es un cálculo tributario ni un documento DIAN.',
      ),
    ).toBeInTheDocument();
    const ivaCheckbox = screen.getByRole('checkbox', { name: 'IVA' });
    expect(ivaCheckbox).toBeChecked();
    expect(screen.getByLabelText(/Tasa de IVA/i)).toHaveValue(19);
  });

  it('incluye los tributos aplicados en el payload del registro', async () => {
    const user = userEvent.setup();
    const onSubmit = jest.fn().mockResolvedValue(undefined);

    render(
      <CounterPurchasePanel
        items={items}
        catalogOptions={catalogOptions}
        isSubmitting={false}
        error={null}
        lastResult={null}
        onSubmit={onSubmit}
      />,
    );

    await fillValidCounterPurchaseForm(user);
    await user.click(screen.getByRole('button', { name: /Registrar ingreso directo/i }));

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledWith(
        expect.objectContaining({
          taxes: [{ code: 'IVA_19', applies: true, rate: 19 }],
        }),
      );
    });
  });

  it('no envía taxes cuando ninguna fila aplica', async () => {
    const user = userEvent.setup();
    const onSubmit = jest.fn().mockResolvedValue(undefined);

    render(
      <CounterPurchasePanel
        items={items}
        catalogOptions={catalogOptions}
        isSubmitting={false}
        error={null}
        lastResult={null}
        onSubmit={onSubmit}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Mostrar' }));
    await user.click(screen.getByRole('checkbox', { name: 'IVA' }));

    await fillValidCounterPurchaseForm(user);
    await user.click(screen.getByRole('button', { name: /Registrar ingreso directo/i }));

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledTimes(1);
    });
    expect(onSubmit.mock.calls[0][0]).not.toHaveProperty('taxes');
  });

  it('usa la tasa del preset para el IVA por defecto cuando llegan presets', async () => {
    const user = userEvent.setup();
    const onSubmit = jest.fn().mockResolvedValue(undefined);
    const taxPresets: PurchaseTaxPresetRecord[] = [
      {
        code: 'IVA_19',
        name: 'IVA',
        category: 'VAT',
        baseRate: 10,
        treatment: 'STANDARD',
        context: 'PURCHASE',
      },
    ];

    render(
      <CounterPurchasePanel
        items={items}
        catalogOptions={catalogOptions}
        isSubmitting={false}
        error={null}
        lastResult={null}
        onSubmit={onSubmit}
        taxPresets={taxPresets}
      />,
    );

    expect(screen.getByText('Tributos de esta compra (según factura)')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Mostrar' }));
    expect(screen.getByLabelText(/Tasa de IVA/i)).toHaveValue(10);

    await fillValidCounterPurchaseForm(user);
    await user.click(screen.getByRole('button', { name: /Registrar ingreso directo/i }));

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledWith(
        expect.objectContaining({
          taxes: [{ code: 'IVA_19', applies: true, rate: 10 }],
        }),
      );
    });
  });

  it('muestra el total estimado con tributos sobre el subtotal neto', async () => {
    const user = userEvent.setup();

    render(
      <CounterPurchasePanel
        items={items}
        catalogOptions={catalogOptions}
        isSubmitting={false}
        error={null}
        lastResult={null}
        onSubmit={jest.fn()}
      />,
    );

    await fillValidCounterPurchaseForm(user);

    expect(screen.getByText('Subtotal (neto)')).toBeInTheDocument();
    expect(screen.getAllByText('Total estimado con tributos').length).toBeGreaterThan(0);
    // Línea 120000 × 1 con IVA 19% → neto estimado 142800.
    const expected = formatInventoryMoney(142800).replace(/\u00a0/g, ' ');
    const matches = screen.getAllByText((content) => content.replace(/\u00a0/g, ' ') === expected);
    expect(matches.length).toBeGreaterThan(0);
  });

  it('bloquea el registro cuando la tasa es inválida', async () => {
    const user = userEvent.setup();
    const onSubmit = jest.fn().mockResolvedValue(undefined);

    render(
      <CounterPurchasePanel
        items={items}
        catalogOptions={catalogOptions}
        isSubmitting={false}
        error={null}
        lastResult={null}
        onSubmit={onSubmit}
      />,
    );

    await fillValidCounterPurchaseForm(user);

    await user.click(screen.getByRole('button', { name: 'Mostrar' }));
    const rateInput = screen.getByLabelText(/Tasa de IVA/i);
    await user.clear(rateInput);
    await user.type(rateInput, '200');

    await user.click(screen.getByRole('button', { name: /Registrar ingreso directo/i }));

    const errors = await screen.findAllByText(QUOTE_TAX_RATE_ERROR);
    expect(errors.length).toBeGreaterThan(0);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('etiqueta el costo unitario como sin impuestos', async () => {
    const user = userEvent.setup();

    render(
      <CounterPurchasePanel
        items={items}
        catalogOptions={catalogOptions}
        isSubmitting={false}
        error={null}
        lastResult={null}
        onSubmit={jest.fn()}
      />,
    );

    const searchInput = screen.getByRole('combobox', { name: /Buscar producto/i });
    await user.type(searchInput, 'ONT');
    await user.click(await screen.findByRole('option', { name: /ONT-001/i }));

    expect(screen.getByText('Costo unitario (sin impuestos)')).toBeInTheDocument();
    expect(
      screen.getByLabelText('Costo unitario (sin impuestos) de ONT WiFi 6'),
    ).toBeInTheDocument();
  });

  it('ofrece registrar otro ingreso tras el éxito', async () => {
    const user = userEvent.setup();
    const onDismissSuccess = jest.fn();
    const lastResult = {
      movement: { movementNumber: 'MOV-9' },
      lines: [{ id: 'line-1' }],
    } as unknown as StockMovementResultRecord;

    render(
      <CounterPurchasePanel
        items={items}
        catalogOptions={catalogOptions}
        isSubmitting={false}
        error={null}
        lastResult={lastResult}
        onSubmit={jest.fn()}
        onDismissSuccess={onDismissSuccess}
      />,
    );

    expect(screen.getByText(/Se creó el movimiento MOV-9/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Registrar otro ingreso/i }));
    expect(onDismissSuccess).toHaveBeenCalled();
  });

  it('muestra el resumen y la acción en el aside lateral (Fase 27)', () => {
    render(
      <CounterPurchasePanel
        items={items}
        catalogOptions={catalogOptions}
        isSubmitting={false}
        error={null}
        lastResult={null}
        onSubmit={jest.fn()}
      />,
    );

    const aside = screen.getByRole('complementary', { name: 'Resumen del ingreso' });
    expect(aside).toBeInTheDocument();
    expect(
      within(aside).getByRole('button', { name: /Registrar ingreso directo/i }),
    ).toBeInTheDocument();
    expect(within(aside).getByText('Tributos de esta compra (según factura)')).toBeInTheDocument();
    expect(within(aside).getByText('Total estimado con tributos')).toBeInTheDocument();
  });

  it('colapsa las notas por defecto y conserva el contenido (Fase 27)', async () => {
    const user = userEvent.setup();

    render(
      <CounterPurchasePanel
        items={items}
        catalogOptions={catalogOptions}
        isSubmitting={false}
        error={null}
        lastResult={null}
        onSubmit={jest.fn()}
      />,
    );

    expect(screen.queryByLabelText('Notas')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Agregar notas \(opcional\)/i }));
    const notesField = screen.getByLabelText('Notas');
    await user.type(notesField, 'Entrega parcial');

    await user.click(screen.getByRole('button', { name: /Ocultar notas/i }));
    expect(screen.queryByLabelText('Notas')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Agregar notas \(opcional\)/i }));
    expect(screen.getByLabelText('Notas')).toHaveValue('Entrega parcial');
  });

  it('enfoca la cantidad al agregar un producto (Fase 27)', async () => {
    const user = userEvent.setup();

    render(
      <CounterPurchasePanel
        items={items}
        catalogOptions={catalogOptions}
        isSubmitting={false}
        error={null}
        lastResult={null}
        onSubmit={jest.fn()}
      />,
    );

    const searchInput = screen.getByRole('combobox', { name: /Buscar producto/i });
    await user.type(searchInput, 'ONT');
    await user.click(await screen.findByRole('option', { name: /ONT-001/i }));

    await waitFor(() => {
      expect(screen.getByLabelText('Cantidad de ONT WiFi 6')).toHaveFocus();
    });
  });

  it('enfoca la factura al validar sin ella (Fase 27)', async () => {
    const user = userEvent.setup();
    const onSubmit = jest.fn();

    render(
      <CounterPurchasePanel
        items={items}
        catalogOptions={catalogOptions}
        isSubmitting={false}
        error={null}
        lastResult={null}
        onSubmit={onSubmit}
      />,
    );

    await user.click(screen.getByRole('button', { name: /Seleccionar Proveedor/i }));
    await user.click(screen.getByRole('button', { name: /Registrar ingreso directo/i }));

    expect(await screen.findByText(/Indica la factura o soporte/i)).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(screen.getByLabelText(/Factura o soporte/i)).toHaveFocus();
    });
  });

  it('no pide lote: la columna no existe y el payload no lo envía (el sistema lo genera)', async () => {
    const user = userEvent.setup();
    const onSubmit = jest.fn().mockResolvedValue(undefined);

    render(
      <CounterPurchasePanel
        items={items}
        catalogOptions={catalogOptions}
        isSubmitting={false}
        error={null}
        lastResult={null}
        onSubmit={onSubmit}
      />,
    );

    await fillValidCounterPurchaseForm(user);

    expect(screen.queryByRole('columnheader', { name: /Lote/i })).not.toBeInTheDocument();
    expect(screen.getByText(/El lote se genera solo desde la factura/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Registrar ingreso directo/i }));

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledTimes(1);
    });
    expect(onSubmit.mock.calls[0][0].lines[0]).not.toHaveProperty('lotNumber');
  });
});

describe('CounterPurchasePanel · números escritos', () => {
  it.each([['Cantidad de ONT WiFi 6'], ['Costo unitario (sin impuestos) de ONT WiFi 6']])(
    '«1.000» en «%s» no se lee como 1: lo señala y no registra',
    async (label) => {
      const user = userEvent.setup();
      const onSubmit = jest.fn();
      render(
        <CounterPurchasePanel
          items={items}
          catalogOptions={[{ ...catalogOptions[0]!, standardCost: '120000.00000' }]}
          isSubmitting={false}
          error={null}
          lastResult={null}
          onSubmit={onSubmit}
        />,
      );
      await fillValidCounterPurchaseForm(user);
      // El costo de catálogo llega con cinco decimales y debe poder leerse.
      expect(screen.getByLabelText('Costo unitario (sin impuestos) de ONT WiFi 6')).toHaveValue(
        120000,
      );

      fireEvent.change(screen.getByLabelText(label), { target: { value: '1.000' } });
      await user.click(screen.getByRole('button', { name: /Registrar ingreso directo/i }));

      expect(screen.getAllByText(UNREADABLE_NUMBER_MESSAGE).length).toBeGreaterThan(0);
      expect(onSubmit).not.toHaveBeenCalled();
    },
  );

  it('repetir un producto suma 1 sin arrastrar decimales que el campo no lee', async () => {
    const user = userEvent.setup();
    render(
      <CounterPurchasePanel
        items={items}
        catalogOptions={catalogOptions}
        isSubmitting={false}
        error={null}
        lastResult={null}
        onSubmit={jest.fn()}
      />,
    );
    await fillValidCounterPurchaseForm(user);
    const quantity = () => screen.getByLabelText('Cantidad de ONT WiFi 6');
    fireEvent.change(quantity(), { target: { value: '0.57' } });

    await user.type(screen.getByRole('combobox', { name: /Buscar producto/i }), 'ONT');
    await user.click(await screen.findByRole('option', { name: /ONT-001/i }));

    expect(quantity()).toHaveValue(1.57);
  });
});

describe('CounterPurchasePanel · seriales por unidad base (D2)', () => {
  const serialItem = {
    id: 'item-1',
    sku: 'ONT-001',
    name: 'ONT WiFi 6',
    trackingMode: InventoryTrackingMode.SERIALIZED,
    unitOfMeasure: 'UNIT',
    purchaseUnitOfMeasure: 'BOX',
    purchaseToBaseUomFactor: '3',
  } as InventoryItemRecord;

  afterEach(() => jest.restoreAllMocks());

  it('D10: la vista previa parte del costo por unidad base, como el servidor', async () => {
    const user = userEvent.setup();
    render(
      <CounterPurchasePanel
        items={[{ ...serialItem, trackingMode: InventoryTrackingMode.CONSUMABLE }]}
        catalogOptions={[{ ...catalogOptions[0]!, standardCost: '100' }]}
        isSubmitting={false}
        error={null}
        lastResult={null}
        onSubmit={jest.fn()}
      />,
    );
    await fillValidCounterPurchaseForm(user);

    // 1 caja de 3 a 100: 33,33 por unidad × 3 = 99,99; con IVA 19 % (19,00) son 118,99.
    const money = (value: number) => formatInventoryMoney(value).replace(/\u00a0/g, ' ');
    const shows = (value: number) =>
      screen.queryAllByText((content) => content.replace(/\u00a0/g, ' ') === money(value));
    expect(shows(99.99).length).toBeGreaterThan(0);
    expect(shows(118.99).length).toBeGreaterThan(0);
  });

  it.each([
    ['está en el listado', [serialItem]],
    ['hay que pedirlo', []],
  ])('1 caja de 3 pide 3 seriales cuando el producto %s', async (_case, knownItems) => {
    jest.spyOn(inventoryApi, 'getItem').mockResolvedValue(serialItem);
    const user = userEvent.setup();
    const onSubmit = jest.fn().mockResolvedValue(undefined);
    render(
      <CounterPurchasePanel
        items={knownItems}
        catalogOptions={[{ ...catalogOptions[0]!, itemKind: InventoryItemKind.SERIALIZED }]}
        isSubmitting={false}
        error={null}
        lastResult={null}
        onSubmit={onSubmit}
      />,
    );
    await fillValidCounterPurchaseForm(user);

    expect(await screen.findByText('Indica 3 seriales (1 caja = 3 unidades).')).toBeInTheDocument();

    const serials = screen.getByLabelText('Seriales de ONT WiFi 6');
    const submit = screen.getByRole('button', { name: /Registrar ingreso directo/i });
    await user.type(serials, 'A1');
    await user.click(submit);

    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByText('En «ONT WiFi 6» se esperaban 3 seriales; hay 1.')).toBeInTheDocument();

    await user.type(serials, ',A2,A3');
    await user.click(submit);

    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        lines: [
          expect.objectContaining({ quantityReceived: 1, serialNumbers: ['A1', 'A2', 'A3'] }),
        ],
      }),
    );
  });
});

describe('CounterPurchasePanel · sin permiso de costos', () => {
  const cost = () => screen.getByLabelText('Costo unitario (sin impuestos) de ONT WiFi 6');

  it('el costo queda vacío, no se envía sin escribirlo y viaja el que escribe la persona', async () => {
    setCanReadCosts(false);
    const user = userEvent.setup();
    const onSubmit = jest.fn().mockResolvedValue(undefined);
    render(
      <CounterPurchasePanel
        items={items}
        catalogOptions={[{ ...catalogOptions[0]!, standardCost: null }]}
        isSubmitting={false}
        error={null}
        lastResult={null}
        onSubmit={onSubmit}
      />,
    );
    await fillValidCounterPurchaseForm(user);
    expect(cost()).toHaveValue(null);

    await user.click(screen.getByRole('button', { name: /Registrar ingreso directo/i }));

    expect(screen.getByText('Indica el costo unitario de «ONT WiFi 6».')).toBeInTheDocument();
    await waitFor(() => expect(cost()).toHaveFocus());
    expect(onSubmit).not.toHaveBeenCalled();

    fireEvent.change(cost(), { target: { value: '0' } });
    await user.click(screen.getByRole('button', { name: /Registrar ingreso directo/i }));

    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ lines: [expect.objectContaining({ unitCost: 0 })] }),
    );
  });
});

describe('CounterPurchasePanel · costo vacío con permiso de costos', () => {
  const cost = () => screen.getByLabelText('Costo unitario (sin impuestos) de ONT WiFi 6');

  it.each([
    ['el catálogo no trae costo', null],
    ['la persona borra el costo prellenado', '120000'],
  ])('%s: se pide y no se envía como 0; un 0 escrito sí vale', async (_caso, standardCost) => {
    const user = userEvent.setup();
    const onSubmit = jest.fn().mockResolvedValue(undefined);
    render(
      <CounterPurchasePanel
        items={items}
        catalogOptions={[{ ...catalogOptions[0]!, standardCost }]}
        isSubmitting={false}
        error={null}
        lastResult={null}
        onSubmit={onSubmit}
      />,
    );
    await fillValidCounterPurchaseForm(user);
    fireEvent.change(cost(), { target: { value: '' } });

    await user.click(screen.getByRole('button', { name: /Registrar ingreso directo/i }));

    expect(screen.getByText('Indica el costo unitario de «ONT WiFi 6».')).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();

    fireEvent.change(cost(), { target: { value: '0' } });
    await user.click(screen.getByRole('button', { name: /Registrar ingreso directo/i }));

    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ lines: [expect.objectContaining({ unitCost: 0 })] }),
    );
  });
});
