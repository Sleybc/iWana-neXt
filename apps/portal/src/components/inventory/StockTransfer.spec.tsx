import { randomUUID } from 'node:crypto';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { StockLocationStatus, StockLocationType } from '@iwana/shared';
import type { StockLocationRecord, TransferStockDto } from '@/lib/api-client';
import { findOnlyMainWarehouse, StockTransfer } from './StockTransfer';

const transferMock = jest.fn();
const listBalancesMock = jest.fn();
const stockOverviewMock = jest.fn();

jest.mock('@/lib/api-client', () => ({
  inventoryApi: {
    getItem: (id: string) => Promise.resolve({ id, name: 'Cable UTP', sku: 'CAB-01' }),
    listBalances: (params: unknown) => listBalancesMock(params),
    stockOverview: (params: unknown) => stockOverviewMock(params),
    transfer: (payload: unknown) => transferMock(payload),
  },
}));

jest.mock('./InventoryItemPicker', () => ({ InventoryItemPicker: () => <div>Selector</div> }));
jest.mock('./StockTransferDialog', () => ({
  StockTransferDialog: (props: {
    productField: React.ReactNode;
    error: string | null;
    onSubmit: (payload: TransferStockDto) => Promise<void>;
    onClose: () => void;
  }) => (
    <div>
      {props.productField}
      {props.error ? <p role="alert">{props.error}</p> : null}
      <button type="button" onClick={() => void props.onSubmit({} as TransferStockDto)}>
        Registrar
      </button>
      <button type="button" onClick={props.onClose}>
        Cancelar
      </button>
    </div>
  ),
}));

const sentKeys = () =>
  transferMock.mock.calls.map(([payload]) => (payload as TransferStockDto).idempotencyKey);

function renderTransfer(request: Parameters<typeof StockTransfer>[0]['request']) {
  const onTransferred = jest.fn();
  const onClose = jest.fn();
  const view = render(
    <StockTransfer
      key={request.id}
      request={request}
      locations={[]}
      mapError={() => 'No se pudo registrar'}
      onClose={onClose}
      onTransferred={onTransferred}
    />,
  );
  return { ...view, onClose, onTransferred };
}

describe('StockTransfer', () => {
  // jsdom no trae `crypto.randomUUID`.
  const originalUuid = Object.getOwnPropertyDescriptor(globalThis.crypto, 'randomUUID');
  beforeAll(() => {
    Object.defineProperty(globalThis.crypto, 'randomUUID', {
      configurable: true,
      value: randomUUID,
    });
  });
  afterAll(() => {
    if (originalUuid) Object.defineProperty(globalThis.crypto, 'randomUUID', originalUuid);
    else delete (globalThis.crypto as { randomUUID?: unknown }).randomUUID;
  });
  beforeEach(() => {
    jest.clearAllMocks();
    listBalancesMock.mockResolvedValue({ data: [], meta: { nextCursor: null } });
    stockOverviewMock.mockResolvedValue({ data: [] });
  });

  it('lee los saldos del producto elegido y repite la misma clave al reintentar', async () => {
    transferMock
      .mockRejectedValueOnce(new Error('red'))
      .mockResolvedValue({ movement: { movementNumber: 'MOV-7' } });
    const { onTransferred } = renderTransfer({ id: 1, itemId: 'item-1' });

    expect(listBalancesMock).toHaveBeenCalledWith(expect.objectContaining({ itemId: 'item-1' }));
    fireEvent.click(screen.getByRole('button', { name: 'Registrar' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo registrar');
    fireEvent.click(screen.getByRole('button', { name: 'Registrar' }));

    await waitFor(() => expect(onTransferred).toHaveBeenCalledWith('MOV-7', false));
    const [first, second] = sentKeys();
    expect(first).toBeTruthy();
    expect(second).toBe(first);
  });

  it('una respuesta repartida en varios lotes avisa una vez, solo con el número', async () => {
    const line = (lotId: string, quantity: string) => ({ lotId, quantity });
    transferMock.mockResolvedValue({
      movement: { movementNumber: 'MOV-8' },
      lines: [line('a', '-2'), line('a', '2'), line('b', '-3'), line('b', '3')],
    });
    const { onTransferred } = renderTransfer({ id: 1, itemId: 'item-1' });

    fireEvent.click(screen.getByRole('button', { name: 'Registrar' }));

    await waitFor(() => expect(onTransferred).toHaveBeenCalled());
    expect(onTransferred.mock.calls).toEqual([['MOV-8', false]]);
  });

  it('avisa que ya existía cuando la API responde que no creó el movimiento', async () => {
    transferMock.mockResolvedValue({ movement: { movementNumber: 'MOV-9' }, created: false });
    const { onTransferred } = renderTransfer({ id: 1, itemId: 'item-1' });

    fireEvent.click(screen.getByRole('button', { name: 'Registrar' }));

    await waitFor(() => expect(onTransferred).toHaveBeenCalledWith('MOV-9', true));
  });

  it('cada apertura del formulario envía una clave nueva', async () => {
    transferMock.mockResolvedValue({ movement: { movementNumber: 'MOV-7' } });
    for (const id of [1, 2]) {
      const view = renderTransfer({ id, itemId: 'item-1' });
      fireEvent.click(screen.getByRole('button', { name: 'Registrar' }));
      await waitFor(() => expect(view.onTransferred).toHaveBeenCalled());
      view.unmount();
    }

    const [first, second] = sentKeys();
    expect(first).toBeTruthy();
    expect(second).not.toBe(first);
  });

  it('al cerrar indica si hubo un envío que pudo quedar registrado', async () => {
    transferMock.mockRejectedValue(new Error('red'));
    const { onClose } = renderTransfer({ id: 1, itemId: 'item-1' });

    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(onClose).toHaveBeenLastCalledWith(false);

    fireEvent.click(screen.getByRole('button', { name: 'Registrar' }));
    await screen.findByRole('alert');
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(onClose).toHaveBeenLastCalledWith(true);
  });

  it('con el producto fijado por la fila lo muestra sin buscador', async () => {
    renderTransfer({ id: 1, itemId: 'item-1' });

    expect(await screen.findByDisplayValue('CAB-01 · Cable UTP')).toHaveAttribute('readonly');
    expect(screen.queryByText('Selector')).not.toBeInTheDocument();
  });

  it('desde un técnico solo ofrece los productos que tiene', async () => {
    stockOverviewMock.mockResolvedValue({
      data: [{ id: 'item-9', sku: 'ONU-01', name: 'ONU' }],
    });
    renderTransfer({ id: 1, sourceLocationId: 'loc-tech' });

    expect(stockOverviewMock).toHaveBeenCalledWith(
      expect.objectContaining({ stockLocationId: 'loc-tech' }),
    );
    expect(await screen.findByRole('option', { name: 'ONU-01 · ONU', hidden: true })).toBeTruthy();
  });

  it('propone la bodega principal como destino solo si es única', () => {
    const main = (id: string) =>
      ({
        id,
        type: StockLocationType.MAIN_WAREHOUSE,
        status: StockLocationStatus.ACTIVE,
      }) as StockLocationRecord;

    expect(findOnlyMainWarehouse([main('a')])).toBe('a');
    expect(findOnlyMainWarehouse([main('a'), main('b')])).toBeUndefined();
    expect(findOnlyMainWarehouse([])).toBeUndefined();
  });
});
