import {
  PurchaseOrderStatus,
  PurchaseRequestAwardCoverage,
  PurchaseRequestLineSourceKind,
  PurchaseRequestLineStatus,
  PurchaseRequestStatus,
  PurchaseRequestType,
} from '@iwana/shared';
import type { PurchaseRequestDetailRecord } from '@/lib/api-client';
import {
  canVisitPurchaseWorkbenchPhase,
  getCotizarPrimarySection,
  getPurchaseNextAction,
  getPurchaseWorkbenchPhase,
  getSuggestedPurchaseWorkbenchPhase,
  PURCHASE_WORKBENCH_PHASE_LABELS,
  PURCHASE_WORKBENCH_PHASE_TABS,
  PURCHASE_WORKBENCH_TAB_LABELS,
  resolveTabForPurchaseWorkbenchPhase,
} from './purchase-workbench';

function buildDetail(
  overrides: Partial<PurchaseRequestDetailRecord['request']> = {},
  extras: Partial<
    Pick<PurchaseRequestDetailRecord, 'lines' | 'awards' | 'orders' | 'approvalPolicy'>
  > = {},
): PurchaseRequestDetailRecord {
  return {
    request: {
      id: 'req-1',
      tenantId: 'tenant-1',
      requestNumber: 'SC-001',
      title: 'Reposición',
      status: PurchaseRequestStatus.PENDING_QUOTES,
      requestType: PurchaseRequestType.REPLENISHMENT,
      priority: 'NORMAL' as PurchaseRequestDetailRecord['request']['priority'],
      requestedByUserId: 'user-1',
      requestingArea: 'Operaciones',
      justification: null,
      operationalRefType: null,
      operationalRefId: null,
      exceptionReason: null,
      approvedByUserId: null,
      neededByDate: null,
      notes: null,
      createdAt: '2026-06-01T00:00:00.000Z',
      updatedAt: '2026-06-01T00:00:00.000Z',
      ...overrides,
    },
    lines: extras.lines ?? [],
    quotes: [],
    awards: extras.awards ?? [],
    orders: extras.orders ?? [],
    estimatedAmount: 0,
    approvalPolicy: extras.approvalPolicy ?? {
      canApprove: false,
      requiresException: false,
      blockingReason: null,
      approvalLevel: 'MANAGER',
    },
    rfq: null,
  };
}

