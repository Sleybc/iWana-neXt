import { render, screen } from '@testing-library/react';
import { PurchaseRequestLineSourceKind } from '@iwana/shared';
import { PurchaseDraftLinesTable } from './PurchaseDraftLinesTable';

describe('PurchaseDraftLinesTable', () => {
  it('muestra la unidad traducida junto a la cantidad', () => {
    render(
      <PurchaseDraftLinesTable
        lines={[
          {
            id: 'line-1',
            sourceKind: PurchaseRequestLineSourceKind.INVENTORY_ITEM,
            inventoryItemId: 'item-1',
            productLabel: 'Cable UTP',
            quantityRequested: '40',
            unitOfMeasure: 'METER',
            suggestedPartyRefId: '',
            suggestedPartyName: '',
            notes: '',
          },
        ]}
        selectedLineIds={[]}
        onLabelChange={jest.fn()}
        onQuantityChange={jest.fn()}
        onToggleLine={jest.fn()}
        onToggleAll={jest.fn()}
        onRemove={jest.fn()}
        onRemoveSelected={jest.fn()}
        onApplyBulkQuantity={jest.fn()}
        onApplyBulkSupplier={jest.fn()}
      />,
    );

    expect(screen.getAllByText('metros').length).toBeGreaterThan(0);
    expect(screen.queryByText('METER')).not.toBeInTheDocument();
  });

  it('explica por qué no se cargó el proveedor sugerido bloqueado', () => {
    render(
      <PurchaseDraftLinesTable
        lines={[
          {
            id: 'line-1',
            sourceKind: PurchaseRequestLineSourceKind.INVENTORY_ITEM,
            inventoryItemId: 'item-1',
            productLabel: 'Cable UTP',
            quantityRequested: '40',
            unitOfMeasure: 'METER',
            suggestedPartyRefId: '',
            suggestedPartyName: '',
            blockedSupplierName: 'Datos bloqueados (PROV-002)',
            notes: '',
          },
        ]}
        selectedLineIds={[]}
        onLabelChange={jest.fn()}
        onQuantityChange={jest.fn()}
        onToggleLine={jest.fn()}
        onToggleAll={jest.fn()}
        onRemove={jest.fn()}
        onRemoveSelected={jest.fn()}
        onApplyBulkQuantity={jest.fn()}
        onApplyBulkSupplier={jest.fn()}
      />,
    );

    expect(
      screen.getAllByText(
        'Datos bloqueados (PROV-002): no disponible para compras nuevas. Elige otro proveedor.',
      ).length,
    ).toBeGreaterThan(0);
  });
});
