import { Inject, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { runInTenantSchema, TenantContext } from '@iwana/db';
import { ExecutionOrderStatus, WfmWorkType } from '@iwana/shared';
import {
  EXECUTION_ORDER_READ_PORT,
  type ExecutionOrderReadPort,
} from '../../tasks/ports/execution-order-read.port';
import { ACTIVE_SCHEDULE_EVENT_STATUSES } from './wfm-schedule-assignment-read.adapter';
import {
  type InstallationVisitOutcome,
  type InstallationVisitProgress,
  type InstallationVisitState,
  WfmInstallationVisitReadPort,
} from './wfm-installation-visit-read.port';

/** Estados terminales de la OT y su desenlace para CRM; una anulada queda en `CANCELLED`. */
const OUTCOME_BY_ORDER_STATUS: Partial<
  Record<ExecutionOrderStatus, InstallationVisitOutcome['result']>
> = {
  [ExecutionOrderStatus.COMPLETED]: 'EXECUTED',
  [ExecutionOrderStatus.COMPLETED_WITH_OBSERVATIONS]: 'EXECUTED',
  [ExecutionOrderStatus.NOT_EXECUTED]: 'NOT_PERFORMED',
  [ExecutionOrderStatus.CANCELLED]: 'CANCELLED',
};

@Injectable()
export class WfmInstallationVisitReadAdapter extends WfmInstallationVisitReadPort {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(EXECUTION_ORDER_READ_PORT)
    private readonly executionOrders: Pick<
      ExecutionOrderReadPort,
      'hasOpenInstallationOrderForExpediente' | 'findLatestInstallationOrderForExpediente'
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

  async getInstallationVisitProgress(expedienteId: string): Promise<InstallationVisitProgress> {
    const { state } = await this.getInstallationVisitState(expedienteId);
    if (state === 'ACTIVE') return { state, lastOutcome: null };

    const order = await this.executionOrders.findLatestInstallationOrderForExpediente(expedienteId);
    const result = order ? OUTCOME_BY_ORDER_STATUS[order.status] : undefined;
    if (!order || !result) return { state, lastOutcome: null };
    if (result === 'EXECUTED') {
      return { state, lastOutcome: { result, causeCode: null, causeLabel: null } };
    }
    const cause = await this.findCatalogCause(order.id, order.nonRealizationCauseId);
    return {
      state,
      lastOutcome: {
        result,
        causeCode: cause?.code ?? null,
        causeLabel: cause?.label ?? null,
      },
    };
  }

  /**
   * Causa de catálogo de la visita: la revisada prevalece sobre la registrada en la agenda (ADR-077)
   * y esta sobre la elegida al cerrar la OT en campo.
   */
  private async findCatalogCause(
    executionOrderId: string,
    closeCauseId: string | null,
  ): Promise<{ code: string; label: string } | undefined> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    // Sin filtro de `deleted_at`: cancelar o declarar un intento fallido retira el evento.
    const rows = (await runInTenantSchema(this.dataSource, schemaName, (qr) =>
      qr.query(
        `SELECT cause.code, cause.label
           FROM non_realization_causes cause
          WHERE cause.tenant_id = $1
            AND cause.id = COALESCE(
                  (SELECT COALESCE(se.reviewed_cause_id, se.non_realization_cause_id)
                     FROM schedule_events se
                    WHERE se.tenant_id = $1 AND se.execution_order_id = $2
                    ORDER BY se.updated_at DESC
                    LIMIT 1),
                  $3::uuid)`,
        [tenantId, executionOrderId, closeCauseId],
      ),
    )) as Array<{ code: string; label: string }>;
    return rows[0];
  }
}
