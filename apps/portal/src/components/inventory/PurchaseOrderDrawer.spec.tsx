import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PurchaseOrderStatus, PurchaseRequestStatus, PurchaseRequestType } from '@iwana/shared';
import type { PurchaseRequestDetailRecord } from '@/lib/api-client';
import { inventoryApi, purchasingApi } from '@/lib/api-client';
import { triggerBlobDownload } from '@/lib/blob-download';
import { pressVeil } from '@/test-utils/layer-veil';
import { PurchaseOrderDrawer } from './PurchaseOrderDrawer';
import { UNREADABLE_NUMBER_MESSAGE } from './decimal-cents';

jest.mock('./SupplierPicker', () => ({
  SupplierPicker: ({ onChange }: { onChange: (id: string, name: string) => void }) => (
    <button type="button" onClick={() => onChange('party-a', 'Proveedor A')}>
      SupplierPicker
    </button>
  ),
}));

jest.mock('@/lib/blob-download', () => ({
  triggerBlobDownload: jest.fn(),
}));

function buildDetail(): PurchaseRequestDetailRecord {
  return {
    request: {
      id: 'pr-001',
      tenantId: 'tenant-001',
      requestNumber: 'PR-1',
      title: 'Solicitud demo',
      status: PurchaseRequestStatus.APPROVED,
      requestType: PurchaseRequestType.REPLENISHMENT,
      priority: 'NORMAL' as never,
      requestedByUserId: 'user-1',
      requestingArea: null,
      justification: null,
      operationalRefType: null,
      operationalRefId: null,
      exceptionReason: null,
      approvedByUserId: 'user-1',
      neededByDate: '2026-09-20',
      notes: null,
      createdAt: '2026-07-01T00:00:00.000Z',
      updatedAt: '2026-07-01T00:00:00.000Z',
    },
    lines: [
      {
        id: 'line-a',
        tenantId: 'tenant-001',
        purchaseRequestId: 'pr-001',
        sourceKind: 'INVENTORY_ITEM' as never,
        inventoryItemId: 'item-a',
        freeTextDescription: null,
        quantityRequested: '2.00',
        unitOfMeasure: 'unidad',
        suggestedPartyRefId: null,
        lineStatus: 'AWARDED' as never,
        notes: null,
        createdAt: '2026-07-01T00:00:00.000Z',
        updatedAt: '2026-07-01T00:00:00.000Z',
      },
      {
        id: 'line-b',
        tenantId: 'tenant-001',
        purchaseRequestId: 'pr-001',
        sourceKind: 'INVENTORY_ITEM' as never,
        inventoryItemId: 'item-b',
        freeTextDescription: null,
        quantityRequested: '1.00',
        unitOfMeasure: 'unidad',
        suggestedPartyRefId: null,
        lineStatus: 'AWARDED' as never,
        notes: null,
        createdAt: '2026-07-01T00:00:00.000Z',
        updatedAt: '2026-07-01T00:00:00.000Z',
      },
    ],
    quotes: [
      {
        id: 'quote-a',
        tenantId: 'tenant-001',
        purchaseRequestId: 'pr-001',
        partyRefId: 'party-a',
        quoteNumber: 'Q-A',
        amount: '16000.00',
        shippingCost: '0.00',
        currency: 'COP',
        validUntil: null,
        notes: null,
        lines: [
          {
            id: 'ql-a',
            tenantId: 'tenant-001',
            supplierQuoteId: 'quote-a',
            purchaseRequestLineId: 'line-a',
            quantity: '2.00',
            unitCost: '8000.00',
            lineAmount: '16000.00',
            createdAt: '2026-07-01T00:00:00.000Z',
            updatedAt: '2026-07-01T00:00:00.000Z',
          },
        ],
        createdAt: '2026-07-01T00:00:00.000Z',
        updatedAt: '2026-07-01T00:00:00.000Z',
      },
      {
        id: 'quote-b',
        tenantId: 'tenant-001',
        purchaseRequestId: 'pr-001',
        partyRefId: 'party-b',
        quoteNumber: 'Q-B',
        amount: '1050000.00',
        shippingCost: '0.00',
        currency: 'COP',
        validUntil: null,
        notes: null,
        lines: [
          {
            id: 'ql-b',
            tenantId: 'tenant-001',
            supplierQuoteId: 'quote-b',
            purchaseRequestLineId: 'line-b',
            quantity: '1.00',
            unitCost: '1050000.00',
            lineAmount: '1050000.00',
            createdAt: '2026-07-01T00:00:00.000Z',
            updatedAt: '2026-07-01T00:00:00.000Z',
          },
        ],
        createdAt: '2026-07-01T00:00:00.000Z',
        updatedAt: '2026-07-01T00:00:00.000Z',
      },
    ],
    awards: [
      {
        id: 'award-a',
        tenantId: 'tenant-001',
        purchaseRequestLineId: 'line-a',
        supplierQuoteId: 'quote-a',
        awardedPartyRefId: 'party-a',
        awardedQuantity: '2.00',
        awardNotes: null,
        createdAt: '2026-07-01T00:00:00.000Z',
        updatedAt: '2026-07-01T00:00:00.000Z',
      },
      {
        id: 'award-b',
        tenantId: 'tenant-001',
        purchaseRequestLineId: 'line-b',
        supplierQuoteId: 'quote-b',
        awardedPartyRefId: 'party-b',
        awardedQuantity: '1.00',
        awardNotes: null,
        createdAt: '2026-07-01T00:00:00.000Z',
        updatedAt: '2026-07-01T00:00:00.000Z',
      },
    ],
    orders: [],
    estimatedAmount: 1066000,
    approvalPolicy: {
      canApprove: true,
      requiresException: false,
      blockingReason: null,
      approvalLevel: 'BUYER',
    },
    rfq: null,
  };
}

