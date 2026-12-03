import type { EntityManager } from 'typeorm';

export interface ExecutionOrderSupervisionInSiteInput {
  tenantId: string;
  userId: string;
  siteId: string;
  /** Fecha civil de Bogotá de la decisión: el llamador la calcula una sola vez. */
  asOf: string;
}

/**
 * Lectura de solo lectura de access-control (ADR-120 H-7), restringida a la supervisión de
 * órdenes de trabajo: ¿tiene el usuario activo `operations.execution_orders.supervise` por un
 * perfil efectivo de empresa o de esa sede, sin clave suspendida?
 *
 * Contrato: solo por perfil, sin la base de ADMIN. Un ADMIN sin perfil que traiga la clave
 * devuelve `false`, igual que el adaptador de Organización al que reemplaza; no equivale a
 * `computeForUserWithin`, que da a ADMIN acceso completo. El manager es el de la transacción del
 * llamador.
 */
export abstract class IPermissionInSiteReadPort {
  abstract holdsExecutionOrderSupervisionInSite(
    manager: EntityManager,
    input: ExecutionOrderSupervisionInSiteInput,
  ): Promise<boolean>;
}
