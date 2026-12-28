import {
  PurchaseRequestFulfillmentStatus,
  PurchaseRequestPriority,
  PurchaseRequestStatus,
  PurchaseRequestType,
} from '@iwana/shared';
import type { PurchaseRequestRecord } from '@/lib/api-client';
import {
  isPurchaseRequestFullyReceived,
  isPurchaseRequestOverdue,
  kpiPresetToFilters,
  resolveActiveKpiPreset,
  resolvePurchaseRequestFulfillmentStatus,
} from './purchase-filters';

function buildRequest(overrides: Partial<PurchaseRequestRecord> = {}): PurchaseRequestRecord {
  return {
    id: 'req-1',
    tenantId: 'tenant-1',
    requestNumber: 'SC-001',
    title: 'Reposición ONT',
    status: PurchaseRequestStatus.PENDING_QUOTES,
    requestType: PurchaseRequestType.REPLENISHMENT,
    priority: PurchaseRequestPriority.NORMAL,
    requestedByUserId: 'user-1',
    requestingArea: 'Operaciones',
    justification: 'Reposición',
    operationalRefType: null,
    operationalRefId: null,
    exceptionReason: null,
    approvedByUserId: null,
    neededByDate: '2026-12-31',
    notes: null,
    createdAt: '2026-06-01T00:00:00.000Z',
    updatedAt: '2026-06-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('purchase-filters', () => {
  it('resolves active KPI preset from filters', () => {
    expect(resolveActiveKpiPreset(kpiPresetToFilters('pendingQuotes'))).toBe('pendingQuotes');
    expect(resolveActiveKpiPreset({ status: PurchaseRequestStatus.APPROVED })).toBe('readyForPo');
  });

  it('detects overdue excluding closed statuses', () => {
    expect(
      isPurchaseRequestOverdue(
        buildRequest({ neededByDate: '2020-01-01', status: PurchaseRequestStatus.CONVERTED_TO_PO }),
      ),
    ).toBe(false);
    expect(isPurchaseRequestOverdue(buildRequest({ neededByDate: '2020-01-01' }))).toBe(true);
  });

  it('resuelve el abastecimiento del API y degrada cuando no llega', () => {
    expect(
      resolvePurchaseRequestFulfillmentStatus(
        buildRequest({
          status: PurchaseRequestStatus.CONVERTED_TO_PO,
          fulfillmentStatus: PurchaseRequestFulfillmentStatus.RECEIVED,
        }),
      ),
    ).toBe(PurchaseRequestFulfillmentStatus.RECEIVED);

    // API sin desplegar: CONVERTED_TO_PO conserva el comportamiento previo.
    expect(
      resolvePurchaseRequestFulfillmentStatus(
        buildRequest({ status: PurchaseRequestStatus.CONVERTED_TO_PO }),
      ),
    ).toBe(PurchaseRequestFulfillmentStatus.PENDING_RECEIPT);

    expect(
      resolvePurchaseRequestFulfillmentStatus(
        buildRequest({ status: PurchaseRequestStatus.APPROVED }),
      ),
    ).toBe(PurchaseRequestFulfillmentStatus.NOT_ORDERED);
  });

  it('clasifica las solicitudes cerradas por recepción', () => {
    const received = buildRequest({
      status: PurchaseRequestStatus.CONVERTED_TO_PO,
      fulfillmentStatus: PurchaseRequestFulfillmentStatus.RECEIVED,
    });
    const pending = buildRequest({
      status: PurchaseRequestStatus.CONVERTED_TO_PO,
      fulfillmentStatus: PurchaseRequestFulfillmentStatus.PENDING_RECEIPT,
    });

    expect(isPurchaseRequestFullyReceived(received)).toBe(true);
    expect(isPurchaseRequestFullyReceived(pending)).toBe(false);
  });

  it('pendingReceipt KPI usa solo kpiPreset para excluir recibidas en servidor', () => {
    // El servidor aplica EXISTS de órdenes APPROVED/PARTIALLY_RECEIVED.
    // No fijar status evita que Estado=Convertida incluya cerradas.
    expect(kpiPresetToFilters('pendingReceipt')).toEqual({ kpiPreset: 'pendingReceipt' });
  });

  it('estado CONVERTED_TO_PO solo no activa el KPI Por recibir', () => {
    // Estado incluye cerradas; el KPI exige kpiPreset explícito.
    expect(resolveActiveKpiPreset({ status: PurchaseRequestStatus.CONVERTED_TO_PO })).toBeNull();
    expect(resolveActiveKpiPreset(kpiPresetToFilters('pendingReceipt'))).toBe('pendingReceipt');
  });

  it('un selector suelto solo marca tarjeta si pide el mismo conjunto', () => {
    const { PENDING_APPROVAL, APPROVED, DRAFT, PENDING_QUOTES } = PurchaseRequestStatus;
    expect(resolveActiveKpiPreset({ status: PENDING_APPROVAL })).toBe('pendingApproval');
    expect(resolveActiveKpiPreset({ status: DRAFT })).toBeNull();
    expect(resolveActiveKpiPreset({ status: PENDING_QUOTES })).toBeNull();
    expect(resolveActiveKpiPreset({ priority: PurchaseRequestPriority.URGENT })).toBeNull();
    expect(
      resolveActiveKpiPreset({
        status: APPROVED,
        requestType: PurchaseRequestType.REPLENISHMENT,
      }),
    ).toBeNull();
    expect(
      resolveActiveKpiPreset({ status: APPROVED, priority: PurchaseRequestPriority.URGENT }),
    ).toBeNull();
    expect(resolveActiveKpiPreset({ status: APPROVED, search: 'ont' })).toBeNull();
  });
});
