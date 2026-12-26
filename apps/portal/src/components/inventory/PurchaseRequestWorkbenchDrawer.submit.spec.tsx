import { randomUUID } from 'node:crypto';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { PurchaseOrderStatus, PurchaseRequestStatus } from '@iwana/shared';
import type { ReceivePurchaseOrderDto } from '@/lib/api-client';
import { PurchaseRequestWorkbenchDrawer } from './PurchaseRequestWorkbenchDrawer';

jest.mock('./GoodsReceiptPanel', () => ({
  GoodsReceiptPanel: ({
    onSubmit,
  }: {
    onSubmit: (payload: ReceivePurchaseOrderDto) => Promise<boolean>;
  }) => (
    <button
      type="button"
      onClick={() => void onSubmit({ destinationLocationId: 'loc-1', lines: [] })}
    >
      Registrar
    </button>
  ),
}));

jest.mock('./AwardMatrixPanel', () => ({
  AwardMatrixPanel: ({
    onSubmit,
    onDirectAward,
  }: {
    onSubmit: (drafts: unknown[]) => Promise<void>;
    onDirectAward: (draft: unknown) => Promise<void>;
  }) => {
    const draft = { purchaseRequestLineId: 'line-1', awardedQuantity: '1.00' };
    return (
      <>
        <button type="button" onClick={() => void onSubmit([draft])}>
          Adjudicar y continuar
        </button>
        <button
          type="button"
          onClick={() => void onDirectAward(draft).catch(() => mockDirectFailed())}
        >
          Adjudicar sin cotización
        </button>
      </>
    );
  },
}));

jest.mock('./SupplierPicker', () => ({
  SupplierPicker: ({ onChange }: { onChange: (id: string, name: string) => void }) => (
    <button type="button" onClick={() => onChange('supplier-1', 'Proveedor Alfa')}>
      Elegir proveedor
    </button>
  ),
}));

const mockDirectFailed = jest.fn();
const noop = jest.fn();
const onSelectOrder = jest.fn().mockResolvedValue(undefined);
const detail = {
  request: { id: 'req-1', status: PurchaseRequestStatus.APPROVED },
  lines: [],
  quotes: [],
  awards: [],
  orders: [{ id: 'po-1', purchaseRequestId: 'req-1', status: PurchaseOrderStatus.APPROVED }],
  approvalPolicy: { canApprove: false, requiresException: false, blockingReason: null },
};

const props = {
  detail: detail as never,
  items: [],
  catalogOptions: [],
  locations: [],
  latestOrder: null,
  latestOrderLines: [],
  latestReceipt: null,
  activeTab: 'receipts' as const,
  onActiveTabChange: noop,
  isLoading: false,
  error: null,
  supplierSummary: null,
  supplierLoading: false,
  supplierError: null,
  isSubmittingUpdateLines: false,
  updateLinesError: null,
  onUpdateLines: noop,
  isSubmittingQuote: false,
  isSubmittingApprove: false,
  isSubmittingAwards: false,
  isSubmittingReject: false,
  isSubmittingCancel: false,
  isSubmittingReceipt: false,
  isSubmittingApproveOrder: false,
  isSubmittingCancelOrder: false,
  isSubmittingCloseOrder: false,
  quoteError: null,
  approveError: null,
  awardsError: null,
  rejectError: null,
  cancelError: null,
  receiptError: null,
  approveOrderError: null,
  cancelOrderError: null,
  closeOrderError: null,
  onClose: noop,
  onAddQuote: noop,
  onUpdateQuote: noop,
  onApprove: noop,
  onCreateAwards: noop,
  onRevokeAward: noop,
  onReject: noop,
  onCancel: noop,
  onLoadSupplier: noop,
  onOpenOrderFlow: noop,
  onSelectOrder,
  onRefreshDetail: noop,
  onEditRequest: noop,
  onApproveOrder: noop,
  onCancelOrder: noop,
  onCloseOrder: noop,
};

const submit = () =>
  act(async () => fireEvent.click(screen.getByRole('button', { name: 'Registrar' })));

