import type { ObjectLiteral, SelectQueryBuilder } from 'typeorm';
import { ScheduleEventStatus } from '@iwana/shared';

/** Estados activos para computo de metricas de agenda. */
export const ACTIVE_STATUSES = [
  ScheduleEventStatus.DRAFT,
  ScheduleEventStatus.SCHEDULED,
  ScheduleEventStatus.RESCHEDULED,
  ScheduleEventStatus.EN_ROUTE,
  ScheduleEventStatus.IN_PROGRESS,
];

export const ACTIVE_STATUS_FILTER = 'se.status = ANY(CAST(:statuses AS schedule_event_status[]))';

/**
 * Visita atrasada: activa, no borrada y con la franja ya terminada. La usan la cifra del tablero
 * y el filtro `overdue` de la lista, que deben cuadrar.
 */
export function andWhereOverdue<T extends ObjectLiteral>(
  qb: SelectQueryBuilder<T>,
  now: Date,
): SelectQueryBuilder<T> {
  return qb
    .andWhere(ACTIVE_STATUS_FILTER, { statuses: ACTIVE_STATUSES })
    .andWhere('se.deleted_at IS NULL')
    .andWhere('se.scheduled_end_at < :now', { now });
}
