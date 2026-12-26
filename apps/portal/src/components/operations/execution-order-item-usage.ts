import { InventoryDisposition, type ExecutionOrderItemUsage } from '@iwana/shared';

/**
 * Equipo que sigue instalado en el cliente. Un consumo rechazado o con el reverso aplicado no
 * cuenta (la misma regla que el servidor); el pendiente sí.
 */
export function isEffectiveCustomerInstall(usage: ExecutionOrderItemUsage): boolean {
  return (
    usage.finalDisposition === InventoryDisposition.INSTALLED_AT_CUSTOMER &&
    usage.movementStatus !== 'REJECTED' &&
    usage.reversal?.status !== 'CONFIRMED'
  );
}

/** Consumo que Inventario aún no confirma ni rechaza. */
export function isAwaitingInventory(usage: ExecutionOrderItemUsage): boolean {
  return usage.movementStatus === 'PENDING' && usage.reversal?.status !== 'CONFIRMED';
}
