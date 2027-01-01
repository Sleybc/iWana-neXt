import { Injectable } from '@nestjs/common';
import type { QueryRunner } from 'typeorm';
import { TenantContext } from '@iwana/db';
import { ScheduleEventStatus, VisitRequestStatus, WorkOrderSourceContext } from '@iwana/shared';
import {
  WfmTaskVisitReadPort,
  type TaskVisit,
  type TaskVisitAppointment,
} from './wfm-task-visit-read.port';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Solicitudes que ya no están abiertas. */
const FINISHED_STATUSES = [
  VisitRequestStatus.CLOSED,
  VisitRequestStatus.CANCELLED,
  VisitRequestStatus.REJECTED,
  VisitRequestStatus.EXPIRED,
];

const APPOINTMENT_COLUMNS = `se.id::text AS event_id, se.status::text AS event_status,
       se.scheduled_start_at AS starts_at, se.assigned_user_id::text AS assigned_user_id,
       se.deleted_at IS NOT NULL AS removed`;

interface AppointmentRow {
  event_id: string | null;
  event_status: ScheduleEventStatus;
  starts_at: Date;
  assigned_user_id: string | null;
  removed: boolean;
}

const toAppointment = (row: AppointmentRow): TaskVisitAppointment | null =>
  row.event_id
    ? {
        scheduleEventId: row.event_id,
        status: row.event_status,
        scheduledStartAt: row.starts_at,
        assignedUserId: row.assigned_user_id,
        removed: row.removed,
      }
    : null;

@Injectable()
export class WfmTaskVisitReadAdapter extends WfmTaskVisitReadPort {
  async findCurrentVisit(taskId: string, qr: QueryRunner): Promise<TaskVisit | null> {
    if (!UUID_PATTERN.test(taskId)) return null;
    const { tenantId } = TenantContext.getOrThrow();
    const rows = (await qr.query(
      `SELECT vr.id::text AS request_id, vr.status::text AS request_status, ${APPOINTMENT_COLUMNS}
         FROM visit_requests vr
         LEFT JOIN schedule_events se
           ON se.id = vr.schedule_event_id AND se.tenant_id = vr.tenant_id
        WHERE vr.tenant_id = $1::uuid
          AND vr.origin_context::text = $2
          AND lower(trim(vr.origin_ref)) = $3
          AND vr.deleted_at IS NULL
        ORDER BY (vr.status::text = ANY($4::text[])), vr.created_at DESC, vr.id DESC
        LIMIT 1`,
      [tenantId, WorkOrderSourceContext.TASKS, taskId.toLowerCase(), FINISHED_STATUSES],
    )) as Array<AppointmentRow & { request_id: string; request_status: VisitRequestStatus }>;
    const row = rows[0];
    return row
      ? {
          visitRequestId: row.request_id,
          status: row.request_status,
          appointment: toAppointment(row),
        }
      : null;
  }

  async findAppointment(
    scheduleEventId: string,
    qr: QueryRunner,
  ): Promise<TaskVisitAppointment | null> {
    if (!UUID_PATTERN.test(scheduleEventId)) return null;
    const { tenantId } = TenantContext.getOrThrow();
    const rows = (await qr.query(
      `SELECT ${APPOINTMENT_COLUMNS}
         FROM schedule_events se
        WHERE se.tenant_id = $1::uuid AND se.id = $2::uuid`,
      [tenantId, scheduleEventId],
    )) as AppointmentRow[];
    return rows[0] ? toAppointment(rows[0]) : null;
  }
}
