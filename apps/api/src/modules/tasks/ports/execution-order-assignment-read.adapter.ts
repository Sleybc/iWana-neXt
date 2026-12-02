import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { runInTenantSchema, TenantContext } from '@iwana/db';
import { ExecutionOrderStatus } from '@iwana/shared';
import { ExecutionOrderAssignmentReadPort } from './execution-order-assignment-read.port';

const ACTIVE_STATUSES: readonly string[] = [
  ExecutionOrderStatus.ASSIGNED,
  ExecutionOrderStatus.EN_ROUTE,
  ExecutionOrderStatus.IN_PROGRESS,
];

@Injectable()
export class ExecutionOrderAssignmentReadAdapter extends ExecutionOrderAssignmentReadPort {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {
    super();
  }

  async hasActiveAssignment({
    userId,
    subscriberId,
    blockedMaxAgeHours,
  }: {
    userId: string;
    subscriberId: string;
    blockedMaxAgeHours: number;
  }): Promise<boolean> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    // `subscriber_id` es varchar: se compara su forma canónica con el uuid (SR-10).
    // atajo: `updated_at` como entrada a BLOCKED (no hay marca propia); subir a una columna de
    // cambio de estado si una edición de la OT bloqueada alarga el alcance más de lo esperado.
    // atajo: no cuenta la OT de la cuadrilla del usuario (`assigned_crew_id`); sumarla cuando
    // exista un puerto de cuadrillas.
    const rows = (await runInTenantSchema(this.dataSource, schemaName, (qr) =>
      qr.query(
        `SELECT 1
           FROM execution_orders eo
          WHERE eo.tenant_id = $1
            AND eo.assigned_technician_id = $2::uuid
            AND eo.is_annulled = false
            AND lower(btrim(eo.subscriber_id)) = $3
            AND (eo.status::text = ANY($4::text[])
                 OR (eo.status::text = $5
                     AND eo.updated_at >= now() - make_interval(hours => $6::int)))
          LIMIT 1`,
        [
          tenantId,
          userId,
          subscriberId,
          [...ACTIVE_STATUSES],
          ExecutionOrderStatus.BLOCKED,
          blockedMaxAgeHours,
        ],
      ),
    )) as unknown[];
    return rows.length > 0;
  }
}
