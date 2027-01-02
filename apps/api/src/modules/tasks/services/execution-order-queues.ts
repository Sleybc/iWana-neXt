import { EXECUTION_ORDER_TERMINAL_STATUSES, type ExecutionOrderQueue } from '@iwana/shared';

/**
 * Colas de la bandeja de OT (contrato de listado v1.2, spec
 * 2026-11-19-mod11-bandeja-ordenes-colas-ux §3 H y §4; 2027-01-01 §6 B7).
 *
 * Un único predicado por cola, usado tanto en el `andWhere` del listado como
 * en el `COUNT(*) FILTER (WHERE …)` de los conteos: así el conteo de cada cola
 * es por construcción el `meta.total` de esa cola (CA-9). El predicado se
 * añade SIEMPRE sobre el QB ya scopeado (tenant, alcance del actor, anuladas
 * fuera, filtros sueltos y búsqueda), nunca en su lugar (R3).
 *
 * Nombres de parámetro con prefijo `queue` para no colisionar con los del QB.
 */
export interface ExecutionOrderQueueContext {
  /** `sub` del JWT verificado: «Mías» nunca sale del input. */
  actorSub: string;
  /** Zona IANA del tenant (R6): «Hoy» nunca usa la zona del servidor. */
  timezone: string;
  /** Instante de referencia de «Hoy» y de «Atrasadas». */
  now: Date;
}

export interface ExecutionOrderQueuePredicate {
  sql: string;
  params: Record<string, unknown>;
}

const ACTIVE_SQL = 'order.status NOT IN (:...queueTerminalStatuses)';

/** Inicio del día civil de `:queueNow` en `:queueTimezone`, como instante. */
const TODAY_START_SQL =
  "(date_trunc('day', CAST(:queueNow AS timestamptz) AT TIME ZONE CAST(:queueTimezone AS text))" +
  ' AT TIME ZONE CAST(:queueTimezone AS text))';
const TOMORROW_START_SQL =
  "((date_trunc('day', CAST(:queueNow AS timestamptz) AT TIME ZONE CAST(:queueTimezone AS text))" +
  " + interval '1 day') AT TIME ZONE CAST(:queueTimezone AS text))";

export function buildExecutionOrderQueuePredicate(
  queue: Exclude<ExecutionOrderQueue, 'ALL'>,
  context: ExecutionOrderQueueContext,
): ExecutionOrderQueuePredicate {
  const terminal = { queueTerminalStatuses: [...EXECUTION_ORDER_TERMINAL_STATUSES] };
  switch (queue) {
    case 'ACTIVE':
      return { sql: `(${ACTIVE_SQL})`, params: terminal };
    case 'TO_SCHEDULE':
      return {
        sql: `(${ACTIVE_SQL} AND order.planned_window_start_at IS NULL)`,
        params: terminal,
      };
    case 'UNASSIGNED':
      return {
        sql: `(${ACTIVE_SQL} AND order.assigned_technician_id IS NULL AND order.assigned_crew_id IS NULL)`,
        params: terminal,
      };
    case 'TODAY':
      return {
        sql:
          `(order.planned_window_start_at >= ${TODAY_START_SQL}` +
          ` AND order.planned_window_start_at < ${TOMORROW_START_SQL})`,
        params: { queueNow: context.now.toISOString(), queueTimezone: context.timezone },
      };
    case 'MINE':
      return {
        sql: `(${ACTIVE_SQL} AND order.assigned_technician_id = :queueActorSub)`,
        params: { ...terminal, queueActorSub: context.actorSub },
      };
    case 'OVERDUE':
      return {
        sql: `(${ACTIVE_SQL} AND order.planned_window_end_at < CAST(:queueNow AS timestamptz))`,
        params: { ...terminal, queueNow: context.now.toISOString() },
      };
  }
}

export interface ExecutionOrderQueueSort {
  column: string;
  nulls?: 'NULLS LAST';
}

/** Orden ascendente propio de cada cola; `ALL` conserva el del listado. */
export const EXECUTION_ORDER_QUEUE_SORT: Record<
  Exclude<ExecutionOrderQueue, 'ALL'>,
  ExecutionOrderQueueSort
> = {
  ACTIVE: { column: 'order.planned_window_start_at', nulls: 'NULLS LAST' },
  MINE: { column: 'order.planned_window_start_at', nulls: 'NULLS LAST' },
  UNASSIGNED: { column: 'order.planned_window_start_at', nulls: 'NULLS LAST' },
  TODAY: { column: 'order.planned_window_start_at', nulls: 'NULLS LAST' },
  TO_SCHEDULE: { column: 'order.created_at' },
  // Sin ventana no entra en la cola: no hay nulos que ubicar.
  OVERDUE: { column: 'order.planned_window_end_at' },
};

/** Vencimiento del historial: el mismo cálculo que usa la purga (migración 258). */
export const EXECUTION_ORDER_HISTORY_EXPIRY_SQL =
  'execution_order_history_expires_at(order.tenant_id, order.id, order.closed_at, order.retention_extension_months)';

/** Filtro `EXPIRING_30_DAYS`: terminada, y vence después de ahora y dentro de 30 días. */
// atajo: recorre todas las terminadas, ~0,3 s con 5.000 y ~3,3 s con 50.000; prefiltrar por closed_at al pasar de 10.000
export const EXECUTION_ORDER_HISTORY_EXPIRING_SQL =
  `(order.status IN (:...historyTerminalStatuses) AND ${EXECUTION_ORDER_HISTORY_EXPIRY_SQL} > now()` +
  ` AND ${EXECUTION_ORDER_HISTORY_EXPIRY_SQL} <= now() + interval '30 days')`;

/** Escapa `\`, `%` y `_` para un `LIKE … ESCAPE '\'`. */
export function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/gu, (char) => `\\${char}`);
}
