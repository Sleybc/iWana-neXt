import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PurchaseRequestStatus, PurchaseRequestType } from '@iwana/shared';
import type { PurchaseRequestDetailRecord } from '@/lib/api-client';
import { purchasingApi } from '@/lib/api-client';
import { triggerBlobDownload } from '@/lib/blob-download';
import { pressVeil } from '@/test-utils/layer-veil';
import { PurchaseOrderDrawer } from './PurchaseOrderDrawer';

jest.mock('./SupplierPicker', () => ({
  SupplierPicker: () => <div>SupplierPicker</div>,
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
