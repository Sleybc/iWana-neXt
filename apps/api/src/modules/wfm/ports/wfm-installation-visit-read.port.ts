export interface InstallationVisitState {
  /**
   * `ACTIVE`: evento de agenda de instalación `SCHEDULED`, `RESCHEDULED`, `EN_ROUTE` o
   * `IN_PROGRESS`, u OT de instalación abierta de origen CRM aunque no tenga cita (ADR-091 D5).
   * `NONE`: ninguna de las dos.
   */
  state: 'ACTIVE' | 'NONE';
}

/**
 * Cómo terminó la última visita de instalación de la oportunidad. La causa sale solo del catálogo
 * de no realización (ADR-077): nunca notas, motivos escritos a mano ni códigos libres de la OT.
 */
export interface InstallationVisitOutcome {
  result: 'EXECUTED' | 'NOT_PERFORMED' | 'CANCELLED';
  causeCode: string | null;
  causeLabel: string | null;
}

export interface InstallationVisitProgress extends InstallationVisitState {
  /** `null` con una visita vigente o si la oportunidad nunca tuvo OT de instalación. */
  lastOutcome: InstallationVisitOutcome | null;
}

/** Hecho de una visita de instalación con su fecha registrada; nunca inferido. */
export interface InstallationVisitHistoryEntry {
  id: string;
  type: 'SCHEDULED' | 'RESCHEDULED' | 'CANCELLED' | 'EXECUTED' | 'NOT_PERFORMED';
  occurredAt: Date;
  scheduledStartAt: Date | null;
  /** Solo del catálogo de no realización (ADR-077). */
  causeLabel: string | null;
  actorUserId: string | null;
}

/**
 * Puerto de lectura de WFM para CRM (spec MOD05 cierre de oportunidad, R6): estado de la visita de
 * instalación de una oportunidad. Lee `schedule_events`; la OT la lee MOD11 por su propio puerto.
 */
export abstract class WfmInstallationVisitReadPort {
  abstract getInstallationVisitState(expedienteId: string): Promise<InstallationVisitState>;

  /** Estado de la visita y, si no hay una vigente, su último desenlace (ola 3). */
  abstract getInstallationVisitProgress(expedienteId: string): Promise<InstallationVisitProgress>;

  /** Hechos de las visitas de instalación de la oportunidad, sin orden garantizado. */
  abstract listInstallationVisitHistory(
    expedienteId: string,
  ): Promise<InstallationVisitHistoryEntry[]>;
}