describe('purchase-workbench', () => {
  it('incluye la pestaña de adjudicación entre aprobación y órdenes', () => {
    expect(PURCHASE_WORKBENCH_TAB_LABELS.awards).toBe('Adjudicación');
    const tabs = Object.keys(PURCHASE_WORKBENCH_TAB_LABELS);
    expect(tabs.indexOf('awards')).toBe(tabs.indexOf('approval') + 1);
    expect(tabs.indexOf('orders')).toBe(tabs.indexOf('awards') + 1);
  });

  it('sugiere cotizar cuando la solicitud está pendiente de cotizaciones', () => {
    const action = getPurchaseNextAction(buildDetail());
    expect(action).toEqual({
      message: 'Registra al menos una cotización para poder seguir.',
      suggestedTab: 'cotizar',
    });
  });

  it('sugiere cotizar cuando la solicitud está en borrador', () => {
    const action = getPurchaseNextAction(buildDetail({ status: PurchaseRequestStatus.DRAFT }));
    expect(action).toEqual({
      message: 'Puedes abrir una ronda de cotización o registrar una cotización sin ronda formal.',
      suggestedTab: 'cotizar',
    });
  });

  it('expone la pestaña Cotizar entre líneas y aprobación', () => {
    expect(PURCHASE_WORKBENCH_TAB_LABELS.cotizar).toBe('Cotizar');
    const tabs = Object.keys(PURCHASE_WORKBENCH_TAB_LABELS);
    expect(tabs.indexOf('cotizar')).toBe(tabs.indexOf('lines') + 1);
    expect(tabs.indexOf('approval')).toBe(tabs.indexOf('cotizar') + 1);
    expect(tabs).not.toContain('rfq');
    expect(tabs).not.toContain('quotes');
  });

  it('sugiere recepción cuando hay OC pendiente', () => {
    const action = getPurchaseNextAction(
      buildDetail(
        {
          status: PurchaseRequestStatus.CONVERTED_TO_PO,
        },
        {
          orders: [
            {
              id: 'po-1',
              tenantId: 'tenant-1',
              orderNumber: 'PO-0001',
              purchaseRequestId: 'req-1',
              partyRefId: 'supplier-1',
              status: PurchaseOrderStatus.APPROVED,
              expectedDeliveryDate: null,
              approvedByUserId: null,
              cancellationReason: null,
              cancelledByUserId: null,
              closedByUserId: null,
              notes: null,
              createdAt: '2026-06-01T00:00:00.000Z',
              updatedAt: '2026-06-01T00:00:00.000Z',
            },
          ],
        },
      ),
    );

    expect(action?.suggestedTab).toBe('receipts');
  });

  it('afirma estados terminales sin sugerir el siguiente paso', () => {
    expect(getPurchaseNextAction(buildDetail({ status: PurchaseRequestStatus.REJECTED }))).toEqual({
      message: 'Esta solicitud fue rechazada. No hay más pasos en esta solicitud.',
      suggestedTab: 'summary',
      terminal: true,
    });
    expect(getPurchaseNextAction(buildDetail({ status: PurchaseRequestStatus.CANCELLED }))).toEqual(
      {
        message: 'Esta solicitud fue cancelada. No hay más pasos en esta solicitud.',
        suggestedTab: 'summary',
        terminal: true,
      },
    );
  });

  it('no da por recibida la mercancía de una solicitud cerrada con faltantes', () => {
    expect(
      getPurchaseNextAction(
        buildDetail({
          status: PurchaseRequestStatus.CONVERTED_TO_PO,
          closedWithShortage: true,
        }),
      )?.message,
    ).toBe('La orden se cerró con faltantes. El flujo de esta solicitud está cerrado.');
  });

  it('afirma cierre cuando la OC ya está recibida', () => {
    const action = getPurchaseNextAction(
      buildDetail(
        {
          status: PurchaseRequestStatus.CONVERTED_TO_PO,
        },
        {
          orders: [
            {
              id: 'po-1',
              tenantId: 'tenant-1',
              orderNumber: 'PO-0001',
              purchaseRequestId: 'req-1',
              partyRefId: 'supplier-1',
              status: PurchaseOrderStatus.FULLY_RECEIVED,
              expectedDeliveryDate: null,
              approvedByUserId: null,
              cancellationReason: null,
              cancelledByUserId: null,
              closedByUserId: null,
              notes: null,
              createdAt: '2026-06-01T00:00:00.000Z',
              updatedAt: '2026-06-01T00:00:00.000Z',
            },
          ],
        },
      ),
    );

    expect(action).toEqual({
      message: 'La mercancía ya fue recibida. El flujo de esta solicitud está cerrado.',
      suggestedTab: 'receipts',
      terminal: true,
    });
  });

  it('sugiere adjudicación cuando hay líneas awardables pendientes', () => {
    const action = getPurchaseNextAction(
      buildDetail(
        {
          status: PurchaseRequestStatus.APPROVED,
        },
        {
          lines: [
            {
              id: 'line-1',
              tenantId: 'tenant-1',
              purchaseRequestId: 'req-1',
              sourceKind: PurchaseRequestLineSourceKind.INVENTORY_ITEM,
              inventoryItemId: 'item-1',
              freeTextDescription: null,
              quantityRequested: '10',
              unitOfMeasure: 'unidad',
              suggestedPartyRefId: null,
              lineStatus: PurchaseRequestLineStatus.OPEN,
              notes: null,
              createdAt: '2026-06-01T00:00:00.000Z',
              updatedAt: '2026-06-01T00:00:00.000Z',
            },
          ],
        },
      ),
    );

    expect(action).toEqual({
      message: 'Adjudica las líneas aprobadas antes de generar la orden.',
      suggestedTab: 'awards',
    });
  });

  it('sugiere generar OC cuando la solicitud está aprobada sin awardables pendientes', () => {
    const action = getPurchaseNextAction(
      buildDetail({
        status: PurchaseRequestStatus.APPROVED,
      }),
    );

    expect(action?.suggestedTab).toBe('orders');
  });

  it('con órdenes parciales indica cuántos productos quedan por adjudicar (FE-3, spec §9)', () => {
    function buildLine(id: string, lineStatus: PurchaseRequestLineStatus) {
      return {
        id,
        tenantId: 'tenant-1',
        purchaseRequestId: 'req-1',
        sourceKind: PurchaseRequestLineSourceKind.INVENTORY_ITEM,
        inventoryItemId: `item-${id}`,
        freeTextDescription: null,
        quantityRequested: '10',
        unitOfMeasure: 'unidad',
        suggestedPartyRefId: null,
        lineStatus,
        notes: null,
        createdAt: '2026-06-01T00:00:00.000Z',
        updatedAt: '2026-06-01T00:00:00.000Z',
      };
    }

    const action = getPurchaseNextAction(
      buildDetail(
        {
          status: PurchaseRequestStatus.APPROVED,
          awardCoverage: PurchaseRequestAwardCoverage.PARTIALLY_ORDERED,
        },
        {
          lines: [
            buildLine('line-1', PurchaseRequestLineStatus.ORDERED),
            buildLine('line-2', PurchaseRequestLineStatus.OPEN),
            buildLine('line-3', PurchaseRequestLineStatus.OPEN),
          ],
          awards: [
            {
              id: 'award-1',
              tenantId: 'tenant-1',
              purchaseRequestLineId: 'line-1',
              supplierQuoteId: null,
              awardedPartyRefId: 'supplier-1',
              awardedQuantity: '10',
              awardNotes: null,
              createdAt: '2026-06-01T00:00:00.000Z',
              updatedAt: '2026-06-01T00:00:00.000Z',
            },
          ],
        },
      ),
    );

    expect(action).toEqual({
      message: 'Ya hay órdenes parciales: quedan 2 productos por adjudicar.',
      suggestedTab: 'awards',
    });
  });

  it('sin cobertura derivada conserva la guía previa de adjudicación', () => {
    const action = getPurchaseNextAction(
      buildDetail(
        {
          status: PurchaseRequestStatus.APPROVED,
        },
        {
          lines: [
            {
              id: 'line-1',
              tenantId: 'tenant-1',
              purchaseRequestId: 'req-1',
              sourceKind: PurchaseRequestLineSourceKind.INVENTORY_ITEM,
              inventoryItemId: 'item-1',
              freeTextDescription: null,
              quantityRequested: '10',
              unitOfMeasure: 'unidad',
              suggestedPartyRefId: null,
              lineStatus: PurchaseRequestLineStatus.OPEN,
              notes: null,
              createdAt: '2026-06-01T00:00:00.000Z',
              updatedAt: '2026-06-01T00:00:00.000Z',
            },
          ],
        },
      ),
    );

    expect(action).toEqual({
      message: 'Adjudica las líneas aprobadas antes de generar la orden.',
      suggestedTab: 'awards',
    });
  });

  it('sugiere generar OC cuando las líneas awardables ya están adjudicadas', () => {
    const action = getPurchaseNextAction(
      buildDetail(
        {
          status: PurchaseRequestStatus.APPROVED,
        },
        {
          lines: [
            {
              id: 'line-1',
              tenantId: 'tenant-1',
              purchaseRequestId: 'req-1',
              sourceKind: PurchaseRequestLineSourceKind.INVENTORY_ITEM,
              inventoryItemId: 'item-1',
              freeTextDescription: null,
              quantityRequested: '10',
              unitOfMeasure: 'unidad',
              suggestedPartyRefId: null,
              lineStatus: PurchaseRequestLineStatus.AWARDED,
              notes: null,
              createdAt: '2026-06-01T00:00:00.000Z',
              updatedAt: '2026-06-01T00:00:00.000Z',
            },
          ],
          awards: [
            {
              id: 'award-1',
              tenantId: 'tenant-1',
              purchaseRequestLineId: 'line-1',
              supplierQuoteId: null,
              awardedPartyRefId: 'supplier-1',
              awardedQuantity: '10',
              awardNotes: null,
              createdAt: '2026-06-01T00:00:00.000Z',
              updatedAt: '2026-06-01T00:00:00.000Z',
            },
          ],
        },
      ),
    );

    expect(action?.suggestedTab).toBe('orders');
  });

  it('CA-24: mapea tabs a fases Preparar / Decidir / Abastecer', () => {
    expect(PURCHASE_WORKBENCH_PHASE_LABELS).toEqual({
      prepare: 'Preparar',
      decide: 'Decidir',
      fulfill: 'Abastecer',
    });
    expect(PURCHASE_WORKBENCH_PHASE_TABS.prepare).toEqual(['summary', 'lines']);
    expect(PURCHASE_WORKBENCH_PHASE_TABS.decide).toEqual(['cotizar', 'approval', 'awards']);
    expect(PURCHASE_WORKBENCH_PHASE_TABS.fulfill).toEqual(['orders', 'receipts']);
    expect(getPurchaseWorkbenchPhase('summary')).toBe('prepare');
    expect(getPurchaseWorkbenchPhase('cotizar')).toBe('decide');
    expect(getPurchaseWorkbenchPhase('receipts')).toBe('fulfill');
  });

  it('CA-24: sugiere fase según next-action', () => {
    expect(
      getSuggestedPurchaseWorkbenchPhase(buildDetail({ status: PurchaseRequestStatus.DRAFT })),
    ).toBe('decide');
    expect(
      getSuggestedPurchaseWorkbenchPhase(
        buildDetail({ status: PurchaseRequestStatus.PENDING_APPROVAL }),
      ),
    ).toBe('decide');
    expect(
      getSuggestedPurchaseWorkbenchPhase(buildDetail({ status: PurchaseRequestStatus.APPROVED })),
    ).toBe('fulfill');
    expect(
      getSuggestedPurchaseWorkbenchPhase(
        buildDetail(
          { status: PurchaseRequestStatus.CONVERTED_TO_PO },
          {
            orders: [
              {
                id: 'po-1',
                tenantId: 'tenant-1',
                orderNumber: 'PO-0001',
                purchaseRequestId: 'req-1',
                partyRefId: 'supplier-1',
                status: PurchaseOrderStatus.APPROVED,
                expectedDeliveryDate: null,
                approvedByUserId: null,
                cancellationReason: null,
                cancelledByUserId: null,
                closedByUserId: null,
                notes: null,
                createdAt: '2026-06-01T00:00:00.000Z',
                updatedAt: '2026-06-01T00:00:00.000Z',
              },
            ],
          },
        ),
      ),
    ).toBe('fulfill');
  });

  it('CA-24: deshabilita Abastecer en borrador y resuelve tab al cambiar de fase', () => {
    const draft = buildDetail({ status: PurchaseRequestStatus.DRAFT });
    expect(canVisitPurchaseWorkbenchPhase('prepare', draft)).toBe(true);
    expect(canVisitPurchaseWorkbenchPhase('decide', draft)).toBe(true);
    expect(canVisitPurchaseWorkbenchPhase('fulfill', draft)).toBe(false);
    expect(resolveTabForPurchaseWorkbenchPhase('decide', draft)).toBe('cotizar');
    expect(resolveTabForPurchaseWorkbenchPhase('prepare', draft, 'lines')).toBe('lines');
  });

  it('CA-24: matriz Cotizar progressive disclosure', () => {
    expect(
      getCotizarPrimarySection({
        hasActiveRfq: true,
        canStartRfq: false,
        quotesCount: 2,
        canAddQuote: false,
      }),
    ).toBe('invitations');
    expect(
      getCotizarPrimarySection({
        hasActiveRfq: false,
        canStartRfq: false,
        quotesCount: 2,
        canAddQuote: true,
      }),
    ).toBe('comparison');
    expect(
      getCotizarPrimarySection({
        hasActiveRfq: false,
        canStartRfq: false,
        quotesCount: 0,
        canAddQuote: true,
      }),
    ).toBe('manual');
    expect(
      getCotizarPrimarySection({
        hasActiveRfq: false,
        canStartRfq: false,
        quotesCount: 0,
        canAddQuote: false,
      }),
    ).toBe('invitations');
  });

  it('CA-28: la ronda es primaria cuando se puede crear, sin romper CA-24-06', () => {
    // Sin ronda ni cotizaciones pero con apertura posible → ronda (CA-28-01).
    expect(
      getCotizarPrimarySection({
        hasActiveRfq: false,
        canStartRfq: true,
        quotesCount: 0,
        canAddQuote: true,
      }),
    ).toBe('invitations');
    // Con cotizaciones registradas la comparación conserva la prioridad
    // (CA-28-06). El contrato de la función evalúa `canStartRfq` antes que
    // `quotesCount`, así que es el llamador quien neutraliza la apertura de
    // ronda cuando ya hay cotizaciones; aquí se verifica esa entrada real.
    expect(
      getCotizarPrimarySection({
        hasActiveRfq: false,
        canStartRfq: false,
        quotesCount: 2,
        canAddQuote: true,
      }),
    ).toBe('comparison');
    // La ronda activa conserva la prioridad máxima (CA-24-05 intacto).
    expect(
      getCotizarPrimarySection({
        hasActiveRfq: true,
        canStartRfq: false,
        quotesCount: 0,
        canAddQuote: false,
      }),
    ).toBe('invitations');
  });

  it.each([
    [[PurchaseOrderStatus.PENDING_APPROVAL]],
    [[PurchaseOrderStatus.FULLY_RECEIVED, PurchaseOrderStatus.PENDING_APPROVAL]],
  ])(
    'con una orden pendiente de aprobación y nada por recibir lleva a órdenes (%s)',
    (statuses) => {
      const orders = statuses.map((status, index) => ({ id: `po-${index}`, status })) as never;

      expect(
        getPurchaseNextAction(
          buildDetail({ status: PurchaseRequestStatus.CONVERTED_TO_PO }, { orders }),
        ),
      ).toEqual({
        message:
          'Hay una orden pendiente de aprobación: debe aprobarla alguien distinto de quien la creó.',
        suggestedTab: 'orders',
      });
    },
  );
});

describe('getPurchaseNextAction · orden manual que cubre lo solicitado', () => {
  it('sin nada por ordenar no recomienda adjudicar', () => {
    const detail = {
      request: { status: PurchaseRequestStatus.APPROVED },
      approvalPolicy: {},
      rfq: null,
      awards: [],
      lines: [{ id: 'l1', inventoryItemId: 'i1', lineStatus: PurchaseRequestLineStatus.ORDERED }],
      orders: [{ status: PurchaseOrderStatus.PENDING_APPROVAL }],
    } as unknown as PurchaseRequestDetailRecord;

    expect(getPurchaseNextAction(detail)?.message).toBe(
      'Hay una orden pendiente de aprobación: debe aprobarla alguien distinto de quien la creó.',
    );
  });
});
