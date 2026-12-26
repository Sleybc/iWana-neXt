import { EntityManager } from 'typeorm';
import {
  PurchaseOrder,
  PurchaseOrderLine,
  PurchaseRequest,
  PurchaseRequestLine,
  PurchaseRequestLineAward,
  SupplierQuote,
} from '@iwana/db';
import {
  PurchaseOrderStatus,
  PurchaseRequestLineStatus,
  PurchaseRequestStatus,
} from '@iwana/shared';
import { resolvePurchaseRequestConversion } from '../utils/purchase-request-award-coverage';
import { UNORDERED_LINE_STATUSES } from './planning-availability';

const toCents = (value: string) => Math.round(Number.parseFloat(value) * 100);

/** Estado de una línea por ordenar que no tiene ninguna adjudicación. */
export async function unawardedLineStatus(
  manager: EntityManager,
  tenantId: string,
  purchaseRequestId: string,
): Promise<PurchaseRequestLineStatus> {
  const quotes = await manager.count(SupplierQuote, { where: { tenantId, purchaseRequestId } });
  return quotes > 0 ? PurchaseRequestLineStatus.PENDING_QUOTE : PurchaseRequestLineStatus.OPEN;
}

/**
 * Estado de una línea de solicitud según sus órdenes no canceladas, de todos los proveedores. El
 * saldo de una orden cerrada cuenta como atendido: ya no se espera ni se vuelve a ordenar.
 */
function resolveLineStatus(
  line: PurchaseRequestLine,
  orderLines: PurchaseOrderLine[],
  orderStatus: ReadonlyMap<string, PurchaseOrderStatus>,
): PurchaseRequestLineStatus {
  let ordered = 0;
  let received = 0;
  let awaited = 0;
  for (const orderLine of orderLines) {
    const status = orderStatus.get(orderLine.purchaseOrderId);
    if (!status || status === PurchaseOrderStatus.CANCELLED) continue;
    const quantity = toCents(orderLine.quantity);
    const receivedQuantity = toCents(orderLine.receivedQuantity);
    ordered += quantity;
    received += receivedQuantity;
    if (status !== PurchaseOrderStatus.CLOSED) awaited += quantity - receivedQuantity;
  }

  if (ordered < toCents(line.quantityRequested)) {
    // ADR-087 D6: lo que ya registró mercancía recibida no retrocede.
    return line.lineStatus === PurchaseRequestLineStatus.ORDERED
      ? PurchaseRequestLineStatus.AWARDED
      : line.lineStatus;
  }
  if (awaited > 0) {
    return received > 0
      ? PurchaseRequestLineStatus.PARTIALLY_RECEIVED
      : PurchaseRequestLineStatus.ORDERED;
  }
  return received > 0 ? PurchaseRequestLineStatus.RECEIVED : PurchaseRequestLineStatus.CANCELLED;
}

/**
 * Pone al día las líneas indicadas y la solicitud tras crear, cancelar, cerrar o recibir una orden
 * (ADR-087 D3 y D6). El llamador trae la solicitud bloqueada: dos órdenes de la misma solicitud
 * pueden cambiar a la vez.
 */
export async function syncPurchaseRequestWithOrders(
  manager: EntityManager,
  tenantId: string,
  request: PurchaseRequest,
  requestLineIds: ReadonlyArray<string | null>,
): Promise<void> {
  const affected = new Set(requestLineIds);
  const lines = await manager.find(PurchaseRequestLine, {
    where: { tenantId, purchaseRequestId: request.id },
  });
  const orders = await manager.find(PurchaseOrder, {
    where: { tenantId, purchaseRequestId: request.id },
  });
  const orderStatus = new Map(orders.map((order) => [order.id, order.status]));

  for (const line of lines) {
    if (
      !affected.has(line.id) ||
      line.lineStatus === PurchaseRequestLineStatus.CANCELLED ||
      line.lineStatus === PurchaseRequestLineStatus.REJECTED
    ) {
      continue;
    }
    const orderLines = await manager.find(PurchaseOrderLine, {
      where: { tenantId, purchaseRequestLineId: line.id },
    });
    let lineStatus = resolveLineStatus(line, orderLines, orderStatus);
    // Ordenada a mano y luego cancelada: no puede volver a una adjudicación que no tuvo.
    if (
      line.lineStatus === PurchaseRequestLineStatus.ORDERED &&
      lineStatus === PurchaseRequestLineStatus.AWARDED &&
      (await manager.count(PurchaseRequestLineAward, {
        where: { tenantId, purchaseRequestLineId: line.id },
      })) === 0
    ) {
      lineStatus = await unawardedLineStatus(manager, tenantId, request.id);
    }
    if (lineStatus !== line.lineStatus) {
      line.lineStatus = lineStatus;
      await manager.save(PurchaseRequestLine, line);
    }
  }

  let status = request.status;
  if (status === PurchaseRequestStatus.APPROVED && resolvePurchaseRequestConversion(lines)) {
    status = PurchaseRequestStatus.CONVERTED_TO_PO;
  } else if (
    status === PurchaseRequestStatus.CONVERTED_TO_PO &&
    lines.some((line) => UNORDERED_LINE_STATUSES.includes(line.lineStatus))
  ) {
    status = PurchaseRequestStatus.APPROVED;
  }
  if (status !== request.status) {
    request.status = status;
    await manager.save(PurchaseRequest, request);
  }
}
