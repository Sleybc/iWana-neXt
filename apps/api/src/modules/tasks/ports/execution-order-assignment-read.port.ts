/**
 * Puerto de lectura de MOD11 para el alcance «asignados» del CRM (ADR-120 D4, SR-10): responde si
 * el usuario es el técnico asignado de una OT activa del suscriptor. Solo lee `execution_orders`,
 * con el tenant del contexto.
 */
export abstract class ExecutionOrderAssignmentReadPort {
  /**
   * Activa: `ASSIGNED`, `EN_ROUTE` o `IN_PROGRESS`, sin anular; `BLOCKED` solo si cambió en las
   * últimas `blockedMaxAgeHours` horas. `subscriberId` es el uuid canónico en minúsculas.
   */
  abstract hasActiveAssignment(input: {
    userId: string;
    subscriberId: string;
    blockedMaxAgeHours: number;
  }): Promise<boolean>;
}
