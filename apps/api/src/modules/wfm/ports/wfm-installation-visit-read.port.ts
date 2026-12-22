export interface InstallationVisitState {
  /**
   * `ACTIVE`: evento de agenda de instalación `SCHEDULED`, `RESCHEDULED`, `EN_ROUTE` o
   * `IN_PROGRESS`, u OT de instalación abierta de origen CRM aunque no tenga cita (ADR-091 D5).
   * `NONE`: ninguna de las dos.
   */
  state: 'ACTIVE' | 'NONE';
}

/**
 * Puerto de lectura de WFM para CRM (spec MOD05 cierre de oportunidad, R6): estado de la visita de
 * instalación de una oportunidad. Lee `schedule_events`; la OT la lee MOD11 por su propio puerto.
 */
export abstract class WfmInstallationVisitReadPort {
  abstract getInstallationVisitState(expedienteId: string): Promise<InstallationVisitState>;
}