describe('Recepción de una orden · clave de reintento', () => {
  const onReceiveOrder = jest.fn();
  const keys = () => onReceiveOrder.mock.calls.map((call) => call[1].idempotencyKey);

  beforeEach(() => {
    jest.clearAllMocks();
    // jsdom no trae `crypto.randomUUID`.
    Object.defineProperty(globalThis.crypto, 'randomUUID', {
      configurable: true,
      value: randomUUID,
    });
  });

  it('conserva la clave mientras no se guarde y la renueva al guardar', async () => {
    onReceiveOrder
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(true);
    render(
      <PurchaseRequestWorkbenchDrawer {...props} open onReceiveOrder={onReceiveOrder as never} />,
    );

    await submit();
    await submit();
    await submit();

    const [first, retry, next] = keys();
    expect(first).toEqual(expect.any(String));
    expect(retry).toBe(first);
    expect(next).not.toBe(first);
  });

  it('al cerrar con un intento sin guardar vuelve a leer la orden y empieza otra clave', async () => {
    onReceiveOrder.mockResolvedValue(false);
    const view = (open: boolean) => (
      <PurchaseRequestWorkbenchDrawer
        {...props}
        open={open}
        onReceiveOrder={onReceiveOrder as never}
      />
    );
    const { rerender } = render(view(true));
    await submit();

    await act(async () => rerender(view(false)));
    expect(onSelectOrder).toHaveBeenCalledWith('po-1');

    await act(async () => rerender(view(true)));
    await submit();

    const [first, second] = keys();
    expect(second).not.toBe(first);
  });
});

describe('Adjudicación desde la solicitud (D3)', () => {
  it.each([
    [false, 0],
    [true, 1],
  ])('si guardar resulta %s abre las órdenes %d veces', async (saved, times) => {
    const onOpenOrderFlow = jest.fn();
    render(
      <PurchaseRequestWorkbenchDrawer
        {...props}
        activeTab="awards"
        open
        onCreateAwards={jest.fn().mockResolvedValue(saved)}
        onOpenOrderFlow={onOpenOrderFlow}
        onReceiveOrder={noop}
      />,
    );

    await act(async () =>
      fireEvent.click(screen.getByRole('button', { name: 'Adjudicar y continuar' })),
    );

    expect(onOpenOrderFlow).toHaveBeenCalledTimes(times);
  });

  it('una adjudicación directa que no se guarda avisa al panel', async () => {
    render(
      <PurchaseRequestWorkbenchDrawer
        {...props}
        activeTab="awards"
        open
        onCreateAwards={jest.fn().mockResolvedValue(false)}
        onReceiveOrder={noop}
      />,
    );

    await act(async () =>
      fireEvent.click(screen.getByRole('button', { name: 'Adjudicar sin cotización' })),
    );

    expect(mockDirectFailed).toHaveBeenCalled();
  });
});

describe('Cotización manual (D4)', () => {
  const draftDetail = {
    ...detail,
    request: { id: 'req-1', status: PurchaseRequestStatus.DRAFT },
    orders: [],
  };
  const amount = () => screen.getByLabelText('Monto');

  function fillQuote(onAddQuote: jest.Mock) {
    render(
      <PurchaseRequestWorkbenchDrawer
        {...props}
        detail={draftDetail as never}
        activeTab="cotizar"
        open
        onAddQuote={onAddQuote}
        onReceiveOrder={noop}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Elegir proveedor', hidden: true }));
    fireEvent.change(screen.getByLabelText(/Número de cotización/), { target: { value: 'C-1' } });
    fireEvent.change(amount(), { target: { value: '1000' } });
    return screen.getByRole('button', { name: 'Registrar cotización' });
  }

  it.each([
    [true, null],
    [false, 1000],
  ])('no se envía dos veces; si guardar resulta %s el monto queda en %s', async (saved, value) => {
    let finish: (result: boolean) => void = () => undefined;
    const onAddQuote = jest.fn(
      () =>
        new Promise<boolean>((resolve) => {
          finish = resolve;
        }),
    );
    const submit = fillQuote(onAddQuote);

    fireEvent.click(submit);
    fireEvent.click(submit);
    expect(onAddQuote).toHaveBeenCalledTimes(1);

    await act(async () => finish(saved));

    expect(amount()).toHaveValue(value);
  });
});
