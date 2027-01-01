// apps/portal/src/components/operations/TasksInboxClient.tsx
// Bandeja de tareas de /dashboard/operations/tasks. Extracción F2 (split de
// OperationsClient.tsx); integración F5: lee `meta` del envelope (contrato
// operational-tasks.ts v1), el pie se elige por
// `meta.capabilities.randomAccess` (ADR-065 — un solo pie), y página, tamaño,
// filtros y detalle viven en la URL vía `tasks-query.ts` (ADR-065 §9:
// página → push, filtro/tamaño → replace + página 1).
//
// Fin del crawl (spec §4.8): el directorio de usuarios desaparece; el
// responsable se muestra con `responsibleLabel` proyectado por el backend
// y el filtro usa el typeahead `GET /users/search` con degradación 403
// visible (D-P1, Salida 2).
//
// Colas del servidor, búsqueda, vacíos y error según la spec 2027-01-01 §3 y §7. El texto buscado
// vive solo en memoria: puede ser el nombre de un cliente y se pierde al recargar (C6-8). Deep link `?taskId=`
// (spec §4.6) con cierre no destructivo (CA-06). El detalle lee sus propios
// bloques; aquí solo vive la tarea abierta.
'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Card,
  EmptyState,
  ErrorState,
} from '@iwana/ui';
import { TaskSearchTermSchema, type TaskQueue, type TaskQueueCounts } from '@iwana/shared';
import type { ListTasksQuery, OperationalTaskRecord } from '@/lib/api-client';
import { tasksApi } from '@/lib/api-client';
import type { ListMeta } from '@iwana/shared';
import { TASKS_CREATE_PERMISSIONS, hasAnyOf } from '@/components/access-control/permission-groups';
import { usePermissions } from '@/components/access-control/permissions-context';
import { useAuth } from '@/components/auth/AuthProvider';
import { useSessionUser } from '@/components/auth/use-session-user';
import { CompanyZoneScope } from '@/components/shared/company-zone';
import { EMPTY_LIST_META, listPageWindow, normalizeListMeta } from '@/lib/list-meta';
import { PORTAL_DEFAULT_PAGE_SIZE } from '@/lib/portal-page-size';
import { mergeUrlSearchParams, withSearchParams } from '@/lib/merge-url-search-params';
import { TaskDetailDrawer } from './TaskDetailDrawer';
import { TasksTable } from './TasksTable';
import { TasksToolbar, type TasksToolbarProps } from './TasksToolbar';
import { mapOperationsError } from './execution-order-requirements';
import { isRetryableTaskError, mapTaskCodeError } from './task-errors';
import { isUuid } from '@/components/assurance/assurance-ticket-links';
import {
  defaultTaskSort,
  parseTasksInboxQuery,
  queueAfterFilter,
  readTaskQueueCounts,
  resolveTaskQueue,
  serializeTasksInboxQuery,
  type TasksInboxQuery,
  type TasksInboxQueryPatch,
} from './tasks-query';
import { AlertCircle, Info } from 'lucide-react';

const TASKS_PATH = '/dashboard/operations/tasks';

/** Una sola lectura de la zona de la empresa para la bandeja, su tabla y el detalle. */
export function TasksInboxClient() {
  return (
    <CompanyZoneScope>
      <TasksInbox />
    </CompanyZoneScope>
  );
}

