import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  PurchaseRequestLineSourceKind,
  PurchaseRequestPriority,
  PurchaseRequestType,
} from '@iwana/shared';
import { inventoryApi, type ReplenishmentSuggestionRecord } from '@/lib/api-client';
import { setTestCompanyZoneUnavailable } from '@/components/shared/company-zone.test-double';
const mockGranted = new Set(['inventory.stock.read', 'inventory.costs.read']);
const mockPermissions = {
  status: 'ready',
  effectivePermissions: mockGranted,
  hasPermission: (key: string) => mockGranted.has(key),
};
jest.mock('@/components/access-control/permissions-context', () => ({
  usePermissions: () => mockPermissions,
}));

import { StockReplenishmentPanel } from './StockReplenishmentPanel';

jest.mock('@/components/shared/company-zone', () =>
  require('@/components/shared/company-zone.test-double').companyZoneDouble(),
);

jest.mock('@/lib/api-client', () => {
  const actual = jest.requireActual('@/lib/api-client');
  return {
    ...actual,
    inventoryApi: {
      ...actual.inventoryApi,
      listReplenishmentSuggestions: jest.fn(),
    },
  };
});

const listReplenishmentSuggestionsMock = inventoryApi.listReplenishmentSuggestions as jest.Mock;

function buildSuggestion(
  overrides: Partial<ReplenishmentSuggestionRecord> = {},
): ReplenishmentSuggestionRecord {
  return {
    itemId: 'item-1',
    itemSku: 'CAB-01',
    itemName: 'Cable drop',
    unitOfMeasure: 'metro',
    available: '0',
    pendingPurchase: '0',
    minimumStock: '10',
    reorderPoint: '20',
    targetStock: '40',
    suggestedQty: '40',
    purchaseUnitOfMeasure: 'metro',
    suggestedPurchaseQty: '40',
    orderMultiple: '10',
    minimumOrderQty: '10',
    leadTimeDays: 5,
    preferredSupplier: {
      partyRefId: 'party-1',
      displayName: 'Proveedor Alfa',
      privacyRestricted: false,
    },
    estimatedUnitCost: '1000',
    estimatedLineValue: '40000',
    criticality: 'out',
    ...overrides,
  };
}

// `DataList` duplica el texto y los controles en jsdom: las consultas van sobre la tabla.
const reorderTable = () =>
  within(screen.getByRole('table', { name: 'Productos bajo el punto de reorden' }));