/** El producto se busca en el servidor: se escribe y se elige el resultado. */
async function pickCable(user: ReturnType<typeof userEvent.setup>) {
  jest.spyOn(inventoryApi, 'searchItemsForPicker').mockResolvedValue({
    data: [{ id: 'item-a', label: 'Cable', sublabel: 'SKU-A' }],
    total: 1,
  } as never);
  await user.type(screen.getByRole('combobox', { name: 'Producto' }), 'Cable');
  await user.click(await screen.findByRole('option', { name: /Cable/ }));
}

describe('PurchaseOrderDrawer', () => {
  it('muestra preview batch y envía orders[] (CA-20-01/06)', async () => {
    const user = userEvent.setup();
    const onCreateOrder = jest.fn().mockResolvedValue(undefined);
    const onOrderCreated = jest.fn();
    const detail = buildDetail();

    render(
      <PurchaseOrderDrawer
        open
        request={detail.request}
        detail={detail}
        items={[
          {
            id: 'item-a',
            sku: 'SKU-A',
            name: 'Cable',
          } as never,
          {
            id: 'item-b',
            sku: 'SKU-B',
            name: 'Switch',
          } as never,
        ]}
        supplierLabels={{ 'party-a': 'Proveedor A', 'party-b': 'Proveedor B' }}
        latestOrder={null}
        createError={null}
        isSubmittingOrder={false}
        onClose={jest.fn()}
        onCreateOrder={onCreateOrder}
        onOrderCreated={onOrderCreated}
      />,
    );

    expect(screen.getByText(/Órdenes de compra desde adjudicación/i)).toBeInTheDocument();
    expect(screen.getByText('Proveedor A')).toBeInTheDocument();
    expect(screen.getByText('Proveedor B')).toBeInTheDocument();
    // Ortografía (P3-11): «órdenes» lleva tilde.
    expect(
      screen.getByText(/Se generarán 2 órdenes \(una por proveedor adjudicado\)/),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Generar 2 órdenes/i }));

    expect(onCreateOrder).toHaveBeenCalledWith(
      expect.objectContaining({
        purchaseRequestId: 'pr-001',
        orders: expect.arrayContaining([
          expect.objectContaining({
            partyRefId: 'party-a',
            expectedDeliveryDate: '2026-09-20',
            lines: [
              expect.objectContaining({
                purchaseRequestLineId: 'line-a',
                unitCost: 8000,
              }),
            ],
          }),
          expect.objectContaining({
            partyRefId: 'party-b',
            expectedDeliveryDate: '2026-09-20',
          }),
        ]),
      }),
    );
    expect(onOrderCreated).not.toHaveBeenCalled();
    expect(await screen.findByText(/2 órdenes de compra generadas/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Generar \d/ })).not.toBeInTheDocument();
  });

  it('D10: el costo ya adjudicado no se edita; solo el que falta', () => {
    const detail = buildDetail();
    // «line-b» queda sin cotización ni costo congelado: es la única que se captura.
    detail.quotes = [detail.quotes[0]!];
    detail.awards = [detail.awards[0]!, { ...detail.awards[1]!, supplierQuoteId: null }];

    render(
      <PurchaseOrderDrawer
        open
        request={detail.request}
        detail={detail}
        items={[]}
        latestOrder={null}
        createError={null}
        isSubmittingOrder={false}
        onClose={jest.fn()}
        onCreateOrder={jest.fn()}
      />,
    );

    const [awarded, missing] = screen.getAllByLabelText('Costo unitario');
    expect(awarded).toHaveAttribute('readonly');
    expect(missing).not.toHaveAttribute('readonly');
    fireEvent.change(missing!, { target: { value: '500' } });
    expect(missing).not.toHaveAttribute('readonly');

    fireEvent.change(missing!, { target: { value: '1.000' } });
    expect(missing).toHaveValue(1);
    expect(screen.getByText(UNREADABLE_NUMBER_MESSAGE)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Generar 2 órdenes/ })).toBeDisabled();
  });

  it('tras generar ofrece la descarga del PDF de la orden única (Fase 31)', async () => {
    const user = userEvent.setup();
    const single = buildDetail();
    single.lines = [single.lines[0]!];
    single.quotes = [single.quotes[0]!];
    single.awards = [single.awards[0]!];
    const onCreateOrder = jest
      .fn()
      .mockResolvedValue([{ id: 'po-001', orderNumber: 'PO-000001', status: 'APPROVED' }]);
    const downloadPdf = jest
      .spyOn(purchasingApi, 'downloadPurchaseOrderPdf')
      .mockResolvedValue({ blob: new Blob(['%PDF']), filename: 'PO-000001-orden-compra.pdf' });

    render(
      <PurchaseOrderDrawer
        open
        request={single.request}
        detail={single}
        items={[{ id: 'item-a', sku: 'SKU-A', name: 'Cable' } as never]}
        supplierLabels={{ 'party-a': 'Proveedor A' }}
        latestOrder={null}
        createError={null}
        isSubmittingOrder={false}
        onClose={jest.fn()}
        onCreateOrder={onCreateOrder}
        onOrderCreated={jest.fn()}
      />,
    );

    await user.click(screen.getByRole('button', { name: /Generar 1 orden/i }));
    const downloadButton = await screen.findByRole('button', { name: 'Descargar PDF' });
    await user.click(downloadButton);

    expect(downloadPdf).toHaveBeenCalledWith('po-001');
    expect(triggerBlobDownload).toHaveBeenCalledWith(
      expect.any(Blob),
      'PO-000001-orden-compra.pdf',
    );
    downloadPdf.mockRestore();
  });

  it('tras generar varias órdenes ofrece la descarga en ZIP por solicitud (Fase 31)', async () => {
    const user = userEvent.setup();
    const detail = buildDetail();
    const onCreateOrder = jest.fn().mockResolvedValue([
      { id: 'po-001', orderNumber: 'PO-000001', status: 'APPROVED' },
      { id: 'po-002', orderNumber: 'PO-000002', status: 'APPROVED' },
    ]);
    const downloadZip = jest
      .spyOn(purchasingApi, 'downloadRequestOrdersZip')
      .mockResolvedValue({ blob: new Blob(['PK']), filename: 'PR-1-ordenes.zip' });

    render(
      <PurchaseOrderDrawer
        open
        request={detail.request}
        detail={detail}
        items={[
          { id: 'item-a', sku: 'SKU-A', name: 'Cable' } as never,
          { id: 'item-b', sku: 'SKU-B', name: 'Switch' } as never,
        ]}
        supplierLabels={{ 'party-a': 'Proveedor A', 'party-b': 'Proveedor B' }}
        latestOrder={null}
        createError={null}
        isSubmittingOrder={false}
        onClose={jest.fn()}
        onCreateOrder={onCreateOrder}
        onOrderCreated={jest.fn()}
      />,
    );

    await user.click(screen.getByRole('button', { name: /Generar 2 órdenes/i }));
    const downloadButton = await screen.findByRole('button', { name: 'Descargar todos (ZIP)' });
    await user.click(downloadButton);

    expect(downloadZip).toHaveBeenCalledWith('pr-001');
    expect(triggerBlobDownload).toHaveBeenCalledWith(expect.any(Blob), 'PR-1-ordenes.zip');
    downloadZip.mockRestore();
  });

  it('precarga entrega esperada desde la fecha requerida de la solicitud', () => {
    const detail = buildDetail();
    detail.request.neededByDate = '2026-09-20T00:00:00.000Z';

    render(
      <PurchaseOrderDrawer
        open
        request={detail.request}
        detail={detail}
        items={[{ id: 'item-a', sku: 'SKU-A', name: 'Cable' } as never]}
        supplierLabels={{ 'party-a': 'Proveedor A', 'party-b': 'Proveedor B' }}
        latestOrder={null}
        createError={null}
        isSubmittingOrder={false}
        onClose={jest.fn()}
        onCreateOrder={jest.fn()}
        onOrderCreated={jest.fn()}
      />,
    );

    expect(screen.getByRole('button', { name: /Entrega esperada/i })).toHaveTextContent(
      '20/09/2026',
    );
  });

  it('no navega si el create falla (CA-22-01)', async () => {
    const user = userEvent.setup();
    const onCreateOrder = jest.fn().mockRejectedValue(new Error('falló'));
    const onOrderCreated = jest.fn();
    const detail = buildDetail();

    render(
      <PurchaseOrderDrawer
        open
        request={detail.request}
        detail={detail}
        items={[{ id: 'item-a', sku: 'SKU-A', name: 'Cable' } as never]}
        supplierLabels={{ 'party-a': 'Proveedor A', 'party-b': 'Proveedor B' }}
        latestOrder={null}
        createError="No fue posible crear las órdenes"
        isSubmittingOrder={false}
        onClose={jest.fn()}
        onCreateOrder={onCreateOrder}
        onOrderCreated={onOrderCreated}
      />,
    );

    await user.click(screen.getByRole('button', { name: /Generar 2 órdenes/i }));
    expect(onOrderCreated).not.toHaveBeenCalled();
    expect(screen.getByText('No fue posible crear las órdenes de compra')).toBeInTheDocument();
  });
});

