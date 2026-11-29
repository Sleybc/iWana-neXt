import type { UispJobRead } from '../uisp-api/uisp-client-reads';
import { instant } from './uisp-promotion-mapping';
import type { ParseUispResult } from './uisp-parser';

/**
 * Tarea de UISP leída por API → hechos de la intermedia `TAREA` (ola D, ADR-110 v1.5 D18;
 * anexo ola 0 §9). Puro y sin texto libre: la tarea ya llega reducida a seis campos.
 *
 * - Cerrada = `status === 2` (el único valor visto en la sonda; cualquier otro es abierta).
 * - `startedAt = date`; `closedAt = date + duration` minutos (UISP no entrega fecha de cierre).
 */
export const UISP_JOB_CLOSED_STATUS = 2;

/** Motivo de omisión de una tarea abierta; no es un rechazo del contrato (no entra a `rejections`). */
export const OPEN_TASK_REASON = 'TAREA_ABIERTA_EN_UISP' as const;

export interface TaskFacts {
  jobId: string;
  ticketExternalId: string;
  clientExternalId: string;
  status: number | null;
  closed: boolean;
  startedAt: string | null;
  closedAt: string | null;
  /** Número de usuario de UISP (texto) del técnico, o `null`. */
  assignedUserId: string | null;
}

export function taskFacts(
  job: UispJobRead,
  ticketExternalId: string,
  clientExternalId: string,
): TaskFacts {
  const closed = job.status === UISP_JOB_CLOSED_STATUS;
  const startedAt = instant(job.date);
  const closedAt =
    closed && startedAt !== null
      ? new Date(Date.parse(startedAt) + (job.duration ?? 0) * 60_000).toISOString()
      : null;
  return {
    jobId: job.id,
    ticketExternalId,
    clientExternalId,
    status: job.status,
    closed,
    startedAt,
    closedAt,
    assignedUserId: job.assignedUserId === null ? null : String(job.assignedUserId),
  };
}

/**
 * Ids que la simulación debe leer por API: los tickets del ZIP con id y las tareas de
 * `assignedJobIds` que no viajan en `jobs.json` de su paquete. Sin repetir, en orden de aparición.
 */
export function collectApiReadTargets(results: ParseUispResult[]): {
  ticketIds: string[];
  jobIds: string[];
} {
  const ticketIds = new Set<string>();
  const jobIds = new Set<string>();
  for (const result of results) {
    if (!result.ok) continue;
    for (const { record } of result.value.tickets) {
      if (!record) continue;
      ticketIds.add(String(record.id));
      for (const jobId of record.assignedJobIds ?? []) {
        if (!result.value.jobIds.has(String(jobId))) jobIds.add(String(jobId));
      }
    }
  }
  return { ticketIds: [...ticketIds], jobIds: [...jobIds] };
}
