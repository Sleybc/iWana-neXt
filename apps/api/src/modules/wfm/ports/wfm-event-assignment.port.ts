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

/**
 * Puerto público MOD11→MOD09: al asignar una orden desde su consola, la visita activa vinculada
 * cambia de persona en la misma transacción, con el mismo bloqueo y las mismas comprobaciones
 * que cualquier otro cambio de persona en la agenda. Módulo fino aparte, sin importar `WfmModule`.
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
}
