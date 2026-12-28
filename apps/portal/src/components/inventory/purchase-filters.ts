'use client';

import {
  PurchaseRequestFulfillmentStatus,
  PurchaseRequestPriority,
  PurchaseRequestStatus,
  PurchaseRequestType,
} from '@iwana/shared';
import type { PurchaseRequestRecord } from '@/lib/api-client';

export type PurchaseKpiPreset =
  | 'pendingQuotes'
  | 'pendingApproval'
  | 'readyForPo'
  | 'pendingReceipt'
  | 'urgent'
  | 'overdue';

export interface PurchaseRequestFilters {
  requestType?: PurchaseRequestType;
  status?: PurchaseRequestStatus;
  priority?: PurchaseRequestPriority;
  search?: string;
  kpiPreset?: PurchaseKpiPreset;
}

/** Campos mínimos para razonar sobre el abastecimiento de una solicitud. */
export type PurchaseRequestFulfillmentSource = Pick<
  PurchaseRequestRecord,
  'status' | 'fulfillmentStatus' | 'closedWithShortage'
>;

/**
 * Estado de abastecimiento efectivo de una solicitud.
 *
 * El API lo emite calculado a partir de las órdenes de compra vivas. Mientras
 * una versión del API todavía no lo envíe, se degrada al único indicio
 * disponible en el listado: el estado administrativo. `CONVERTED_TO_PO` se
 * asume `PENDING_RECEIPT` —que es exactamente el comportamiento previo— y
 * cualquier otro estado se asume `NOT_ORDERED`.
 */
export function resolvePurchaseRequestFulfillmentStatus(
  request: PurchaseRequestFulfillmentSource,
): PurchaseRequestFulfillmentStatus {
  if (request.fulfillmentStatus) {
    return request.fulfillmentStatus;
  }

  return request.status === PurchaseRequestStatus.CONVERTED_TO_PO
    ? PurchaseRequestFulfillmentStatus.PENDING_RECEIPT
    : PurchaseRequestFulfillmentStatus.NOT_ORDERED;
}

/** La mercancía ya entró a bodega: la solicitud está cerrada por recepción. */
export function isPurchaseRequestFullyReceived(request: PurchaseRequestFulfillmentSource): boolean {
  return (
    resolvePurchaseRequestFulfillmentStatus(request) === PurchaseRequestFulfillmentStatus.RECEIVED
  );
}

export function isPurchaseRequestOverdue(request: PurchaseRequestRecord): boolean {
  if (!request.neededByDate) {
    return false;
  }

  return (
    new Date(request.neededByDate) < new Date() &&
    request.status !== PurchaseRequestStatus.CONVERTED_TO_PO &&
    request.status !== PurchaseRequestStatus.CANCELLED &&
    request.status !== PurchaseRequestStatus.REJECTED
  );
}

/** Tarjetas y avisos de Compras (contrato DS §3.33, v2.68), en orden. */
export const PURCHASE_KPI_CARDS = [
  { preset: 'pendingQuotes', label: 'Por cotizar', line: 'Incluye borradores' },
  { preset: 'pendingApproval', label: 'Por aprobar', line: 'Esperan aprobación' },
  { preset: 'readyForPo', label: 'Listas para orden', line: 'Aprobadas, sin orden' },
  { preset: 'pendingReceipt', label: 'Por recibir', line: 'Con orden emitida' },
] as const;

export const PURCHASE_KPI_ALERTS = [
  { preset: 'urgent', label: 'Urgentes', line: 'Prioridad urgente' },
  { preset: 'overdue', label: 'Vencidas', line: 'Pasó la fecha requerida' },
] as const;

export function kpiPresetToFilters(preset: PurchaseKpiPreset): PurchaseRequestFilters {
  switch (preset) {
    case 'pendingQuotes':
      // Fase 10: DRAFT + PENDING_QUOTES (KPI «Por cotizar»).
      return { kpiPreset: preset };
    case 'pendingApproval':
      return { kpiPreset: preset, status: PurchaseRequestStatus.PENDING_APPROVAL };
    case 'readyForPo':
      return { kpiPreset: preset, status: PurchaseRequestStatus.APPROVED };
    case 'pendingReceipt':
      // Por recibir se resuelve en servidor (EXISTS órdenes APPROVED/PARTIALLY_RECEIVED).
      // No fijar status=CONVERTED_TO_PO aquí: ese estado incluye solicitudes ya
      // recibidas, que el listado muestra como «Recibida y cerrada».
      return { kpiPreset: preset };
    case 'urgent':
      return { kpiPreset: preset, priority: PurchaseRequestPriority.URGENT };
    case 'overdue':
      return { kpiPreset: preset };
    default:
      return { kpiPreset: preset };
  }
}

/**
 * Tarjeta o aviso marcado. Un selector suelto de la barra solo marca tarjeta si pide el mismo
 * conjunto que ella: si no, la lista y la cifra no coincidirían.
 */
export function resolveActiveKpiPreset(filters: PurchaseRequestFilters): PurchaseKpiPreset | null {
  if (filters.kpiPreset) {
    return filters.kpiPreset;
  }

  if (filters.requestType || filters.priority || filters.search?.trim()) return null;
  if (filters.status === PurchaseRequestStatus.PENDING_APPROVAL) return 'pendingApproval';
  if (filters.status === PurchaseRequestStatus.APPROVED) return 'readyForPo';

  return null;
}

export function hasActivePurchaseFilters(filters: PurchaseRequestFilters): boolean {
  return Boolean(
    filters.requestType ||
    filters.status ||
    filters.priority ||
    filters.search?.trim() ||
    filters.kpiPreset,
  );
}
