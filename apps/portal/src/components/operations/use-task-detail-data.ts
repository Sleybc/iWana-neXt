'use client';

// Consultas de los bloques del detalle. El detalle se monta por tarea (`key`), así que una
// respuesta en vuelo nunca pinta datos de otra.
import { useCallback, useEffect, useRef, useState } from 'react';
import { AccessPermissionKey, WorkOrderSourceContext } from '@iwana/shared';
import {
  EXECUTION_ORDERS_READ_PERMISSIONS,
  hasAnyOf,
} from '@/components/access-control/permission-groups';
import { usePermissions } from '@/components/access-control/permissions-context';
import {
  tasksApi,
  wfmApi,
  type ExecutionOrderListItem,
  type OperationalTaskRecord,
  type WfmVisitRequest,
} from '@/lib/api-client';
import { isTerminalStatus } from './execution-order-moment';
import { taskTypeAllowsVisit, type TaskLinkState } from './task-detail-actions';
import { buildTaskHistory, type TaskHistoryEntry } from './task-history';

const LINKS_LIMIT = 20;

export interface BlockQuery<T> {
  /** `off`: sin permiso o sin nada que consultar; no se llamó a la API. */
  status: 'off' | 'loading' | 'ready' | 'error';
  data: T | null;
  reload: () => void;
}

function useBlockQuery<T>(enabled: boolean, fetcher: () => Promise<T>): BlockQuery<T> {
  const [state, setState] = useState<{ status: 'loading' | 'ready' | 'error'; data: T | null }>({
    status: 'loading',
    data: null,
  });
  const requestRef = useRef(0);
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;

  const reload = useCallback(() => {
    const requestId = ++requestRef.current;
    setState((previous) => ({ status: 'loading', data: previous.data }));
    fetcherRef
      .current()
      .then((data) => {
        if (requestId === requestRef.current) setState({ status: 'ready', data });
      })
      .catch(() => {
        if (requestId === requestRef.current) setState({ status: 'error', data: null });
      });
  }, []);

  useEffect(() => {
    if (enabled) reload();
    return () => {
      requestRef.current += 1;
    };
  }, [enabled, reload]);

  return enabled ? { ...state, reload } : { status: 'off', data: null, reload };
}

/** Estados de solicitud que ya no tienen trabajo pendiente. */
const CLOSED_VISIT_STATUSES: ReadonlySet<string> = new Set([
  'CLOSED',
  'CANCELLED',
  'REJECTED',
  'EXPIRED',
]);

// atajo: una solicitud agendada cuenta como abierta aunque su cita ya haya terminado (el listado no
// trae el estado del evento); se resuelve con el resumen de visita del paso 2.
export function isOpenVisit(visit: Pick<WfmVisitRequest, 'status'>): boolean {
  return !CLOSED_VISIT_STATUSES.has(visit.status);
}

export interface TaskOrders {
  /** La vigente: la primera sin terminar o, si no hay, la primera de la respuesta. */
  current: ExecutionOrderListItem | null;
  total: number;
}

export interface TaskDetailData {
  history: BlockQuery<TaskHistoryEntry[]>;
  visit: BlockQuery<WfmVisitRequest | null>;
  orders: BlockQuery<TaskOrders>;
  visitState: TaskLinkState;
  orderState: TaskLinkState;
}

export function useTaskDetailData(task: OperationalTaskRecord): TaskDetailData {
  const { status, hasPermission } = usePermissions();
  const ready = status === 'ready';
  const allowsVisit = taskTypeAllowsVisit(task.type);

  const history = useBlockQuery(true, async () => {
    const [events, assignments] = await Promise.all([
      tasksApi.timeline(task.id),
      tasksApi.assignmentHistory(task.id),
    ]);
    return buildTaskHistory(events, assignments);
  });

  const visit = useBlockQuery(
    ready && allowsVisit && hasPermission(AccessPermissionKey.WFM_DISPATCH_READ),
    async () => {
      const response = await wfmApi.visitRequests.list({
        originContext: WorkOrderSourceContext.TASKS,
        originRef: task.id,
        page: 1,
        limit: LINKS_LIMIT,
      });
      const newestFirst = [...response.items].sort(
        (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt),
      );
      return newestFirst.find(isOpenVisit) ?? newestFirst[0] ?? null;
    },
  );

  const orders = useBlockQuery(
    ready && hasAnyOf(hasPermission, EXECUTION_ORDERS_READ_PERMISSIONS),
    async () => {
      const response = await tasksApi.executionOrders.list({
        taskId: task.id,
        limit: LINKS_LIMIT,
      });
      return {
        current:
          response.data.find((order) => !isTerminalStatus(order.status)) ??
          response.data[0] ??
          null,
        total: response.meta?.total ?? response.data.length,
      };
    },
  );

  let visitState: TaskLinkState = allowsVisit ? 'unknown' : 'none';
  if (status === 'loading' || visit.status === 'loading') visitState = 'loading';
  else if (visit.status === 'ready') {
    visitState = visit.data && isOpenVisit(visit.data) ? 'open' : 'none';
  }

  let orderState: TaskLinkState = 'unknown';
  if (status === 'loading' || orders.status === 'loading') orderState = 'loading';
  else if (orders.status === 'ready' && orders.data) {
    const { current } = orders.data;
    if (current && !isTerminalStatus(current.status)) orderState = 'open';
    // Con alcance reducido no llegar ninguna no prueba que no exista.
    else if (hasPermission(AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ)) {
      orderState = 'none';
    }
  }

  return { history, visit, orders, visitState, orderState };
}
