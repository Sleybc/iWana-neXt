'use client';

// Consultas de los bloques del detalle. El detalle se monta por tarea (`key`), así que una
// respuesta en vuelo nunca pinta datos de otra.
import { useCallback, useEffect, useRef, useState } from 'react';
import { ScheduleEventStatus, VisitRequestStatus } from '@iwana/shared';
import { tasksApi, type OperationalTaskRecord, type TaskLinks } from '@/lib/api-client';
import { isTerminalStatus } from './execution-order-moment';
import type { TaskWorkState } from './task-detail-actions';
import { buildTaskHistory, type TaskHistoryEntry } from './task-history';

export interface BlockQuery<T> {
  status: 'loading' | 'ready' | 'error';
  data: T | null;
  reload: () => void;
}

function useBlockQuery<T>(fetcher: () => Promise<T>): BlockQuery<T> {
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
    reload();
    return () => {
      requestRef.current += 1;
    };
  }, [reload]);

  return { ...state, reload };
}

export type TaskLinkKey = keyof TaskLinks;

/** Cada vínculo de `GET /tasks/:id/links`, con su propia carga. */
export type TaskLinkBlocks = {
  // `retry`: se está repitiendo un bloque que falló, y sigue a la vista.
  [K in TaskLinkKey]: TaskLinks[K] | { state: 'LOADING'; retry?: boolean };
};

const LINK_KEYS: readonly TaskLinkKey[] = ['visit', 'executionOrder', 'supportTicket'];

const LOADING_LINKS: TaskLinkBlocks = {
  visit: { state: 'LOADING' },
  executionOrder: { state: 'LOADING' },
  supportTicket: { state: 'LOADING' },
};

function useTaskLinks(taskId: string) {
  const [blocks, setBlocks] = useState<TaskLinkBlocks>(LOADING_LINKS);
  const requestRef = useRef<Partial<Record<TaskLinkKey, number>>>({});
  const sequenceRef = useRef(0);

  /** Reintentar un bloque no vuelve a poner en carga los demás. */
  const reload = useCallback(
    (keys: readonly TaskLinkKey[] = LINK_KEYS) => {
      const requestId = ++sequenceRef.current;
      for (const key of keys) requestRef.current[key] = requestId;
      const apply = (links: Partial<TaskLinks>) =>
        setBlocks((previous) => {
          const next: Record<string, unknown> = { ...previous };
          for (const key of keys) {
            if (requestRef.current[key] === requestId) {
              next[key] = links[key] ?? { state: 'UNAVAILABLE' };
            }
          }
          return next as TaskLinkBlocks;
        });
      setBlocks((previous) => {
        const next: Record<string, unknown> = { ...previous };
        for (const key of keys) {
          const block = previous[key];
          const retry = block.state === 'UNAVAILABLE' || (block.state === 'LOADING' && block.retry);
          next[key] = retry ? { state: 'LOADING', retry: true } : { state: 'LOADING' };
        }
        return next as TaskLinkBlocks;
      });
      tasksApi
        .links(taskId)
        .then(apply)
        .catch(() => apply({}));
    },
    [taskId],
  );

  useEffect(() => reload(), [reload]);

  return { blocks, reload };
}

const CLOSED_VISIT_REQUESTS: ReadonlySet<VisitRequestStatus> = new Set([
  VisitRequestStatus.CLOSED,
  VisitRequestStatus.CANCELLED,
  VisitRequestStatus.REJECTED,
  VisitRequestStatus.EXPIRED,
]);

/** `HIDDEN` y `UNAVAILABLE` quedan en `unknown`: nunca se afirma que no hay visita. */
export function getVisitWorkState(link: TaskLinkBlocks['visit']): TaskWorkState {
  if (link.state === 'LOADING') return 'loading';
  if (link.state === 'NONE') return 'none';
  if (link.state !== 'FOUND') return 'unknown';
  const { requestStatus, appointmentStatus } = link;
  if (appointmentStatus === ScheduleEventStatus.COMPLETED) return 'none';
  if (requestStatus) return CLOSED_VISIT_REQUESTS.has(requestStatus) ? 'none' : 'open';
  // Cita creada sin solicitud: solo cuenta mientras siga pendiente.
  return appointmentStatus &&
    appointmentStatus !== ScheduleEventStatus.CANCELLED &&
    appointmentStatus !== ScheduleEventStatus.NO_SHOW
    ? 'open'
    : 'none';
}

export function getOrderWorkState(link: TaskLinkBlocks['executionOrder']): TaskWorkState {
  if (link.state === 'LOADING') return 'loading';
  if (link.state === 'NONE') return 'none';
  if (link.state !== 'FOUND') return 'unknown';
  return isTerminalStatus(link.status) ? 'none' : 'open';
}

export interface TaskDetailData {
  history: BlockQuery<TaskHistoryEntry[]>;
  links: TaskLinkBlocks;
  reloadLinks: (keys?: readonly TaskLinkKey[]) => void;
  visitState: TaskWorkState;
  orderState: TaskWorkState;
}

export function useTaskDetailData(task: OperationalTaskRecord): TaskDetailData {
  const history = useBlockQuery(async () => {
    const [events, assignments] = await Promise.all([
      tasksApi.timeline(task.id),
      tasksApi.assignmentHistory(task.id),
    ]);
    return buildTaskHistory(events, assignments);
  });
  const { blocks, reload } = useTaskLinks(task.id);

  return {
    history,
    links: blocks,
    reloadLinks: reload,
    visitState: getVisitWorkState(blocks.visit),
    orderState: getOrderWorkState(blocks.executionOrder),
  };
}
