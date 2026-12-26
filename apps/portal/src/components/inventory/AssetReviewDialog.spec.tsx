import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SerializedAssetStatus, StockLocationType } from '@iwana/shared';
import { ApiError, inventoryApi } from '@/lib/api-client';
import { AssetReviewDialog, type AssetReviewTarget } from './AssetReviewDialog';

jest.mock('@/lib/api-client', () => ({
  ...jest.requireActual('@/lib/api-client'),
  inventoryApi: {
    finishAssetTesting: jest.fn(),
    finishAssetRepair: jest.fn(),
    getAsset: jest.fn(),
  },
}));

const testingMock = inventoryApi.finishAssetTesting as jest.Mock;
const repairMock = inventoryApi.finishAssetRepair as jest.Mock;
const getAssetMock = inventoryApi.getAsset as jest.Mock;

const warehouse = { name: 'Bodega principal', type: StockLocationType.MAIN_WAREHOUSE };
const quarantine = { name: 'Cuarentena', type: StockLocationType.QUARANTINE };

function renderDialog(target: Partial<AssetReviewTarget> = {}) {
  const props = { onClose: jest.fn(), onDone: jest.fn(), onStale: jest.fn() };
  render(
    <AssetReviewDialog
      target={{
        assetId: 'asset-1',
        serial: 'SN-001',
        action: 'testing',
        location: warehouse,
        ...target,
      }}
      mapError={(error) => (error instanceof ApiError ? error.message : 'Sin conexión.')}
      {...props}
    />,
  );
  return { user: userEvent.setup(), ...props };
}

const radio = (name: RegExp) => screen.getByRole('radio', { name });
const button = (name: string) => screen.getByRole('button', { name });

