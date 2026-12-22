import { Inject, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { runInTenantSchema, TenantContext } from '@iwana/db';
import { WfmWorkType } from '@iwana/shared';
import {
  EXECUTION_ORDER_READ_PORT,
  type ExecutionOrderReadPort,
} from '../../tasks/ports/execution-order-read.port';
import { ACTIVE_SCHEDULE_EVENT_STATUSES } from './wfm-schedule-assignment-read.adapter';
import {
  type InstallationVisitState,
  WfmInstallationVisitReadPort,
} from './wfm-installation-visit-read.port';

@Injectable()
export class WfmInstallationVisitReadAdapter extends WfmInstallationVisitReadPort {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(EXECUTION_ORDER_READ_PORT)
    private readonly executionOrders: Pick<
      ExecutionOrderReadPort,
      'hasOpenInstallationOrderForExpediente'
    >,
  ) {
    super();
  }

  async getInstallationVisitState(expedienteId: string): Promise<InstallationVisitState> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const events = (await runInTenantSchema(this.dataSource, schemaName, (qr) =>
      qr.query(
        `SELECT 1
           FROM schedule_events se
          WHERE se.tenant_id = $1
            AND se.expediente_id = $2::uuid
            AND se.type::text = $3
            AND se.status::text = ANY($4::text[])
            AND se.deleted_at IS NULL
          LIMIT 1`,
        [tenantId, expedienteId, WfmWorkType.INSTALLATION, [...ACTIVE_SCHEDULE_EVENT_STATUSES]],
      ),
    )) as unknown[];
    const active =
      events.length > 0 ||
      (await this.executionOrders.hasOpenInstallationOrderForExpediente(expedienteId));
    return { state: active ? 'ACTIVE' : 'NONE' };
  }
}