describe('StockReplenishmentPanel', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('distingue proveedor restringido (sin purchasing.read) de sin proveedor (B-19)', async () => {
    listReplenishmentSuggestionsMock.mockResolvedValue([
      buildSuggestion({
        itemSku: 'RES-01',
        preferredSupplier: { partyRefId: 'party-1', displayName: null, privacyRestricted: false },
      }),
      buildSuggestion({ itemId: 'item-2', itemSku: 'NON-01', preferredSupplier: null }),
    ]);
    render(<StockReplenishmentPanel onGeneratePurchaseRequest={jest.fn()} />);
    expect(
      await within(
        await screen.findByRole('table', { name: 'Productos bajo el punto de reorden' }),
      ).findByText('Restringido'),
    ).toBeInTheDocument();
    expect(reorderTable().getByText('Sin proveedor')).toBeInTheDocument();
  });

  it('carga sugerencias y preselecciona criticidad sin stock', async () => {
    listReplenishmentSuggestionsMock.mockResolvedValue([
      buildSuggestion({ itemId: 'item-out', itemSku: 'OUT-01', criticality: 'out' }),
      buildSuggestion({
        itemId: 'item-min',
        itemSku: 'MIN-01',
        itemName: 'Conector',
        criticality: 'below-minimum',
        available: '5',
        suggestedQty: '15',
      }),
    ]);

    render(<StockReplenishmentPanel onGeneratePurchaseRequest={jest.fn()} />);

    await waitFor(() => {
      expect(reorderTable().getByText('OUT-01')).toBeInTheDocument();
    });

    expect(listReplenishmentSuggestionsMock).toHaveBeenCalled();
    expect(reorderTable().getByLabelText(/Seleccionar OUT-01/i)).toBeChecked();
    expect(reorderTable().getByLabelText(/Seleccionar MIN-01/i)).not.toBeChecked();
    expect(reorderTable().getByText('Agotado')).toBeInTheDocument();
    expect(reorderTable().getByText('Bajo mínimo')).toBeInTheDocument();
  });

  it('la unidad de la cantidad sugerida no se parte', async () => {
    listReplenishmentSuggestionsMock.mockResolvedValue([
      buildSuggestion({ purchaseUnitOfMeasure: 'UNIT', suggestedPurchaseQty: '0' }),
    ]);
    render(<StockReplenishmentPanel />);
    await screen.findByRole('table', { name: 'Productos bajo el punto de reorden' });

    for (const unit of screen.getAllByText('unidades')) {
      expect(unit).toHaveClass('whitespace-nowrap');
    }
  });

  it('B7: sin permiso de compras muestra la reposición sin selección ni solicitud', async () => {
    listReplenishmentSuggestionsMock.mockResolvedValue([buildSuggestion()]);
    render(<StockReplenishmentPanel />);

    await screen.findByRole('table', { name: 'Productos bajo el punto de reorden' });

    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Generar solicitud/ })).not.toBeInTheDocument();
  });

  it('marca al proveedor preferido bloqueado para que el borrador no lo cargue', async () => {
    const onGenerate = jest.fn();
    listReplenishmentSuggestionsMock.mockResolvedValue([
      buildSuggestion({
        preferredSupplier: {
          partyRefId: 'blocked-1',
          displayName: 'Datos bloqueados',
          privacyRestricted: true,
        },
      }),
    ]);
    render(<StockReplenishmentPanel onGeneratePurchaseRequest={onGenerate} />);

    fireEvent.click(await screen.findByRole('button', { name: /Generar solicitud de compra/i }));

    expect(onGenerate.mock.calls[0][0].supplierLabels['blocked-1']).toMatch(/^Datos bloqueados \(/);
  });

  it('permite editar cantidad sugerida y construye initialValues al generar', async () => {
    const onGenerate = jest.fn();
    listReplenishmentSuggestionsMock.mockResolvedValue([buildSuggestion({ itemId: 'item-1' })]);

    const user = userEvent.setup();
    render(<StockReplenishmentPanel onGeneratePurchaseRequest={onGenerate} />);

    await waitFor(() => {
      expect(reorderTable().getByLabelText(/Cantidad sugerida para CAB-01/i)).toBeInTheDocument();
    });

    const qtyInput = reorderTable().getByLabelText(/Cantidad sugerida para CAB-01/i);
    await user.clear(qtyInput);
    await user.type(qtyInput, '55');

    fireEvent.click(screen.getByRole('button', { name: /Generar solicitud de compra \(1\)/i }));

    expect(onGenerate).toHaveBeenCalledTimes(1);
    const values = onGenerate.mock.calls[0][0];
    expect(values.requestType).toBe(PurchaseRequestType.REPLENISHMENT);
    expect(values.priority).toBe(PurchaseRequestPriority.NORMAL);
    expect(values.requestingArea).toBe('Existencias');
    expect(values.title).toMatch(
      /^Reposición sugerida \d{4}-\d{2}-\d{2} — 1 ítem bajo punto de reorden$/,
    );
    expect(values.justification).toContain('1 producto bajo punto de reorden');
    expect(values.neededByDate).toBeNull();
    expect(values.lines).toHaveLength(1);
    expect(values.lines[0].sourceKind).toBe(PurchaseRequestLineSourceKind.REPLENISHMENT_SUGGESTION);
    expect(values.lines[0].inventoryItemId).toBe('item-1');
    expect(values.lines[0].quantityRequested).toBe('55');
    expect(values.lines[0].suggestedPartyRefId).toBe('party-1');
    expect(values.lines[0].freeTextDescription).toBe('CAB-01 - Cable drop');
  });

  describe('«hoy» de la empresa', () => {
    afterEach(() => {
      jest.useRealTimers();
      setTestCompanyZoneUnavailable(false);
    });

    it('CA-2: a las 20:00 de Bogotá el título lleva el 16 de diciembre, no el 17 de UTC', async () => {
      jest.useFakeTimers({
        now: new Date('2026-12-17T01:00:00.000Z'),
        doNotFake: [
          'setTimeout',
          'clearTimeout',
          'setInterval',
          'clearInterval',
          'setImmediate',
          'nextTick',
          'queueMicrotask',
        ],
      });
      const onGenerate = jest.fn();
      listReplenishmentSuggestionsMock.mockResolvedValue([buildSuggestion()]);
      render(<StockReplenishmentPanel onGeneratePurchaseRequest={onGenerate} />);
      await waitFor(() =>
        expect(reorderTable().getByLabelText(/Seleccionar CAB-01/i)).toBeChecked(),
      );

      fireEvent.click(screen.getByRole('button', { name: /Generar solicitud de compra \(1\)/i }));

      expect(onGenerate.mock.calls[0][0].title).toBe(
        'Reposición sugerida 2026-12-16 — 1 ítem bajo punto de reorden',
      );
    });

    it('sin la zona de la empresa no genera la solicitud', async () => {
      setTestCompanyZoneUnavailable(true);
      const onGenerate = jest.fn();
      listReplenishmentSuggestionsMock.mockResolvedValue([buildSuggestion()]);
      render(<StockReplenishmentPanel onGeneratePurchaseRequest={onGenerate} />);
      await waitFor(() =>
        expect(reorderTable().getByLabelText(/Seleccionar CAB-01/i)).toBeChecked(),
      );

      expect(
        screen.getByRole('button', { name: /Generar solicitud de compra \(1\)/i }),
      ).toBeDisabled();
      expect(onGenerate).not.toHaveBeenCalled();
    });
  });

  describe('unidad de compra', () => {
    const inRolls = {
      unitOfMeasure: 'METER',
      purchaseUnitOfMeasure: 'ROLL',
      suggestedQty: '2000',
      suggestedPurchaseQty: '2',
    };
    const withoutFactor = { ...inRolls, suggestedPurchaseQty: null };

    it('pide en la unidad de compra y muestra a cuánto equivale en la unidad base', async () => {
      const onGenerate = jest.fn();
      listReplenishmentSuggestionsMock.mockResolvedValue([buildSuggestion(inRolls)]);
      render(<StockReplenishmentPanel onGeneratePurchaseRequest={onGenerate} />);
      await waitFor(() =>
        expect(reorderTable().getByLabelText('Cantidad sugerida para CAB-01')).toHaveValue(2),
      );
      expect(reorderTable().getByText('rollos')).toBeInTheDocument();
      expect(reorderTable().getByText('Lo sugerido equivale a 2.000 metros.')).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: /Generar solicitud de compra \(1\)/i }));

      expect(onGenerate.mock.calls[0][0].lines[0]).toMatchObject({
        quantityRequested: '2',
        unitOfMeasure: 'ROLL',
      });
    });

    it('sin factor de conversión no deja pedir y lleva a editar el producto', async () => {
      const onEditItem = jest.fn();
      const onGenerate = jest.fn();
      listReplenishmentSuggestionsMock.mockResolvedValue([
        buildSuggestion(withoutFactor),
        buildSuggestion({ itemId: 'item-2', itemSku: 'CON-02', criticality: 'below-minimum' }),
      ]);
      render(
        <StockReplenishmentPanel onGeneratePurchaseRequest={onGenerate} onEditItem={onEditItem} />,
      );
      await screen.findByRole('table', { name: 'Productos bajo el punto de reorden' });

      const blocked = reorderTable().getByLabelText(/Seleccionar CAB-01/);
      expect(blocked).toBeDisabled();
      expect(blocked).not.toBeChecked();
      expect(
        reorderTable().getByText('Falta el factor de conversión de rollo a metro.'),
      ).toBeInTheDocument();
      expect(
        reorderTable().queryByLabelText('Cantidad sugerida para CAB-01'),
      ).not.toBeInTheDocument();

      fireEvent.click(reorderTable().getByLabelText('Seleccionar todos los productos'));
      fireEvent.click(screen.getByRole('button', { name: /Generar solicitud de compra \(1\)/i }));
      expect(onGenerate.mock.calls[0][0].lines).toHaveLength(1);
      expect(onGenerate.mock.calls[0][0].lines[0].inventoryItemId).toBe('item-2');

      fireEvent.click(
        reorderTable().getByRole('button', { name: 'Editar producto CAB-01 Cable drop' }),
      );
      expect(onEditItem).toHaveBeenCalledWith('item-1');
    });
  });

  it('muestra estado vacío cuando no hay sugerencias', async () => {
    listReplenishmentSuggestionsMock.mockResolvedValue([]);

    render(<StockReplenishmentPanel onGeneratePurchaseRequest={jest.fn()} />);

    await waitFor(() => {
      expect(screen.getByText('Sin ítems bajo punto de reorden')).toBeInTheDocument();
    });
  });
});

describe('StockReplenishmentPanel · costo estimado según el permiso', () => {
  afterEach(() => mockGranted.add('inventory.costs.read'));

  it.each([
    [true, '$ 40.000'],
    [false, null],
  ])('con la clave en %s muestra %s', async (canRead, amount) => {
    if (!canRead) mockGranted.delete('inventory.costs.read');
    listReplenishmentSuggestionsMock.mockResolvedValue([
      buildSuggestion(canRead ? {} : { estimatedUnitCost: null, estimatedLineValue: null }),
    ]);
    render(<StockReplenishmentPanel />);
    await waitFor(() => expect(reorderTable().getByText('CAB-01')).toBeInTheDocument());

    expect(screen.queryAllByText('Costo estimado').length > 0).toBe(canRead);
    expect(screen.queryByText('Sin costo')).not.toBeInTheDocument();
    const money = screen.queryAllByText(/\$/).map((node) => node.textContent?.replace(/\s/g, ' '));
    expect(money[0] ?? null).toBe(amount);
    expect(reorderTable().getAllByRole('cell')).toHaveLength(
      reorderTable().getAllByRole('columnheader').length,
    );
  });
});