describe('AssetReviewDialog', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    testingMock.mockResolvedValue({ currentStatus: SerializedAssetStatus.AVAILABLE_REFURBISHED });
    repairMock.mockResolvedValue({ currentStatus: SerializedAssetStatus.AVAILABLE_REFURBISHED });
  });

  it('no preselecciona resultado y «Funciona» admite enviar sin nota', async () => {
    const { user, onDone } = renderDialog();
    expect(radio(/^Funciona/)).not.toBeChecked();
    expect(radio(/^Enviar a reparación/)).not.toBeChecked();
    expect(button('Terminar pruebas')).toBeDisabled();

    await user.click(radio(/^Funciona/));
    await user.click(button('Marcar como disponible'));

    expect(testingMock).toHaveBeenCalledWith('asset-1', { outcome: 'WORKS' });
    await waitFor(() =>
      expect(onDone).toHaveBeenCalledWith('asset-1', 'El equipo quedó disponible reacondicionado.'),
    );
  });

  it('enviar a reparación exige decir qué falla', async () => {
    testingMock.mockResolvedValue({ currentStatus: SerializedAssetStatus.IN_REPAIR });
    const { user, onDone } = renderDialog();
    await user.click(radio(/^Enviar a reparación/));
    const fault = screen.getByRole('textbox', { name: /Qué falla/ });
    expect(fault).toBeRequired();
    expect(fault).toHaveAttribute('maxlength', '500');
    await user.type(fault, '   ');
    expect(button('Enviar a reparación')).toBeDisabled();

    await user.type(fault, 'No enciende');
    await user.click(button('Enviar a reparación'));

    expect(testingMock).toHaveBeenCalledWith('asset-1', {
      outcome: 'NEEDS_REPAIR',
      notes: 'No enciende',
    });
    await waitFor(() =>
      expect(onDone).toHaveBeenCalledWith('asset-1', 'El equipo quedó en reparación.'),
    );
  });

  it('avisa de una ubicación que no cuenta como disponible, salvo al enviar a reparación', async () => {
    const { user } = renderDialog({ location: quarantine });
    const warning = () => screen.queryByText(/Está en Cuarentena, que no cuenta como disponible/);
    expect(warning()).toBeInTheDocument();
    await user.click(radio(/^Enviar a reparación/));
    expect(warning()).not.toBeInTheDocument();
  });

  it('desde la fila consulta la ubicación y no deja confirmar antes de saberla', async () => {
    let resolve: (value: unknown) => void = () => undefined;
    getAssetMock.mockReturnValue(new Promise((done) => (resolve = done)));
    renderDialog({ action: 'repair', location: undefined });
    expect(button('Marcar como disponible')).toBeDisabled();

    resolve({ currentLocation: quarantine });

    expect(await screen.findByText(/Está en Cuarentena/)).toBeInTheDocument();
    expect(button('Marcar como disponible')).toBeEnabled();
    expect(getAssetMock).toHaveBeenCalledWith('asset-1');
  });

  it('termina la reparación con nota opcional y envía una sola vez', async () => {
    repairMock.mockReturnValue(new Promise(() => undefined));
    const { user } = renderDialog({ action: 'repair' });
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
    await user.type(screen.getByRole('textbox', { name: 'Nota (opcional)' }), 'Fuente nueva');

    await user.dblClick(button('Marcar como disponible'));

    expect(repairMock).toHaveBeenCalledTimes(1);
    expect(repairMock).toHaveBeenCalledWith('asset-1', { notes: 'Fuente nueva' });
  });

  it('con un 409 muestra el mensaje, pide releer el estado y no deja reenviar', async () => {
    const message = 'El equipo ya no está en pruebas. Actualiza la ficha.';
    testingMock.mockRejectedValue(new ApiError(409, 'CONFLICT', message));
    const { user, onStale, onDone } = renderDialog();
    await user.click(radio(/^Funciona/));

    await user.click(button('Marcar como disponible'));

    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(onStale).toHaveBeenCalledWith('asset-1');
    expect(onDone).not.toHaveBeenCalled();
    expect(button('Marcar como disponible')).toBeDisabled();
    expect(button('Cerrar')).toBeEnabled();
  });

  it('con un fallo de red conserva lo escrito y permite reintentar', async () => {
    testingMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const { user, onStale } = renderDialog();
    await user.click(radio(/^Enviar a reparación/));
    await user.type(screen.getByRole('textbox', { name: /Qué falla/ }), 'No enciende');

    await user.click(button('Enviar a reparación'));

    expect(await screen.findByText('Sin conexión.')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: /Qué falla/ })).toHaveValue('No enciende');
    expect(radio(/^Enviar a reparación/)).toBeChecked();
    expect(onStale).not.toHaveBeenCalled();
    await user.click(button('Enviar a reparación'));
    expect(testingMock).toHaveBeenCalledTimes(2);
  });

  it('un equipo dañado va directo a reparación y exige decir qué falla', async () => {
    testingMock.mockResolvedValue({ currentStatus: SerializedAssetStatus.IN_REPAIR });
    const { user, onDone } = renderDialog({ action: 'sendToRepair', location: quarantine });

    expect(screen.getByRole('heading', { name: 'Enviar a reparación' })).toBeInTheDocument();
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
    expect(screen.queryByText('No quedará disponible en esa ubicación')).not.toBeInTheDocument();
    expect(button('Enviar a reparación')).toBeDisabled();

    await user.type(screen.getByRole('textbox', { name: /Qué falla/ }), 'Puerto quemado');
    await user.click(button('Enviar a reparación'));

    expect(testingMock).toHaveBeenCalledWith('asset-1', {
      outcome: 'NEEDS_REPAIR',
      notes: 'Puerto quemado',
    });
    expect(onDone).toHaveBeenCalledWith('asset-1', 'El equipo quedó en reparación.');
  });

  it('reservado en una salida: muestra el mensaje del servidor y conserva lo escrito', async () => {
    const message =
      'Este equipo está reservado en la salida AB12CD34. Edítala o cancélala primero.';
    testingMock.mockRejectedValueOnce(new ApiError(400, 'BAD_REQUEST', message));
    const { user, onStale } = renderDialog({ action: 'sendToRepair' });
    await user.type(screen.getByRole('textbox', { name: /Qué falla/ }), 'No enciende');

    await user.click(button('Enviar a reparación'));

    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.getByText('No fue posible enviarlo a reparación')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: /Qué falla/ })).toHaveValue('No enciende');
    expect(onStale).not.toHaveBeenCalled();
  });
});
