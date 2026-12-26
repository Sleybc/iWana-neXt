import { useState } from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SerializedAssetStatus } from '@iwana/shared';
import { getSerializedAssetStatusLabel } from './inventory-labels';
import { MovementsWorkspace, type ReturnFormState, type SaleFormState } from './MovementsWorkspace';
import { UNREADABLE_NUMBER_MESSAGE } from './decimal-cents';

jest.mock('./InventoryItemPicker', () => ({
  InventoryItemPicker: ({
    id,
    label = 'Producto',
    selectedLabel,
    onChange,
  }: {
    id?: string;
    label?: string;
    selectedLabel?: string | null;
    onChange: (value: string, item: { label: string }) => void;
  }) => (
    <div>
      {label}
      <button type="button" onClick={() => onChange(`${id}-value`, { label: `Nombre ${id}` })}>
        Elegir {id}
      </button>
      <span data-testid={`selected-${id}`}>{selectedLabel ?? ''}</span>
    </div>
  ),
}));

jest.mock('./InventoryLocationPicker', () => ({
  InventoryLocationPicker: ({
    id,
    label = 'Bodega',
    selectedLabel,
    onChange,
  }: {
    id?: string;
    label?: string;
    selectedLabel?: string | null;
    onChange: (value: string, item: { label: string }) => void;
  }) => (
    <div>
      {label}
      <button type="button" onClick={() => onChange(`${id}-value`, { label: `Nombre ${id}` })}>
        Elegir {id}
      </button>
      <span data-testid={`selected-${id}`}>{selectedLabel ?? ''}</span>
    </div>
  ),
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

  it('«1.000» no se lee como 1: lo señala y no deja registrar la venta', () => {
    render(
      <MovementsWorkspace
        saleForm={{
          ...defaultSaleForm,
          itemId: 'item-1',
          locationId: 'loc-1',
          commercialRefId: 'REF-1',
          quantity: '1.000',
        }}
        onSaleFormChange={jest.fn()}
        returnForm={defaultReturnForm}
        onReturnFormChange={jest.fn()}
        saleSerialControl="none"
        returnSerialControl="unknown"
        isSubmittingMovement={false}
        movementError={null}
        onSale={jest.fn()}
        onReturn={jest.fn()}
      />,
    );

    expect(screen.getByText(UNREADABLE_NUMBER_MESSAGE)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Registrar venta' })).toBeDisabled();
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

/** El estado de los formularios vive fuera de la sección, que se desmonta al cambiar de una a otra. */
function SectionHarness() {
  const [visible, setVisible] = useState(true);
  const [saleForm, setSaleForm] = useState(defaultSaleForm);
  const [returnForm, setReturnForm] = useState(defaultReturnForm);
  return (
    <>
      <button type="button" onClick={() => setVisible((current) => !current)}>
        Cambiar de sección
      </button>
      {visible ? (
        <MovementsWorkspace
          saleForm={saleForm}
          onSaleFormChange={setSaleForm}
          returnForm={returnForm}
          onReturnFormChange={setReturnForm}
          saleSerialControl="unknown"
          returnSerialControl="unknown"
          isSubmittingMovement={false}
          movementError={null}
          onSale={jest.fn()}
          onReturn={jest.fn()}
        />
      ) : null}
    </>
  );
}

describe('MovementsWorkspace · al volver a la sección (B4)', () => {
  it('los campos siguen mostrando lo elegido', async () => {
    const user = userEvent.setup();
    render(<SectionHarness />);
    const fields = [
      'sale-item',
      'sale-location',
      'return-item',
      'return-source',
      'return-destination',
    ];
    for (const id of fields) {
      await user.click(screen.getByRole('button', { name: `Elegir ${id}` }));
    }

    await user.click(screen.getByRole('button', { name: 'Cambiar de sección' }));
    await user.click(screen.getByRole('button', { name: 'Cambiar de sección' }));

    for (const id of fields) {
      expect(screen.getByTestId(`selected-${id}`)).toHaveTextContent(`Nombre ${id}`);
    }
  });
});

describe('MovementsWorkspace · error en el formulario que falló', () => {
  it.each([
    ['sale', 'Registrar venta', 'Registrar devolución'],
    ['return', 'Registrar devolución', 'Registrar venta'],
  ] as const)('%s', (form, own, other) => {
    render(
      <MovementsWorkspace
        saleForm={defaultSaleForm}
        onSaleFormChange={jest.fn()}
        returnForm={defaultReturnForm}
        onReturnFormChange={jest.fn()}
        saleSerialControl="unknown"
        returnSerialControl="unknown"
        isSubmittingMovement={false}
        movementError={{ form, message: 'No hay disponible suficiente.' }}
        onSale={jest.fn()}
        onReturn={jest.fn()}
      />,
    );

    const panel = screen.getByRole('alert').parentElement!;
    expect(within(panel).getByRole('button', { name: own })).toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: other })).not.toBeInTheDocument();
  });
});
