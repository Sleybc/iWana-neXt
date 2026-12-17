import { z } from 'zod';
import { ScheduleEventStatus } from '../../enums/wfm';

/**
 * Contrato v1.0 (congelado 2026-12-17) de «Reagendar visita»
 * (PROMPT-TRANSVERSAL-ADOPCION-FLUJOS-OLA6, spec 2026-12-17-reagendar-visitas-ux-spec).
 *
 * - `POST /wfm/events/:id/reschedule` (permiso `wfm.dispatch.manage`): cuerpo
 *   `RescheduleVisitRequestSchema`; responde la visita con su nuevo `updatedAt`.
 * - `GET /wfm/events/:id/reschedules`: `RescheduleVisitHistoryResponseSchema`, de la
 *   más reciente a la más antigua, con el permiso y el alcance de `GET /wfm/events/:id`.
 *
 * Cambiarlo exige versionar vía el orquestador; nunca se parchea en silencio.
 * Los rechazos llevan `{ code, message, details? }` y jamás datos del cliente.
 */

export const RESCHEDULE_VISIT_MIN_DURATION_MINUTES = 15;
export const RESCHEDULE_VISIT_REASON_MAX_LENGTH = 120;

/** Códigos de rechazo; los tres últimos ya los emite MOD11 y llegan sin cambiar. */
export type RescheduleVisitErrorCode =
  (typeof RESCHEDULE_VISIT_ERROR_CODE)[keyof typeof RESCHEDULE_VISIT_ERROR_CODE];

export const RESCHEDULE_VISIT_ERROR_CODE = {
  SCHEDULE_EVENT_CONFLICT: 'SCHEDULE_EVENT_CONFLICT',
  SCHEDULE_EVENT_CHANGED: 'SCHEDULE_EVENT_CHANGED',
  SCHEDULE_EVENT_NOT_RESCHEDULABLE: 'SCHEDULE_EVENT_NOT_RESCHEDULABLE',
  SCHEDULE_START_IN_PAST: 'SCHEDULE_START_IN_PAST',
  INSTALLATION_OUTSIDE_WINDOW: 'INSTALLATION_OUTSIDE_WINDOW',
  TENANT_SETTINGS_UNAVAILABLE: 'TENANT_SETTINGS_UNAVAILABLE',
  // Persona de destino inactiva, borrada o sin rol de la empresa (reagendar, crear, editar, asignar).
  SCHEDULE_ASSIGNEE_NOT_ELIGIBLE: 'SCHEDULE_ASSIGNEE_NOT_ELIGIBLE',
  // La visita vinculada a una orden no cambia de sede por la agenda: la orden manda.
  EXECUTION_ORDER_SITE_MISMATCH: 'EXECUTION_ORDER_SITE_MISMATCH',
  EXECUTION_ORDER_IN_EXECUTION: 'EXECUTION_ORDER_IN_EXECUTION',
  TERMINAL_EXECUTION_ORDER: 'TERMINAL_EXECUTION_ORDER',
  EXECUTION_ORDER_ANNULLED: 'EXECUTION_ORDER_ANNULLED',
} as const;
export const RESCHEDULE_VISIT_ERROR_CODES = Object.values(RESCHEDULE_VISIT_ERROR_CODE) as [
  RescheduleVisitErrorCode,
  ...RescheduleVisitErrorCode[],
];

/** Estados desde los que se puede reagendar; `RESCHEDULED` es la heredada y pasa a `SCHEDULED`. */
export const RESCHEDULABLE_EVENT_STATUSES = [
  ScheduleEventStatus.DRAFT,
  ScheduleEventStatus.SCHEDULED,
  ScheduleEventStatus.RESCHEDULED,
] as const;

const isoWithOffset = z.string().datetime({ offset: true });

export const RescheduleVisitRequestSchema = z
  .object({
    scheduledStartAt: isoWithOffset,
    scheduledEndAt: isoWithOffset,
    /** Sin él no cambia el responsable; mismas reglas que al crear la visita. */
    assignedUserId: z.string().guid().optional(),
    reason: z.string().trim().min(1).max(RESCHEDULE_VISIT_REASON_MAX_LENGTH),
    /** `updatedAt` que leyó el cliente; se compara al milisegundo con la fila bloqueada. */
    expectedUpdatedAt: isoWithOffset,
    notes: z.string().nullish(),
  })
  .refine(
    ({ scheduledStartAt, scheduledEndAt }) =>
      new Date(scheduledEndAt).getTime() - new Date(scheduledStartAt).getTime() >=
      RESCHEDULE_VISIT_MIN_DURATION_MINUTES * 60_000,
    { path: ['scheduledEndAt'], message: 'La duración mínima de la visita es de 15 minutos' },
  );
export type RescheduleVisitRequest = z.infer<typeof RescheduleVisitRequestSchema>;

/** `details` de cada rechazo; ninguno lleva datos del cliente. */
export interface RescheduleVisitConflictDetails {
  scheduledStartAt: string;
  scheduledEndAt: string;
}
export interface RescheduleVisitChangedDetails {
  scheduledStartAt: string;
  scheduledEndAt: string;
  assignedUserId: string;
  status: ScheduleEventStatus;
  updatedAt: string;
}
export interface RescheduleVisitNotReschedulableDetails {
  status: ScheduleEventStatus;
}
export interface RescheduleVisitOutsideWindowDetails {
  /** `null`: día cerrado. */
  window: { startTime: string; endTime: string } | null;
}

export const RescheduleVisitErrorBodySchema = z.object({
  code: z.enum(RESCHEDULE_VISIT_ERROR_CODES),
  message: z.string(),
  details: z.record(z.string(), z.unknown()).optional(),
});
export type RescheduleVisitErrorBody = z.infer<typeof RescheduleVisitErrorBodySchema>;

export const RescheduleVisitHistoryItemSchema = z.object({
  id: z.string(),
  changedAt: isoWithOffset,
  changedBy: z.string(),
  fromStartAt: isoWithOffset,
  fromEndAt: isoWithOffset,
  toStartAt: isoWithOffset,
  toEndAt: isoWithOffset,
  reason: z.string(),
  /** `null` en los registros anteriores a la migración 241. */
  fromAssignedUserId: z.string().nullable(),
  toAssignedUserId: z.string().nullable(),
});
export type RescheduleVisitHistoryItem = z.infer<typeof RescheduleVisitHistoryItemSchema>;

export const RescheduleVisitHistoryResponseSchema = z.array(RescheduleVisitHistoryItemSchema);
export type RescheduleVisitHistoryResponse = z.infer<typeof RescheduleVisitHistoryResponseSchema>;
