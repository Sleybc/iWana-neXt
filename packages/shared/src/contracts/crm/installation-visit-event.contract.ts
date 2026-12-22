import { z } from 'zod';

/**
 * Aviso de que la visita de instalación de una oportunidad cambió (spec MOD05 2026-12-21, R6).
 * Productor: relay del outbox de MOD11 en el worker, solo para OT `INSTALLATION` de origen CRM;
 * consumidor: CRM. Job name = CRM_INSTALLATION_VISIT_JOB_NAME, jobId = eventId. Es un disparador:
 * CRM relee el estado real por el puerto de WFM, así que un mensaje repetido o tardío no decide.
 */
export const CRM_INSTALLATION_VISIT_JOB_NAME = 'sync-installation-stage';

export const CRM_INSTALLATION_VISIT_EVENT_TYPES = [
  'VisitScheduledV1',
  'VisitWindowChangedV1',
  'ExecutionOrderClosedV1',
  'ExecutionOrderCancelledV1',
  'ExecutionOrderAnnulledV1',
] as const;

export const CrmInstallationVisitEventSchema = z
  .object({
    eventId: z.string().guid(),
    eventType: z.enum(CRM_INSTALLATION_VISIT_EVENT_TYPES),
    executionOrderId: z.string().guid(),
    /** `origin_ref_id` de la OT de origen CRM. */
    expedienteId: z.string().guid(),
    aggregateVersion: z.number().int().positive(),
    occurredAt: z.string().datetime(),
  })
  .strict();

export type CrmInstallationVisitEvent = z.infer<typeof CrmInstallationVisitEventSchema>;

export const SignedCrmInstallationVisitEventSchema = z
  .object({
    tenantId: z.string().guid(),
    envelope: CrmInstallationVisitEventSchema,
    signature: z.string().regex(/^[0-9a-f]{64}$/),
  })
  .strict();

export type SignedCrmInstallationVisitEvent = z.infer<typeof SignedCrmInstallationVisitEventSchema>;

/**
 * JSON canónico que firma el worker y verifica la API. `audience` separa el dominio de esta firma:
 * un mensaje firmado para otra cola no verifica aquí.
 */
export function canonicalizeCrmInstallationVisitEvent(
  tenantId: string,
  event: CrmInstallationVisitEvent,
): string {
  return JSON.stringify({
    audience: 'crm-installation-visit',
    envelope: {
      aggregateVersion: event.aggregateVersion,
      eventId: event.eventId,
      eventType: event.eventType,
      executionOrderId: event.executionOrderId,
      expedienteId: event.expedienteId,
      occurredAt: event.occurredAt,
    },
    tenantId,
  });
}
