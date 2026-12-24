import { Inject, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { runInTenantSchema, TenantContext } from '@iwana/db';
import {
  ExecutionOrderStatus,
  ScheduleEventStatus,
  VisitRequestStatus,
  WfmWorkType,
} from '@iwana/shared';
import {
  EXECUTION_ORDER_READ_PORT,
  type ExecutionOrderReadPort,
} from '../../tasks/ports/execution-order-read.port';
import { ACTIVE_SCHEDULE_EVENT_STATUSES } from './wfm-schedule-assignment-read.adapter';
import {
  type InstallationVisitHistoryEntry,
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

interface VisitEventRow {
  id: string;
  status: ScheduleEventStatus;
  createdAt: Date;
  createdBy: string;
  updatedAt: Date;
  updatedBy: string | null;
  deletedAt: Date | null;
  scheduledStartAt: Date;
  originalStartAt: Date | null;
  executionOrderId: string | null;
  causeReportedAt: Date | null;
  causeReportedById: string | null;
  causeLabel: string | null;
  cancelledAt: Date | null;
  cancelledById: string | null;
}

@Injectable()
export class WfmInstallationVisitReadAdapter extends WfmInstallationVisitReadPort {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(EXECUTION_ORDER_READ_PORT)
    private readonly executionOrders: Pick<
      ExecutionOrderReadPort,
      | 'hasOpenInstallationOrderForExpediente'
      | 'findLatestInstallationOrderForExpediente'
      | 'listInstallationOrderClosuresForExpediente'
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

  async listInstallationVisitHistory(
    expedienteId: string,
  ): Promise<InstallationVisitHistoryEntry[]> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const closures =
      await this.executionOrders.listInstallationOrderClosuresForExpediente(expedienteId);
    const closureCauseIds = closures
      .map((closure) => closure.nonRealizationCauseId)
      .filter((id): id is string => Boolean(id));

    const { events, reschedules, causes } = await runInTenantSchema(
      this.dataSource,
      schemaName,
      async (qr) => ({
        // Sin filtro de `deleted_at`: cancelar o declarar un intento fallido retira el evento.
        events: (await qr.query(
          `SELECT se.id, se.status::text AS status, se.created_at AS "createdAt",
                  se.created_by AS "createdBy", se.updated_at AS "updatedAt",
                  se.updated_by AS "updatedBy", se.deleted_at AS "deletedAt",
                  se.scheduled_start_at AS "scheduledStartAt",
                  se.execution_order_id AS "executionOrderId",
                  se.cause_reported_at AS "causeReportedAt",
                  se.cause_reported_by_id AS "causeReportedById",
                  cause.label AS "causeLabel",
                  request."cancelledAt", request."cancelledById",
                  (SELECT log.from_start_at
                     FROM schedule_reschedule_logs log
                    WHERE log.tenant_id = se.tenant_id AND log.schedule_event_id = se.id
                    ORDER BY log.created_at, log.id
                    LIMIT 1) AS "originalStartAt"
             FROM schedule_events se
             LEFT JOIN non_realization_causes cause
               ON cause.tenant_id = se.tenant_id
              AND cause.id = COALESCE(se.reviewed_cause_id, se.non_realization_cause_id)
             -- Cancelación o rechazo desde pendientes: la fecha y el autor quedan en la solicitud.
             LEFT JOIN LATERAL (
               SELECT vr.cancelled_at AS "cancelledAt", vr.cancelled_by_user_id AS "cancelledById"
                 FROM visit_requests vr
                WHERE vr.tenant_id = se.tenant_id AND vr.schedule_event_id = se.id
                  AND vr.status::text = ANY($5::text[]) AND vr.cancelled_at IS NOT NULL
                ORDER BY vr.cancelled_at DESC, vr.id DESC
                LIMIT 1
             ) request ON TRUE
            WHERE se.tenant_id = $1
              AND se.expediente_id = $2::uuid
              AND se.type::text = $3
              AND se.status::text <> $4
            ORDER BY se.created_at DESC, se.id DESC
            LIMIT 500`,
          [
            tenantId,
            expedienteId,
            WfmWorkType.INSTALLATION,
            ScheduleEventStatus.DRAFT,
            [VisitRequestStatus.CANCELLED, VisitRequestStatus.REJECTED],
          ],
        )) as VisitEventRow[],
        // Un cambio de responsable sin cambio de hora no es una reprogramación.
        reschedules: (await qr.query(
          `SELECT log.id, log.created_at AS "createdAt", log.changed_by AS "changedBy",
                  log.to_start_at AS "toStartAt"
             FROM schedule_reschedule_logs log
             JOIN schedule_events se
               ON se.id = log.schedule_event_id AND se.tenant_id = log.tenant_id
            WHERE log.tenant_id = $1
              AND se.expediente_id = $2::uuid
              AND se.type::text = $3
              AND log.to_start_at <> log.from_start_at
            ORDER BY log.created_at DESC, log.id DESC
            LIMIT 500`,
          [tenantId, expedienteId, WfmWorkType.INSTALLATION],
        )) as Array<{ id: string; createdAt: Date; changedBy: string; toStartAt: Date }>,
        causes:
          closureCauseIds.length > 0
            ? ((await qr.query(
                `SELECT id, label FROM non_realization_causes
                  WHERE tenant_id = $1 AND id = ANY($2::uuid[])`,
                [tenantId, closureCauseIds],
              )) as Array<{ id: string; label: string }>)
            : [],
      }),
    );

    const history: InstallationVisitHistoryEntry[] = [];
    const failedOrderIds = new Set<string>();
    for (const event of events) {
      // atajo: editar la hora fuera de «reagendar» no deja registro, así que sin reagendamientos se
      // entrega la hora vigente; subir si la edición pasa a escribir su historial.
      history.push({
        id: event.id,
        type: 'SCHEDULED',
        occurredAt: event.createdAt,
        scheduledStartAt: event.originalStartAt ?? event.scheduledStartAt,
        causeLabel: null,
        actorUserId: event.createdBy,
      });
      if (event.causeReportedAt) {
        if (event.executionOrderId) failedOrderIds.add(event.executionOrderId);
        history.push({
          id: event.id,
          type: 'NOT_PERFORMED',
          occurredAt: event.causeReportedAt,
          scheduledStartAt: event.scheduledStartAt,
          causeLabel: event.causeLabel,
          actorUserId: event.causeReportedById,
        });
      }
      const cancellation = this.findCancellation(event);
      if (cancellation) {
        history.push({
          id: event.id,
          type: 'CANCELLED',
          scheduledStartAt: event.scheduledStartAt,
          causeLabel: null,
          ...cancellation,
        });
      }
    }
    for (const log of reschedules) {
      history.push({
        id: log.id,
        type: 'RESCHEDULED',
        occurredAt: log.createdAt,
        scheduledStartAt: log.toStartAt,
        causeLabel: null,
        actorUserId: log.changedBy,
      });
    }
    const causeLabels = new Map(causes.map((cause) => [cause.id, cause.label]));
    for (const closure of closures) {
      const executed = closure.status !== ExecutionOrderStatus.NOT_EXECUTED;
      // El intento fallido ya salió desde la agenda.
      if (!executed && failedOrderIds.has(closure.orderId)) continue;
      history.push({
        id: closure.orderId,
        type: executed ? 'EXECUTED' : 'NOT_PERFORMED',
        occurredAt: closure.closedAt,
        scheduledStartAt: closure.plannedStartAt,
        causeLabel: closure.nonRealizationCauseId
          ? (causeLabels.get(closure.nonRealizationCauseId) ?? null)
          : null,
        actorUserId: closure.closedBy,
      });
    }
    return history;
  }

  /**
   * Una sola cancelación por visita: la de la agenda y, si no consta, la de la solicitud en
   * pendientes. En pendientes `deleted_at` es de cuando salió de la agenda, no de la cancelación.
   */
  private findCancellation(
    event: VisitEventRow,
  ): { occurredAt: Date; actorUserId: string | null } | null {
    if (
      !event.causeReportedAt &&
      event.status === ScheduleEventStatus.CANCELLED &&
      event.deletedAt &&
      event.deletedAt >= event.updatedAt
    ) {
      return { occurredAt: event.deletedAt, actorUserId: event.updatedBy };
    }
    return event.cancelledAt
      ? { occurredAt: event.cancelledAt, actorUserId: event.cancelledById }
      : null;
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
