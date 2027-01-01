import type { EntityManager } from 'typeorm';
import type { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';

export interface ReassignLinkedEventInput {
  /** Visita vinculada; `null` si la orden no tiene (o ya no existe): solo se valida a la persona. */
  scheduleEventId: string | null;
  /** El técnico de la orden cambia: la persona se valida siempre, haya o no visita activa. */
  technicianChanged: boolean;
  executionOrderId: string;
  assigneeUserId: string;
  /** Zona de la empresa, leída antes de abrir la transacción; null si no se pudo leer. */
  timezone: string | null;
}

export interface CancelLinkedEventInput {
  scheduleEventId: string;
  executionOrderId: string;
}

/**
 * Puerto público MOD11→MOD09: al asignar o anular una orden desde su consola, la visita activa
 * vinculada cambia en la misma transacción, con el mismo bloqueo y las mismas comprobaciones que
 * cualquier otro cambio en la agenda. Módulo fino aparte, sin importar `WfmModule`.
 */
export abstract class WfmEventAssignmentPort {
  /** Abre su propia conexión: se llama antes de abrir la transacción. `null` si falla. */
  abstract resolveTimezone(tenantId: string): Promise<string | null>;

  /**
   * Toma el bloqueo de la persona de destino y luego el de la visita; cambia la visita activa si
   * hace falta. No toca las que ya se cerraron o vencieron. Rechaza con 409 `SCHEDULE_EVENT_CONFLICT`.
   */
  abstract reassignLinkedEventWithManager(
    manager: EntityManager,
    tenantId: string,
    input: ReassignLinkedEventInput,
    actor: JwtPayload,
  ): Promise<void>;

  /**
   * Cancela la visita abierta de una orden que se anula y devuelve su solicitud a «por programar».
   * Bloquea la visita antes que la orden y no llama de vuelta a MOD11. No toca las que ya se
   * cerraron o vencieron (ADR-077 D7). Rechaza con 409 `EXECUTION_ORDER_EVENT_MISMATCH`.
   */
  abstract cancelLinkedEventWithManager(
    manager: EntityManager,
    tenantId: string,
    input: CancelLinkedEventInput,
    actor: Pick<JwtPayload, 'sub'>,
  ): Promise<void>;

  /**
   * ¿La orden tiene una solicitud de visita cerrada que todavía apunta a ella? Con `lock` retiene
   * la fila, para que dos devoluciones simultáneas no pasen a la vez.
   */
  abstract hasClosedVisitRequestWithManager(
    manager: EntityManager,
    tenantId: string,
    executionOrderId: string,
    options?: { lock?: boolean },
  ): Promise<boolean>;
}
