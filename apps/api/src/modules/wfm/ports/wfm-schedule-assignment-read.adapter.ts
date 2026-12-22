import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { runInTenantSchema, TenantContext } from '@iwana/db';
import { ScheduleEventStatus } from '@iwana/shared';
import { WfmScheduleAssignmentReadPort } from './wfm-schedule-assignment-read.port';

/** Evento de agenda vigente. `DRAFT` y `EXPIRED` no cuentan. */
export const ACTIVE_SCHEDULE_EVENT_STATUSES: readonly string[] = [
  ScheduleEventStatus.SCHEDULED,
  ScheduleEventStatus.RESCHEDULED,
  ScheduleEventStatus.EN_ROUTE,
  ScheduleEventStatus.IN_PROGRESS,
];

@Injectable()
export class WfmScheduleAssignmentReadAdapter extends WfmScheduleAssignmentReadPort {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {
    super();
  }

  async hasActiveEvent({
    userId,
    subscriberId,
    expedienteId,
    windowHours,
  }: {
    userId: string;
    subscriberId: string;
    expedienteId: string | null;
    windowHours: number;
  }): Promise<boolean> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const rows = (await runInTenantSchema(this.dataSource, schemaName, (qr) =>
      qr.query(
        `SELECT 1
           FROM schedule_events se
          WHERE se.tenant_id = $1
            AND se.assigned_user_id = $2::uuid
            AND se.deleted_at IS NULL
            AND se.status::text = ANY($3::text[])
            AND (se.subscriber_id = $4::uuid
                 OR ($5::uuid IS NOT NULL AND se.expediente_id = $5::uuid))
            AND se.scheduled_start_at <= now() + make_interval(hours => $6::int)
            AND se.scheduled_end_at >= now() - make_interval(hours => $6::int)
          LIMIT 1`,
        [
          tenantId,
          userId,
          [...ACTIVE_SCHEDULE_EVENT_STATUSES],
          subscriberId,
          expedienteId,
          windowHours,
        ],
      ),
    )) as unknown[];
    return rows.length > 0;
  }
}
