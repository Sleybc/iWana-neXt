import type { QueryRunner } from 'typeorm';
import type { ScheduleEventStatus, VisitRequestStatus } from '@iwana/shared';

/** Cita de la agenda: sin dirección, municipio, sede, cliente ni notas. */
export interface TaskVisitAppointment {
  scheduleEventId: string;
  status: ScheduleEventStatus;
  scheduledStartAt: Date;
  assignedUserId: string | null;
  /** Retirada de la agenda: cancelada o movida a pendientes. */
  removed: boolean;
}

export interface TaskVisit {
  visitRequestId: string;
  status: VisitRequestStatus;
  appointment: TaskVisitAppointment | null;
}

/**
 * Puerto de lectura de WFM para el detalle de una tarea (MOD11). La visita se resuelve desde las
 * tablas de WFM, nunca desde las referencias que guarda la tarea. Corre con el `qr` del llamante
 * y filtra por el tenant del contexto verificado; un id que no es UUID no llega al SQL.
 */
export abstract class WfmTaskVisitReadPort {
  /** Solicitud de origen `TASKS` de esa tarea: la abierta y, si no hay, la más reciente. */
  abstract findCurrentVisit(taskId: string, qr: QueryRunner): Promise<TaskVisit | null>;

  abstract findAppointment(
    scheduleEventId: string,
    qr: QueryRunner,
  ): Promise<TaskVisitAppointment | null>;
}