describe('PurchaseOrderDrawer — guarda del velo (§3.16, req. 5)', () => {
  function renderManual(onClose: () => void) {
    render(
      <PurchaseOrderDrawer
        open
        request={buildDetail().request}
        items={[]}
        latestOrder={null}
        createError={null}
        isSubmittingOrder={false}
        onClose={onClose}
        onCreateOrder={jest.fn()}
        onOrderCreated={jest.fn()}
      />,
    );
  }

  it('sin cambios el velo cierra el diálogo', () => {
    const onClose = jest.fn();
    renderManual(onClose);
    pressVeil();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('con un campo tocado el velo no cierra el diálogo', async () => {
    const onClose = jest.fn();
    renderManual(onClose);
    await userEvent.type(screen.getByLabelText('Notas'), 'urgente');
    pressVeil();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('«Agregar línea» cambia el borrador sin despachar input: marca la capa y el velo no cierra', async () => {
    const onClose = jest.fn();
    renderManual(onClose);
    await userEvent.click(screen.getByRole('button', { name: 'Agregar línea' }));
    expect(screen.getAllByLabelText('Producto')).toHaveLength(2);
    pressVeil();
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('PurchaseOrderDrawer — un solo envío a la vez (D4)', () => {
  const pending = () => jest.fn(() => new Promise<void>(() => undefined));

  function renderDrawer(onCreateOrder: jest.Mock, detail?: PurchaseRequestDetailRecord) {
    render(
      <PurchaseOrderDrawer
        open
        request={buildDetail().request}
        {...(detail ? { detail } : {})}
        items={[{ id: 'item-a', sku: 'SKU-A', name: 'Cable' } as never]}
        latestOrder={null}
        createError={null}
        isSubmittingOrder={false}
        onClose={jest.fn()}
        onCreateOrder={onCreateOrder}
      />,
    );
  }

  it('la orden manual no se puede enviar dos veces', async () => {
    const user = userEvent.setup();
    const onCreateOrder = pending();
    renderDrawer(onCreateOrder);

    await user.click(screen.getByRole('button', { name: 'SupplierPicker' }));
    await pickCable(user);
    const submit = screen.getByRole('button', { name: 'Generar orden de compra' });
    await user.click(submit);
    await user.click(submit);

    expect(onCreateOrder).toHaveBeenCalledTimes(1);
  });

  it('las órdenes desde adjudicación no se pueden enviar dos veces', async () => {
    const user = userEvent.setup();
    const onCreateOrder = pending();
    renderDrawer(onCreateOrder, buildDetail());

    const submit = screen.getByRole('button', { name: /Generar 2 órdenes/ });
    await user.click(submit);
    await user.click(submit);

    expect(onCreateOrder).toHaveBeenCalledTimes(1);
  });
});

describe('PurchaseOrderDrawer — orden fuera de la adjudicación', () => {
  const warning = 'La orden quedará pendiente de aprobación';

  function renderDrawer(onCreateOrder: jest.Mock, detail?: PurchaseRequestDetailRecord) {
    render(
      <PurchaseOrderDrawer
        open
        request={buildDetail().request}
        {...(detail ? { detail } : {})}
        items={[{ id: 'item-a', sku: 'SKU-A', name: 'Cable' } as never]}
        latestOrder={null}
        createError={null}
        isSubmittingOrder={false}
        onClose={jest.fn()}
        onCreateOrder={onCreateOrder}
      />,
    );
  }

  it('lo avisa antes de crearla y el éxito refleja el estado que devuelve el servidor', async () => {
    const user = userEvent.setup();
    const onCreateOrder = jest
      .fn()
      .mockResolvedValue([
        { id: 'po-9', orderNumber: 'PO-000009', status: PurchaseOrderStatus.PENDING_APPROVAL },
      ]);
    renderDrawer(onCreateOrder);

    expect(screen.getByText(warning)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'SupplierPicker' }));
    await pickCable(user);
    await user.click(screen.getByRole('button', { name: 'Generar orden de compra' }));

    expect(
      await screen.findByText(
        'Quedó pendiente de aprobación: otra persona debe aprobarla antes de recibir mercancía.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Ir a recepciones' })).not.toBeInTheDocument();
    expect(screen.queryByText(warning)).not.toBeInTheDocument();
  });

  it('«1.000» no se lee como 1: lo señala y no deja crear la orden', async () => {
    const user = userEvent.setup();
    renderDrawer(jest.fn());
    await user.click(screen.getByRole('button', { name: 'SupplierPicker' }));
    await pickCable(user);

    fireEvent.change(screen.getByLabelText('Cantidad'), { target: { value: '1.000' } });

    expect(screen.getByText(UNREADABLE_NUMBER_MESSAGE)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Generar orden de compra' })).toBeDisabled();
  });

  it('desde adjudicaciones no avisa y ofrece ir a recepciones', async () => {
    const user = userEvent.setup();
    const onCreateOrder = jest
      .fn()
      .mockResolvedValue([{ id: 'po-1', status: PurchaseOrderStatus.APPROVED }]);
    renderDrawer(onCreateOrder, buildDetail());

    expect(screen.queryByText(warning)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Generar 2 órdenes/ }));

    expect(await screen.findByRole('button', { name: 'Ir a recepciones' })).toBeInTheDocument();
  });
});

describe('PurchaseOrderDrawer · orden manual', () => {
  it('busca el producto en el servidor, no solo entre los que ya están en pantalla', () => {
    const detail = buildDetail();
    render(
      <PurchaseOrderDrawer
        open
        request={detail.request}
        items={[]}
        latestOrder={null}
        createError={null}
        isSubmittingOrder={false}
        onClose={jest.fn()}
        onCreateOrder={jest.fn()}
      />,
    );

    expect(screen.getByRole('combobox', { name: 'Producto' })).toHaveAttribute(
      'placeholder',
      'Buscar producto por nombre o SKU',
    );
  });
});

describe('PurchaseOrderDrawer · orden manual desde la solicitud', () => {
  const base = buildDetail();
  const detail: PurchaseRequestDetailRecord = {
    ...base,
    quotes: [],
    awards: [],
    lines: [
      { ...base.lines[0]!, quantityRequested: '7.00', lineStatus: 'OPEN' as never },
      { ...base.lines[1]!, lineStatus: 'ORDERED' as never },
    ],
  };

  function renderManual(
    onCreateOrder = jest.fn().mockResolvedValue([]),
    createError?: string,
    lines = detail.lines,
  ) {
    render(
      <PurchaseOrderDrawer
        open
        request={detail.request}
        detail={{ ...detail, lines }}
        items={[{ id: 'item-a', sku: 'SKU-A', name: 'Cable' } as never]}
        latestOrder={null}
        createError={createError ?? null}
        isSubmittingOrder={false}
        onClose={jest.fn()}
        onCreateOrder={onCreateOrder}
      />,
    );
    return onCreateOrder;
  }

  async function send(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getByRole('button', { name: 'SupplierPicker' }));
    await user.click(screen.getByRole('button', { name: 'Generar orden de compra' }));
  }

  it('precarga lo que falta por ordenar y envía la línea de la solicitud', async () => {
    const user = userEvent.setup();
    const onCreateOrder = renderManual();

    expect(screen.getAllByLabelText('Cantidad')).toHaveLength(1);
    expect(screen.getByLabelText('Cantidad')).toHaveValue(7);
    await send(user);

    expect(onCreateOrder).toHaveBeenCalledWith(
      expect.objectContaining({
        lines: [{ itemId: 'item-a', purchaseRequestLineId: 'line-a', quantity: 7, unitCost: 0 }],
      }),
    );
  });

  it('con un producto ajeno a la solicitud la línea va sin ella', async () => {
    const user = userEvent.setup();
    const onCreateOrder = renderManual();
    jest.spyOn(inventoryApi, 'searchItemsForPicker').mockResolvedValue({
      data: [{ id: 'item-z', label: 'Antena', sublabel: 'SKU-Z' }],
      total: 1,
    } as never);

    await user.clear(screen.getByRole('combobox', { name: 'Producto' }));
    await user.type(screen.getByRole('combobox', { name: 'Producto' }), 'Antena');
    await user.click(await screen.findByRole('option', { name: /Antena/ }));
    await send(user);

    expect(onCreateOrder.mock.calls[0]![0].lines).toEqual([
      { itemId: 'item-z', quantity: 7, unitCost: 0 },
    ]);
  });

  it('propone lo solicitado menos lo ordenado y omite la línea sin nada por ordenar', () => {
    renderManual(jest.fn(), undefined, [
      { ...detail.lines[0]!, orderedQuantity: '4.50' },
      { ...detail.lines[1]!, lineStatus: 'OPEN' as never, orderedQuantity: '1.00' },
    ]);

    expect(screen.getAllByLabelText('Cantidad')).toHaveLength(1);
    expect(screen.getByLabelText('Cantidad')).toHaveValue(2.5);
  });

  it('tras generar deja solo el resultado: no se puede reenviar lo mismo', async () => {
    renderManual(jest.fn().mockResolvedValue([{ id: 'po-1', status: 'PENDING_APPROVAL' }]));
    await send(userEvent.setup());

    expect(await screen.findByText(/Orden de compra generada/)).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Generar orden de compra' }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Agregar/ })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Cantidad')).not.toBeInTheDocument();
  });

  it('el rechazo del servidor se ve en el formulario sin perder lo escrito', () => {
    renderManual(jest.fn(), 'La cantidad de la orden supera lo solicitado.');

    expect(screen.getByText('La cantidad de la orden supera lo solicitado.')).toBeInTheDocument();
    expect(screen.getByLabelText('Cantidad')).toHaveValue(7);
  });
});
