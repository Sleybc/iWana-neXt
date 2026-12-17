/**
 * Puerto de lectura de WFM para el alcance «asignados» del CRM (ADR-120 D4, SR-10): responde si
 * el usuario tiene un evento de agenda activo del suscriptor. El evento llega al suscriptor por su
 * propio `subscriber_id` o por el expediente del que nació. Solo lee `schedule_events`.
 */
export abstract class WfmScheduleAssignmentReadPort {
  /**
   * Activo: `SCHEDULED` (o la heredada `RESCHEDULED`), `EN_ROUTE` o `IN_PROGRESS`, con `assigned_user_id` del usuario y su
   * horario a menos de `windowHours` horas de ahora (antes del inicio o después del fin).
   */
  abstract hasActiveEvent(input: {
    userId: string;
    subscriberId: string;
    expedienteId: string | null;
    windowHours: number;
  }): Promise<boolean>;
}
