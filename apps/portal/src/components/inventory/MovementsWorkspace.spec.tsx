import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SerializedAssetStatus } from '@iwana/shared';
import { getSerializedAssetStatusLabel } from './inventory-labels';
import { MovementsWorkspace, type ReturnFormState, type SaleFormState } from './MovementsWorkspace';

jest.mock('./InventoryItemPicker', () => ({
  InventoryItemPicker: ({ label }: { label?: string }) => <div>{label ?? 'Producto'}</div>,
}));

jest.mock('./InventoryLocationPicker', () => ({
  InventoryLocationPicker: ({ label }: { label?: string }) => <div>{label ?? 'Bodega'}</div>,
}));

const defaultSaleForm: SaleFormState = {
  itemId: '',
  locationId: '',
  quantity: '1',
  commercialRefId: '',
  serialNumber: '',
  notes: '',
};

const defaultReturnForm: ReturnFormState = {
  itemId: '',
  sourceLocationId: '',
  destinationLocationId: '',
  quantity: '1',
  serialNumber: '',
  targetStatus: SerializedAssetStatus.IN_TRANSIT,
  notes: '',
};

describe('MovementsWorkspace · Fase H5', () => {
  it('renderiza paneles de venta y devolución', () => {
    render(
      <MovementsWorkspace
        saleForm={defaultSaleForm}
        onSaleFormChange={jest.fn()}
        returnForm={defaultReturnForm}
        onReturnFormChange={jest.fn()}
        saleSerialControl="unknown"
        returnSerialControl="unknown"
        isSubmittingMovement={false}
        movementError={null}
        onSale={jest.fn()}
        onReturn={jest.fn()}
      />,
    );

    expect(screen.getByTestId('movements-workspace')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Registrar venta' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Recibir devolución' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Registrar venta' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Registrar devolución' })).toBeDisabled();
  });

  it('pide el estado de llegada solo cuando hay un serial escrito', () => {
    const workspace = (serialNumber: string) => (
      <MovementsWorkspace
        saleForm={defaultSaleForm}
        onSaleFormChange={jest.fn()}
        returnForm={{ ...defaultReturnForm, serialNumber }}
        onReturnFormChange={jest.fn()}
        saleSerialControl="unknown"
        returnSerialControl="unknown"
        isSubmittingMovement={false}
        movementError={null}
        onSale={jest.fn()}
        onReturn={jest.fn()}
      />
    );
    const status = () => screen.queryByRole('combobox', { name: 'Estado del activo al llegar' });
    const { rerender } = render(workspace('  '));
    expect(status()).not.toBeInTheDocument();

    rerender(workspace('SN-001'));
    expect(status()).toHaveAccessibleDescription(/no entra en la bodega hasta que registres/);

    rerender(workspace(''));
    expect(status()).not.toBeInTheDocument();
  });

  it('expone opciones de estado de retorno en español', async () => {
    const user = userEvent.setup();
    const onReturnFormChange = jest.fn();

    render(
      <MovementsWorkspace
        saleForm={defaultSaleForm}
        onSaleFormChange={jest.fn()}
        returnForm={{ ...defaultReturnForm, serialNumber: 'SN-001' }}
        onReturnFormChange={onReturnFormChange}
        saleSerialControl="unknown"
        returnSerialControl="unknown"
        isSubmittingMovement={false}
        movementError={null}
        onSale={jest.fn()}
        onReturn={jest.fn()}
      />,
    );

    await user.click(screen.getByRole('combobox', { name: 'Estado del activo al llegar' }));
    expect(
      await screen.findByRole('option', {
        name: getSerializedAssetStatusLabel(SerializedAssetStatus.IN_TRANSIT),
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('option', {
        name: getSerializedAssetStatusLabel(SerializedAssetStatus.IN_TESTING),
      }),
    ).toBeInTheDocument();

    await user.click(
      screen.getByRole('option', {
        name: getSerializedAssetStatusLabel(SerializedAssetStatus.IN_TESTING),
      }),
    );

    expect(onReturnFormChange).toHaveBeenCalledWith(
      expect.objectContaining({
        targetStatus: SerializedAssetStatus.IN_TESTING,
      }),
    );
  });
});
