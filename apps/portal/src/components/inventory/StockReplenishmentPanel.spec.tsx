import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  PurchaseRequestLineSourceKind,
  PurchaseRequestPriority,
  PurchaseRequestType,
} from '@iwana/shared';
import { inventoryApi, type ReplenishmentSuggestionRecord } from '@/lib/api-client';
import { setTestCompanyZoneUnavailable } from '@/components/shared/company-zone.test-double';
const mockPermissions = {
  status: 'ready',
  effectivePermissions: new Set(['inventory.stock.read']),
  hasPermission: (key: string) => key === 'inventory.stock.read',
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
    orderMultiple: '10',
    minimumOrderQty: '10',
    leadTimeDays: 5,
    preferredSupplier: { partyRefId: 'party-1', displayName: 'Proveedor Alfa' },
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
        preferredSupplier: { partyRefId: 'party-1', displayName: null },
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

  it('permite editar cantidad sugerida y construye initialValues al generar', async () => {
    const onGenerate = jest.fn();
    listReplenishmentSuggestionsMock.mockResolvedValue([
      buildSuggestion({ itemId: 'item-1', suggestedQty: '40' }),
    ]);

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

  it('muestra estado vacío cuando no hay sugerencias', async () => {
    listReplenishmentSuggestionsMock.mockResolvedValue([]);

    render(<StockReplenishmentPanel onGeneratePurchaseRequest={jest.fn()} />);

    await waitFor(() => {
      expect(screen.getByText('Sin ítems bajo punto de reorden')).toBeInTheDocument();
    });
  });
});