function TasksInbox() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { status: permissionsStatus, hasPermission } = usePermissions();
  const canCreateTasks =
    permissionsStatus === 'ready' && hasAnyOf(hasPermission, TASKS_CREATE_PERMISSIONS);

  // ── Estado de bandeja en la URL (ADR-065 §9) ─────────────────────────────
  // La query se deriva del STRING de la URL (no de la identidad del objeto
  // `useSearchParams()`), de modo que un re-render sin navegación no
  // reinicia la carga.
  const searchString = searchParams.toString();
  const query = useMemo(
    () => parseTasksInboxQuery(new URLSearchParams(searchString)),
    [searchString],
  );

  const activeQueue = resolveTaskQueue(query);
  const activeSort = query.sortBy ?? defaultTaskSort(activeQueue);
  const [search, setSearch] = useState('');
  // Fuera de 2 a 100 caracteres no hay búsqueda: se ve el listado normal.
  const parsedSearch = TaskSearchTermSchema.safeParse(search);
  const searchTerm = parsedSearch.success ? parsedSearch.data : '';

  const [tasks, setTasks] = useState<OperationalTaskRecord[]>([]);
  const [queueCounts, setQueueCounts] = useState<TaskQueueCounts | null>(null);
  const [tasksMeta, setTasksMeta] = useState<ListMeta>(EMPTY_LIST_META);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState<{
    text: string;
    /** Texto propio del código de la API; `null`: error sin código conocido. */
    known: string | null;
    retryable: boolean;
    duringSearch: boolean;
  } | null>(null);
  const [selectedTask, setSelectedTask] = useState<OperationalTaskRecord | null>(null);
  // Deep link `?taskId=` inexistente o sin acceso (UX spec §6.3, estado E7):
  // redacción genérica que no confirma la existencia del recurso.
  const [detailLinkError, setDetailLinkError] = useState<string | null>(null);
  const { user } = useAuth();
  const userId = useSessionUser(user, error !== null)?.id ?? null;
  const listRequestRef = useRef(0);
  const hasLoadedRef = useRef(false);
  const metaRef = useRef<ListMeta>(EMPTY_LIST_META);
  // PROD-UX #7 (OLA 4.1): al cerrar por deep link no hay disparador de fila
  // al que devolver el foco; el contenedor lo lleva al encabezado de la región
  // de resultados. La apertura por fila conserva el retorno al disparador.
  const resultsHeaderRef = useRef<HTMLHeadingElement | null>(null);
  const openedFromRowRef = useRef(false);
  // `taskId` que el cierre acaba de retirar: `router.replace` es asíncrono, así
  // que durante unos renders la URL aún lo trae con el detalle ya vacío. Sin
  // esta marca, el efecto del deep link lo volvía a pedir y reabría el drawer.
  const closingTaskIdRef = useRef<string | null>(null);

  const taskIdParam = searchParams.get('taskId');

  const loadTasks = useCallback(
    async (options?: { append?: boolean }) => {
      const append = options?.append === true;
      const currentPage = metaRef.current.page ?? 1;
      const nextPage = append ? currentPage + 1 : (query.page ?? 1);
      const limit = query.limit ?? PORTAL_DEFAULT_PAGE_SIZE;
      const requestId = ++listRequestRef.current;

      if (append) {
        setIsLoadingMore(true);
      } else if (hasLoadedRef.current) {
        setIsRefreshing(true);
      }

      setError(null);
      try {
        const params: ListTasksQuery = {
          queue: activeQueue,
          ...(query.status ? { status: query.status } : {}),
          ...(query.type ? { type: query.type } : {}),
          ...(query.responsibleRefId ? { responsibleRefId: query.responsibleRefId } : {}),
          ...(query.ticketId ? { ticketId: query.ticketId } : {}),
          ...(query.priority ? { priority: query.priority } : {}),
          ...(query.due ? { due: query.due } : {}),
          ...(activeSort === 'dueAt' ? { sortBy: 'dueAt', sortDir: 'asc' as const } : {}),
          page: nextPage,
          limit,
        };
        const response = searchTerm
          ? await tasksApi.search({ ...params, search: searchTerm })
          : await tasksApi.list(params);
        if (requestId !== listRequestRef.current) {
          return;
        }
        const meta = normalizeListMeta(response.meta, {
          dataLength: response.data.length,
          limit,
        });
        metaRef.current = meta;
        setTasksMeta(meta);
        setQueueCounts(readTaskQueueCounts(response.queueCounts));
        setTasks((prev) => (append ? [...prev, ...response.data] : response.data));
        hasLoadedRef.current = true;
      } catch (loadError) {
        if (requestId !== listRequestRef.current) {
          return;
        }
        const known = mapTaskCodeError(loadError);
        // Sin código conocido, texto propio: nunca el mensaje de la API.
        setError({
          text: known ?? 'Revisa tu conexión e inténtalo de nuevo.',
          known,
          retryable: isRetryableTaskError(loadError),
          duringSearch: Boolean(searchTerm),
        });
        // Contrato de componente v1.1 §6.7: la tabla conserva el último dato
        // válido. Solo se limpia la grilla cuando nunca hubo una carga exitosa:
        // sin filas previas el error sustituye a la composición vacía.
        if (!append && !hasLoadedRef.current) {
          metaRef.current = EMPTY_LIST_META;
          setTasksMeta(EMPTY_LIST_META);
          setTasks([]);
        }
      } finally {
        if (requestId === listRequestRef.current) {
          setIsLoadingMore(false);
          setIsRefreshing(false);
          setIsLoading(false);
        }
      }
    },
    [query, activeQueue, activeSort, searchTerm],
  );

  const loadTasksRef = useRef(loadTasks);
  loadTasksRef.current = loadTasks;

  // Carga (y recarga) al cambiar el estado de la URL. El append del modo
  // «Cargar más» es explícito: no participa de este efecto.
  useEffect(() => {
    void loadTasks();
  }, [loadTasks]);

  // El botón «Reintentar» desaparece con el error: el foco no se queda en `body`.
  const retryLoad = useCallback(async () => {
    await loadTasksRef.current();
    window.requestAnimationFrame(() => {
      if (document.activeElement === document.body) resultsHeaderRef.current?.focus();
    });
  }, []);

  /** Escribe la bandeja en la URL (el detalle `taskId` viaja en la query). */
  const updateQuery = useCallback(
    (patch: TasksInboxQueryPatch, history: 'push' | 'replace') => {
      const serialized = serializeTasksInboxQuery({ ...query, queue: activeQueue, ...patch });
      const href = withSearchParams(TASKS_PATH, serialized);
      if (history === 'push') {
        router.push(href, { scroll: false });
      } else {
        router.replace(href, { scroll: false });
      }
    },
    [activeQueue, query, router],
  );

  // ADR-065 §9: página → push (Atrás vuelve); filtro/tamaño → replace + página 1.
  const handleFilterChange: TasksToolbarProps['onFilterChange'] = (patch) => {
    const changed = <K extends 'status' | 'responsibleRefId'>(key: K) =>
      patch[key] && patch[key] !== query[key] ? patch[key] : undefined;
    updateQuery(
      {
        queue: queueAfterFilter(activeQueue, {
          status: changed('status') || undefined,
          responsibleRefId: changed('responsibleRefId'),
        }),
        // Un filtro vacío se retira de la URL.
        ...(Object.fromEntries(
          Object.entries(patch).map(([key, value]) => [key, value || undefined]),
        ) as TasksInboxQueryPatch),
        page: undefined,
      },
      'replace',
    );
  };
  /** Una cola reemplaza estado y responsable; conserva tipo, caso, prioridad y vencimiento. */
  const handleQueueChange = useCallback(
    (queue: TaskQueue) => {
      updateQuery(
        {
          queue,
          status: undefined,
          responsibleRefId: undefined,
          sortBy: undefined,
          page: undefined,
        },
        'replace',
      );
    },
    [updateQuery],
  );
  const handleSearchChange = useCallback(
    (value: string) => {
      setSearch(value);
      if (query.page) updateQuery({ page: undefined }, 'replace');
    },
    [query.page, updateQuery],
  );
  const handlePageChange = useCallback(
    (page: number) => {
      updateQuery({ page }, 'push');
    },
    [updateQuery],
  );
  const handlePageSizeChange = useCallback(
    (size: number) => {
      updateQuery({ limit: size, page: undefined }, 'replace');
    },
    [updateQuery],
  );
  const handleClearFilters = useCallback(() => {
    setSearch('');
    updateQuery(
      {
        status: undefined,
        type: undefined,
        responsibleRefId: undefined,
        ticketId: undefined,
        priority: undefined,
        due: undefined,
        page: undefined,
      },
      'replace',
    );
  }, [updateQuery]);

  // Receta del contrato §5: el modo lo calcula el contenedor desde `meta`.
  const randomAccess = tasksMeta.capabilities.randomAccess === true;
  const pageCount = tasksMeta.totalPages ?? (tasksMeta.total > 0 ? 1 : 0);
  const effectivePage = tasksMeta.page ?? query.page ?? 1;
  const pageSize = tasksMeta.limit || query.limit || PORTAL_DEFAULT_PAGE_SIZE;
  const { from, to } = listPageWindow({
    page: effectivePage,
    limit: pageSize,
    total: tasksMeta.total,
  });

  const pagination = randomAccess
    ? {
        randomAccess: true as const,
        page: effectivePage,
        pageCount,
        pageSize,
        onPageChange: handlePageChange,
        onPageSizeChange: handlePageSizeChange,
      }
    : {
        randomAccess: false as const,
        hasMore: tasksMeta.hasMore,
        onLoadMore: () => void loadTasks({ append: true }),
      };

  const hasActiveFilters = Boolean(
    query.status ||
    query.type ||
    query.responsibleRefId ||
    query.ticketId ||
    query.priority ||
    query.due ||
    searchTerm,
  );

  // M3.1 (UX spec §5.4): el alta desde la bandeja lleva su estado vigente como
  // `returnTo` para restaurarlo al volver —con el detalle abierto en éxito y
  // sin detalle al cancelar—.
  const createTaskHref = searchString
    ? withSearchParams(
        `${TASKS_PATH}/new`,
        mergeUrlSearchParams('', { returnTo: withSearchParams(TASKS_PATH, searchString) }),
      )
    : `${TASKS_PATH}/new`;

  const responsibleLabel = query.responsibleRefId
    ? (tasks.find((task) => task.responsibleRefId === query.responsibleRefId)?.responsibleLabel ??
      null)
    : null;

  // Deep link `?taskId=` (spec §4.6): resuelve el registro por id — la fila
  // puede no estar en la página actual de la bandeja. Si el detalle ya está
  // abierto para esa tarea (apertura por fila, que también escribe la URL),
  // no se refetcha: la resolución por URL es el único camino, no un duplicado.
  useEffect(() => {
    if (closingTaskIdRef.current !== null && closingTaskIdRef.current !== taskIdParam) {
      closingTaskIdRef.current = null;
    }
    if (!taskIdParam) {
      // PROD-UX #4 (OLA 4.1): al desaparecer el parámetro (p. ej. tras
      // «Ver todas las tareas») la alerta E7 deja de aplicar y no debe quedar
      // visible en la bandeja.
      setDetailLinkError(null);
      return;
    }
    if (selectedTask?.id === taskIdParam || closingTaskIdRef.current === taskIdParam) {
      return;
    }
    // Un `taskId` que no es UUID no llega a la API: es un enlace roto (E7).
    if (!isUuid(taskIdParam)) {
      setDetailLinkError('invalid');
      return;
    }
    let cancelled = false;
    setDetailLinkError(null);
    tasksApi
      .get(taskIdParam)
      .then((task) => {
        if (cancelled) {
          return;
        }
        setSelectedTask(task);
      })
      .catch((detailError: unknown) => {
        if (cancelled) {
          return;
        }
        setDetailLinkError(mapOperationsError(detailError));
      });
    return () => {
      cancelled = true;
    };
  }, [taskIdParam, selectedTask?.id]);

  /** Apertura por fila: estado local inmediato + parámetro en la URL (spec §4.6). */
  const handleOpenRow = useCallback(
    (task: OperationalTaskRecord) => {
      openedFromRowRef.current = true;
      closingTaskIdRef.current = null;
      setSelectedTask(task);
      const nextSearch = mergeUrlSearchParams(searchParams, { taskId: task.id });
      router.push(withSearchParams(TASKS_PATH, nextSearch), { scroll: false });
    },
    [router, searchParams],
  );

  // Una respuesta tardía de otra tarea refresca la bandeja, pero no el detalle abierto.
  const handleTaskChange = useCallback((updated: OperationalTaskRecord) => {
    const swap = (previous: OperationalTaskRecord) =>
      previous.id === updated.id ? updated : previous;
    setSelectedTask((previous) => (previous ? swap(previous) : previous));
    setTasks((previous) => previous.map(swap));
    void loadTasksRef.current();
  }, []);

  /** Nombre del responsable para el detalle: el del servidor, «Tú» o el genérico; nunca el id. */
  function responsibleName(task: OperationalTaskRecord): string {
    if (task.responsibleLabel) return task.responsibleLabel;
    return task.responsibleRefId === userId ? 'Tú' : 'Responsable asignado';
  }

  function closeTaskDetail() {
    // Sin fila a la que volver (enlace, o la tarea salió de la cola) va al encabezado.
    const openedFromRow =
      openedFromRowRef.current && tasks.some((row) => row.id === selectedTask?.id);
    openedFromRowRef.current = false;
    closingTaskIdRef.current = taskIdParam;
    setSelectedTask(null);
    // Cierre no destructivo (spec §4.6; CA-06): retira solo `taskId` y
    // preserva filtros, página y orden.
    router.replace(
      withSearchParams(TASKS_PATH, mergeUrlSearchParams(searchParams, { taskId: null })),
    );
    if (!openedFromRow) {
      // Deep link sin disparador de fila: el foco aterriza en el encabezado de
      // la región de resultados (UX spec §8.2.2/§11.3).
      window.requestAnimationFrame(() => {
        resultsHeaderRef.current?.focus();
      });
    }
  }

  function renderEmptyState() {
    const clearAction = (
      <Button type="button" variant="outline" size="sm" onClick={handleClearFilters}>
        Limpiar filtros
      </Button>
    );
    const otherFilters = Boolean(
      query.status ||
      query.type ||
      query.responsibleRefId ||
      query.ticketId ||
      query.priority ||
      query.due ||
      searchTerm,
    );
    // Sin conteos, solo una cola elegida puede asegurar que hay tareas en otras.
    const emptyQueue =
      activeQueue === 'MINE'
        ? !otherFilters
        : activeQueue !== 'ALL' && (queueCounts ? queueCounts.ALL > 0 : query.queue !== undefined);
    if (!emptyQueue && query.ticketId) {
      return (
        <EmptyState
          variant="block"
          icon={<Info />}
          title="No hay tareas para ese caso"
          message="Limpia los filtros para ver todas las tareas."
          action={clearAction}
        />
      );
    }
    if (emptyQueue) {
      return (
        <EmptyState
          variant="block"
          icon={<Info />}
          title={
            activeQueue === 'MINE' ? 'No tienes tareas asignadas' : 'No hay tareas en esta cola'
          }
          message="Las demás están en «Todas»."
          action={
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => handleQueueChange('ALL')}
            >
              Ver todas
            </Button>
          }
        />
      );
    }
    if (hasActiveFilters) {
      return (
        <EmptyState
          variant="block"
          icon={<Info />}
          title="No hay tareas con estos filtros"
          message="Prueba con otros filtros o límpialos para ver todas las tareas."
          action={clearAction}
        />
      );
    }
    return (
      <EmptyState
        variant="block"
        icon={<Info />}
        title="Aún no hay tareas"
        message="Cuando se cree una tarea, aparecerá aquí con su estado y su fecha de vencimiento."
        {...(canCreateTasks
          ? {
              action: (
                <Button asChild={true} variant="primary" size="sm">
                  <Link href={createTaskHref}>Nueva tarea</Link>
                </Button>
              ),
            }
          : {})}
      />
    );
  }

  return (
    <div className="space-y-6">
      {error && tasks.length > 0 && (
        <Alert
          variant="error"
          icon={<AlertCircle />}
          live="polite"
          {...(error.retryable
            ? {
                action: (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => void retryLoad()}
                  >
                    Reintentar
                  </Button>
                ),
              }
            : {})}
        >
          <AlertTitle>
            {error.duringSearch ? 'No pudimos buscar' : 'No pudimos cargar la información'}
          </AlertTitle>
          <AlertDescription>
            {error.text}
            {error.duringSearch
              ? ' Abajo sigue la lista anterior: no es el resultado de esta búsqueda.'
              : null}
          </AlertDescription>
        </Alert>
      )}

      {detailLinkError && (
        <Alert
          variant="error"
          icon={<AlertCircle />}
          live="polite"
          action={
            <Button asChild={true} variant="secondary" size="sm">
              <Link href={TASKS_PATH}>Ver todas las tareas</Link>
            </Button>
          }
        >
          <AlertTitle>No pudimos abrir esta tarea</AlertTitle>
          <AlertDescription>
            El enlace puede estar desactualizado o el elemento puede no estar disponible para ti.
          </AlertDescription>
        </Alert>
      )}

      {/* Destino del foco al cerrar un detalle abierto por enlace (spec §2). */}
      <h2 ref={resultsHeaderRef} tabIndex={-1} className="sr-only">
        Tareas
      </h2>

      <Card padding="none" className="overflow-hidden">
        <TasksToolbar
          filters={{
            status: query.status ?? '',
            type: query.type ?? '',
            responsibleRefId: query.responsibleRefId ?? '',
            ticketId: query.ticketId ?? '',
            priority: query.priority ?? '',
            due: query.due ?? '',
          }}
          queue={activeQueue}
          queueCounts={queueCounts}
          sort={activeSort}
          search={search}
          onQueueChange={handleQueueChange}
          onSearchChange={handleSearchChange}
          onFilterChange={handleFilterChange}
          onClearFilters={handleClearFilters}
          onRefresh={() => void loadTasks()}
          isRefreshing={isRefreshing}
          responsibleLabel={responsibleLabel}
          hasResults={tasks.length > 0}
        />

        {!isLoading && tasks.length === 0 ? (
          <div className="border-t border-line-subtle p-4">
            {/* El error sin filas previas sustituye al vacío (contrato de componente §6.7). */}
            {error ? (
              <ErrorState
                message={error.known ?? 'No pudimos cargar la información'}
                retryLabel="Reintentar"
                onRetry={error.retryable ? () => void retryLoad() : undefined}
                isRetrying={isRefreshing}
              />
            ) : (
              renderEmptyState()
            )}
          </div>
        ) : (
          <TasksTable
            tasks={tasks}
            total={tasksMeta.total}
            isLoading={isLoading}
            refreshing={isRefreshing || isLoadingMore}
            from={from}
            to={to}
            onOpenRow={handleOpenRow}
            activeRowId={selectedTask?.id ?? taskIdParam}
            pagination={pagination}
          />
        )}
      </Card>

      <TaskDetailDrawer
        open={Boolean(selectedTask)}
        task={selectedTask}
        responsibleName={selectedTask ? responsibleName(selectedTask) : ''}
        userId={userId}
        onClose={closeTaskDetail}
        onTaskChange={handleTaskChange}
      />
    </div>
  );
}
