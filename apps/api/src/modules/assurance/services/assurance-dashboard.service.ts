import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { SupportTicket, TenantContext, runInTenantSchema } from '@iwana/db';
import {
  ASSURANCE_WORK_QUEUES,
  SlaBreachStatus,
  TicketStatus,
  type AssuranceWorkQueueCounts,
} from '@iwana/shared';
import {
  ACTIVE_TICKET_SQL,
  FIRST_RESPONSE_PENDING_SQL,
  SLA_BREACH_CASE_SQL,
  WORK_QUEUE_PREDICATE_SQL,
} from './ticket-list-sql';
import { SettingsPriorityTenantReadPort } from '../../tenant/ports/settings-priority-tenant-read.port';
import { civilDateIn, readDailySeries } from '../dashboard/assurance-dashboard-series.service';

export interface AssuranceDashboardSummary {
  openCount: number;
  assignedCount: number;
  inProgressCount: number;
  atRiskCount: number;
  breachedCount: number;
  resolvedTodayCount: number;
  /** Reparto de `breachedCount` entre casos activos y terminales (D5: incluye terminales). */
  breachedBreakdown: { active: number; finished: number };
  /** Reparto de `atRiskCount` según el plazo que está en riesgo. */
  dueSoonBreakdown: { firstResponse: number; resolution: number };
  /**
   * Últimos 7 días civiles del tenant, sin importados, del más antiguo a hoy; el último `count`
   * es `resolvedTodayCount`.
   */
  resolvedByDay: Array<{ date: string; count: number }>;
  fieldServicePendingCount: number;
  byPriority: Record<string, number>;
  byType: Record<string, number>;
  /** Casos activos por área (`queue_name`). */
  byQueue: Record<string, number>;
  /** Spec MOD10 bandeja §3 J: conteo por cola de trabajo, relativo a quien consulta. */
  byWorkQueue: AssuranceWorkQueueCounts;
}

const STATUS_COUNTS = {
  openCount: TicketStatus.OPEN,
  assignedCount: TicketStatus.ASSIGNED,
  inProgressCount: TicketStatus.IN_PROGRESS,
  fieldServicePendingCount: TicketStatus.FIELD_SERVICE_REQUESTED,
} as const;

const RESOLVED_HISTORY_DAYS = 7;

/**
 * Resumen operativo de la Mesa de ayuda con agregados SQL (spec MOD10 bandeja CA-11): ningún
 * ticket se carga en memoria. Las colas usan los mismos predicados que el listado (CA-10).
 */
@Injectable()
export class AssuranceDashboardService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly tenantSettings: SettingsPriorityTenantReadPort,
  ) {}

  async getSummary(actorId: string): Promise<AssuranceDashboardSummary> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const { timezone } = await this.tenantSettings.getSnapshot({ tenantId });
    const asOf = civilDateIn(new Date(), timezone);
    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const base = () =>
        qr.manager
          .createQueryBuilder(SupportTicket, 'st')
          .where('st.tenant_id = :tenantId', { tenantId });

      const totals = base().select([]).setParameters({ workQueueActorId: actorId });
      for (const [key, status] of Object.entries(STATUS_COUNTS)) {
        totals.addSelect(`COUNT(*) FILTER (WHERE st.status = '${status}')::int`, key);
      }
      totals
        .addSelect(
          `COUNT(*) FILTER (WHERE (${SLA_BREACH_CASE_SQL}) = '${SlaBreachStatus.AT_RISK}')::int`,
          'atRiskCount',
        )
        .addSelect(
          `COUNT(*) FILTER (WHERE ${WORK_QUEUE_PREDICATE_SQL.breached} AND ${ACTIVE_TICKET_SQL})::int`,
          'breachedActiveCount',
        )
        .addSelect(
          `COUNT(*) FILTER (WHERE ${WORK_QUEUE_PREDICATE_SQL.dueSoon} AND ${FIRST_RESPONSE_PENDING_SQL})::int`,
          'atRiskFirstResponseCount',
        );
      for (const queue of ASSURANCE_WORK_QUEUES) {
        totals.addSelect(
          `COUNT(*) FILTER (WHERE ${WORK_QUEUE_PREDICATE_SQL[queue]})::int`,
          `queue_${queue}`,
        );
      }
      const row = ((await totals.getRawOne()) ?? {}) as Record<string, number | null>;

      const groupBy = async (column: 'priority' | 'type' | 'queue_name') => {
        const rows = (await base()
          .andWhere(ACTIVE_TICKET_SQL)
          .andWhere(`st.${column} IS NOT NULL`)
          .select(`st.${column}::text`, 'key')
          .addSelect('COUNT(*)::int', 'count')
          .groupBy(`st.${column}`)
          .getRawMany()) as Array<{ key: string; count: number }>;
        return Object.fromEntries(rows.map((item) => [item.key, Number(item.count)]));
      };

      const count = (key: string) => Number(row[key] ?? 0);
      const byWorkQueue = Object.fromEntries(
        ASSURANCE_WORK_QUEUES.map((queue) => [queue, count(`queue_${queue}`)]),
      ) as AssuranceWorkQueueCounts;

      const series = await readDailySeries(qr, {
        tenantId,
        timezone,
        asOf,
        days: RESOLVED_HISTORY_DAYS,
      });
      const resolvedByDay = series.map(({ date, resolved }) => ({ date, count: resolved }));

      return {
        openCount: count('openCount'),
        assignedCount: count('assignedCount'),
        inProgressCount: count('inProgressCount'),
        atRiskCount: count('atRiskCount'),
        breachedCount: byWorkQueue.breached,
        resolvedTodayCount: resolvedByDay[resolvedByDay.length - 1]!.count,
        breachedBreakdown: {
          active: count('breachedActiveCount'),
          finished: byWorkQueue.breached - count('breachedActiveCount'),
        },
        dueSoonBreakdown: {
          firstResponse: count('atRiskFirstResponseCount'),
          resolution: count('atRiskCount') - count('atRiskFirstResponseCount'),
        },
        resolvedByDay,
        fieldServicePendingCount: count('fieldServicePendingCount'),
        byPriority: await groupBy('priority'),
        byType: await groupBy('type'),
        byQueue: await groupBy('queue_name'),
        byWorkQueue,
      };
    });
  }
}
