// apps/portal/src/components/operations/ExecutionOrdersClient.tsx
// Cliente de la sub-ruta /dashboard/operations/execution-orders. En F5 se
// cablea la bandeja de OT contra el endpoint real `GET /tasks/execution-orders`
// (contrato congelado `execution-orders-list.ts` v1): página, tamaño, filtros
// y detalle en la URL (ADR-065 §9, vía `execution-orders-query.ts`), pie
// elegido por `meta.capabilities.randomAccess` (un solo pie, contrato de
// componente §5) y estados completos (skeleton con forma, vacíos E4/E5 con
// acción de la UX spec §6.2, error con reintento).
// La consola de la OT (hook extraído verbatim en F2 + `ExecutionOrderDrawer`)
// se conserva: mantiene vivos los deep links `?executionOrderId=` legados vía
// el despachador de la raíz (restricción 8 de F5).
'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  Button,
  Card,
  FilterChip,
  Alert,
  AlertTitle,
  AlertDescription,
  EmptyState,
} from '@iwana/ui';
import { AccessPermissionKey, NON_REALIZATION_EVIDENCE_REQUIREMENT_KEY } from '@iwana/shared';
import type { ExecutionOrderQueue, ExecutionOrderQueueCounts } from '@iwana/shared';
import type { ExecutionOrderListItem, ListExecutionOrdersQuery } from '@/lib/api-client';
import { tasksApi, wfmApi } from '@/lib/api-client';
import type { NonRealizationCause } from '@/lib/api-client';
import type { ListMeta } from '@iwana/shared';
import { usePermissions } from '@/components/access-control/permissions-context';
import { CompanyZoneScope, useCompanyZoneState } from '@/components/shared/company-zone';
import { dayRangeInstants, isCivilDayKey } from '@/lib/agenda-time';
import { EMPTY_LIST_META, listPageWindow, normalizeListMeta } from '@/lib/list-meta';
import { PORTAL_DEFAULT_PAGE_SIZE } from '@/lib/portal-page-size';
import { mergeUrlSearchParams, withSearchParams } from '@/lib/merge-url-search-params';
import { ExecutionOrderDrawer } from './ExecutionOrderDrawer';
import { ExecutionOrdersTable, ORDERS_RESOURCE } from './ExecutionOrdersTable';
import { ExecutionOrdersToolbar } from './ExecutionOrdersToolbar';
import { useExecutionOrderConsole } from './use-execution-order-console';
import { mapOperationsError } from './execution-order-requirements';
import { EXECUTION_ORDER_TO_SCHEDULE_LABEL } from './execution-order-window-copy';
import {
  EXECUTION_ORDER_FILTER_KEYS,
  parseExecutionOrdersQuery,
  readExecutionOrderQueueCounts,
  resolveExecutionOrderQueue,
  serializeExecutionOrdersQuery,
  type ExecutionOrdersQueryPatch,
} from './execution-orders-query';
import { AlertCircle, Info } from 'lucide-react';

const EXECUTION_ORDERS_PATH = '/dashboard/operations/execution-orders';

/**
 * H · Colas exactas del paso 2 (spec 2026-11-19 §3 H): las resuelve el
 * servidor con el parámetro `queue` y devuelve su conteo en `queueCounts`. Se
 * combinan con los filtros sueltos (Estado incluido). «Mías» solo para quien
 * ejecuta (D2); el servidor la resuelve con el usuario de la sesión.
 */
const QUEUE_CHIPS: ReadonlyArray<{ value: ExecutionOrderQueue; label: string }> = [
  { value: 'ACTIVE', label: 'Activas' },
  { value: 'OVERDUE', label: 'Atrasadas' },
  { value: 'TO_SCHEDULE', label: EXECUTION_ORDER_TO_SCHEDULE_LABEL },
  { value: 'UNASSIGNED', label: 'Sin asignar' },
  { value: 'TODAY', label: 'Hoy' },
  { value: 'MINE', label: 'Mías' },
  { value: 'ALL', label: 'Todas' },
];

/** El backend exige ISO 8601 datetime (`z.string().datetime()`); la URL guarda fecha-only
 * (YYYY-MM-DD) y los límites son el inicio y el fin de ese día en la zona de la empresa. */
function windowDateToIso(value: string, boundary: 'start' | 'end', timeZone: string): string {
  if (!isCivilDayKey(value)) return value;
  const { from, to } = dayRangeInstants(value, value, timeZone);
  return (boundary === 'start' ? from : to).toISOString();
}

function buildExecutionOrdersListParams(
  query: ListExecutionOrdersQuery,
  queue: ExecutionOrderQueue,
  page: number,
  limit: number,
  timeZone: string | null,
): ListExecutionOrdersQuery {
  return {
    queue,
    ...(query.status ? { status: query.status } : {}),
    ...(query.result ? { result: query.result } : {}),
    ...(query.workType ? { workType: query.workType } : {}),
    ...(query.assigneeId ? { assigneeId: query.assigneeId } : {}),
    ...(query.organizationSiteId ? { organizationSiteId: query.organizationSiteId } : {}),
    ...(query.ticketId ? { ticketId: query.ticketId } : {}),
    ...(query.taskId ? { taskId: query.taskId } : {}),
    ...(query.visitRequestId ? { visitRequestId: query.visitRequestId } : {}),
    // `loadOrders` no consulta con fechas mientras falte la zona de la empresa.
    ...(query.windowFrom && timeZone
      ? { windowFrom: windowDateToIso(query.windowFrom, 'start', timeZone) }
      : {}),
    ...(query.windowTo && timeZone
      ? { windowTo: windowDateToIso(query.windowTo, 'end', timeZone) }
      : {}),
    ...(query.number ? { number: query.number } : {}),
    ...(query.historyRetention ? { historyRetention: query.historyRetention } : {}),
    page,
    limit,
  };
}

/** Una sola lectura de la zona de la empresa para la bandeja, su tabla y la consola de la OT. */
export function ExecutionOrdersClient() {
  return (
    <CompanyZoneScope>
      <ExecutionOrdersInbox />
    </CompanyZoneScope>
  );
}

function ExecutionOrdersInbox() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { hasPermission } = usePermissions();
  const zoneState = useCompanyZoneState();
  const timeZone = zoneState.status === 'ready' ? zoneState.timeZone : null;
  const zoneError = zoneState.status === 'error' ? zoneState.message : null;
  const orderConsole = useExecutionOrderConsole();
  const { openExecutionOrder, closeExecutionOrder } = orderConsole;
  const executionOrderId = searchParams.get('executionOrderId');

  // ADR-077: el catálogo de causas habilita «No ejecutada» al cerrar. Solo quien puede cerrar
  // lo pide, una vez por sesión de la consola; si falla (permiso, red) el cierre conserva las
  // dos opciones de ejecución, sin alertas.
  const canExecuteOrders = hasPermission(AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_EXECUTE);
  const [nonRealizationCauses, setNonRealizationCauses] = useState<NonRealizationCause[] | null>(
    null,
  );
  const loadNonRealizationCauses = useCallback(() => {
    wfmApi.nonRealizationCauses
      .list()
      .then(setNonRealizationCauses)
      .catch(() => undefined);
  }, []);
  useEffect(() => {
    if (canExecuteOrders) loadNonRealizationCauses();
  }, [canExecuteOrders, loadNonRealizationCauses]);
  // El servidor rechazó la causa elegida: la lista se vuelve a pedir en cada rechazo.
  const { executionOrderCloseError } = orderConsole;
  useEffect(() => {
    if (executionOrderCloseError?.code === 'CLOSE_NOT_EXECUTED_REASON_INVALID') {
      loadNonRealizationCauses();
    }
  }, [executionOrderCloseError, loadNonRealizationCauses]);

  // ── Bandeja de OT (F5) ────────────────────────────────────────────────────
  const [orders, setOrders] = useState<ExecutionOrderListItem[]>([]);
  const [ordersMeta, setOrdersMeta] = useState<ListMeta>(EMPTY_LIST_META);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Sin `queueCounts` válido (servidor previo a v1.1 o respuesta malformada)
  // las colas se muestran sin conteo.
  const [queueCounts, setQueueCounts] = useState<ExecutionOrderQueueCounts | null>(null);
  const listRequestRef = useRef(0);
  const hasLoadedRef = useRef(false);
  const metaRef = useRef<ListMeta>(EMPTY_LIST_META);
  // PROD-UX #7 (OLA 4.1): al cerrar por deep link no hay disparador de fila
  // al que devolver el foco; el contenedor lo lleva al encabezado de la región
  // de resultados. La apertura por fila conserva el retorno al disparador.
  const resultsHeaderRef = useRef<HTMLHeadingElement | null>(null);
  const openedFromRowRef = useRef(false);
  const moreFiltersRef = useRef<HTMLButtonElement>(null);

  // La query se deriva del STRING de la URL (no de la identidad del objeto
  // `useSearchParams()`), de modo que un re-render sin navegación no
  // reinicia la carga.
  const searchString = searchParams.toString();
  const query = useMemo(
    () => parseExecutionOrdersQuery(new URLSearchParams(searchString)),
    [searchString],
  );
  // §3 I y CA-10: Activas solo cuando el enlace no trae filtros explícitos.
  const activeQueue = useMemo(
    () => resolveExecutionOrderQueue(new URLSearchParams(searchString)),
    [searchString],
  );

  // La zona solo interviene en el filtro de fechas: sin él, su llegada no recarga la bandeja.
  const hasDateFilter = Boolean(query.windowFrom || query.windowTo);
  const dateZone = hasDateFilter ? timeZone : null;
  const dateZoneError = hasDateFilter ? zoneError : null;

  const loadOrders = useCallback(
    async (options?: { append?: boolean }) => {
      const append = options?.append === true;
      const currentPage = metaRef.current.page ?? 1;
      const nextPage = append ? currentPage + 1 : (query.page ?? 1);
      // El tamaño lo manda la URL (sin `limit` es 20), no lo que respondió la carga anterior.
      const limit = query.limit || PORTAL_DEFAULT_PAGE_SIZE;
      const requestId = ++listRequestRef.current;

      // Los límites del día son los de la empresa: sin su zona no se consulta por fechas, y la
      // bandeja no cae a la del navegador.
      if (hasDateFilter && !dateZone) {
        if (dateZoneError) {
          setError(dateZoneError);
          setIsLoading(false);
        }
        return;
      }

      if (append) {
        setIsLoadingMore(true);
      } else if (hasLoadedRef.current) {
        setIsRefreshing(true);
      }
      setError(null);
      try {
        const response = await tasksApi.executionOrders.list(
          buildExecutionOrdersListParams(query, activeQueue, nextPage, limit, dateZone),
        );
        if (requestId !== listRequestRef.current) {
          return;
        }
        const meta = normalizeListMeta(response.meta, {
          dataLength: response.data.length,
          limit,
        });
        metaRef.current = meta;
        setOrdersMeta(meta);
        setOrders((prev) => (append ? [...prev, ...response.data] : response.data));
        if (!append) {
          setQueueCounts(readExecutionOrderQueueCounts(response.queueCounts));
        }
        hasLoadedRef.current = true;
      } catch (loadError) {
        if (requestId !== listRequestRef.current) {
          return;
        }
        setError(mapOperationsError(loadError));
        // Contrato de componente v1.1 §6.7: la tabla conserva el último dato
        // válido. Solo se limpia la grilla cuando nunca hubo una carga exitosa:
        // sin filas previas el error sustituye a la composición vacía.
        if (!append && !hasLoadedRef.current) {
          metaRef.current = EMPTY_LIST_META;
          setOrdersMeta(EMPTY_LIST_META);
          setOrders([]);
        }
      } finally {
        if (requestId === listRequestRef.current) {
          setIsLoadingMore(false);
          setIsRefreshing(false);
          setIsLoading(false);
        }
      }
    },
    [activeQueue, query, hasDateFilter, dateZone, dateZoneError],
  );

  // Carga (y recarga) al cambiar el estado de la URL. El append del modo
  // «Cargar más» es explícito: no participa de este efecto.
  useEffect(() => {
    void loadOrders();
  }, [loadOrders]);

  /** Escribe la bandeja en la URL preservando el deep link del detalle. */
  const updateQuery = useCallback(
    (patch: ExecutionOrdersQueryPatch, history: 'push' | 'replace') => {
      // La cola efectiva se escribe siempre: así un cambio de filtro no la
      // reinterpreta (CA-10) y la entrada por defecto queda explícita.
      const serialized = serializeExecutionOrdersQuery({ ...query, queue: activeQueue, ...patch });
      const nextSearch = executionOrderId
        ? mergeUrlSearchParams(serialized, { executionOrderId })
        : serialized;
      const href = withSearchParams(EXECUTION_ORDERS_PATH, nextSearch);
      if (history === 'push') {
        router.push(href, { scroll: false });
      } else {
        router.replace(href, { scroll: false });
      }
    },
    [activeQueue, executionOrderId, query, router],
  );

  // ADR-065 §9: página → push (Atrás vuelve); filtro/tamaño → replace + página 1.
  const handleFilterChange = useCallback(
    (patch: ExecutionOrdersQueryPatch) => {
      // Al activar «Historial por vencer» la cola pasa a «Todas»: sus órdenes están terminadas y
      // no salen en las colas activas.
      const showAll = patch.historyRetention && !query.historyRetention;
      updateQuery({ ...(showAll ? { queue: 'ALL' } : {}), ...patch, page: undefined }, 'replace');
    },
    [query.historyRetention, updateQuery],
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
  // Los botones del vacío desaparecen al usarlos: el foco va a «Más filtros», como al quitar chips.
  const leaveEmptyState = (clear: () => void) => {
    clear();
    moreFiltersRef.current?.focus();
  };
  const handleClearFilters = useCallback(() => {
    const cleared: ExecutionOrdersQueryPatch = Object.fromEntries(
      EXECUTION_ORDER_FILTER_KEYS.map((key) => [key, undefined]),
    );
    updateQuery({ ...cleared, page: undefined }, 'replace');
  }, [updateQuery]);

  // Receta del contrato §5: el modo lo calcula el contenedor desde `meta`.
  const randomAccess = ordersMeta.capabilities.randomAccess === true;
  const pageCount = ordersMeta.totalPages ?? (ordersMeta.total > 0 ? 1 : 0);
  const effectivePage = ordersMeta.page ?? query.page ?? 1;
  const pageSize = query.limit || PORTAL_DEFAULT_PAGE_SIZE;
  const { from, to } = listPageWindow({
    page: effectivePage,
    limit: pageSize,
    total: ordersMeta.total,
  });

  const handleOpenRow = useCallback(
    (order: ExecutionOrderListItem) => {
      openedFromRowRef.current = true;
      // El detalle se abre por URL (spec §4.6): la fila solo escribe el
      // parámetro; el efecto del deep link resuelve la consola. La cola activa
      // se fija en la URL: sin ella, `executionOrderId` haría que la entrada por
      // defecto se reinterpretara como «Todas» (CA-10) y la lista cambiaría.
      const nextSearch = mergeUrlSearchParams(searchParams, {
        queue: activeQueue,
        executionOrderId: order.id,
      });
      router.push(withSearchParams(EXECUTION_ORDERS_PATH, nextSearch), { scroll: false });
    },
    [activeQueue, router, searchParams],
  );

  const hasActiveFilters = EXECUTION_ORDER_FILTER_KEYS.some((key) => Boolean(query[key]));
  // Su vacío propio solo vale si nada más recorta la lista.
  const noHistoryExpiring =
    Boolean(query.historyRetention) &&
    activeQueue === 'ALL' &&
    EXECUTION_ORDER_FILTER_KEYS.every((key) => key === 'historyRetention' || !query[key]);

  // E6 (UX spec §6.3): el enlace llegó con un identificador que no se pudo
  // abrir. La alerta la compone el contenedor —no el drawer— con la salida a la
  // bandeja por defecto; mismo patrón que E7 en la bandeja de tareas.
  const deepLinkFailed =
    Boolean(executionOrderId) &&
    !orderConsole.selectedExecutionOrder &&
    !orderConsole.isLoadingExecutionOrder &&
    Boolean(orderConsole.executionOrderError);

  // Perfil de campo = ve solo sus órdenes (`read_assigned`) y no supervisa (`read`), igual que la API (D-3).
  const isFieldRole =
    hasPermission(AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ_ASSIGNED) &&
    !hasPermission(AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ);
  // D2: «Mías» solo para quien puede ser responsable de una orden.
  const visibleQueues = QUEUE_CHIPS.filter((queue) => queue.value !== 'MINE' || isFieldRole);
  const selectQueue = (queue: ExecutionOrderQueue) => {
    handleFilterChange({ queue });
  };
  // Vacío de una cola con órdenes en otras: la salida es «Todas» (§3 I). Sin
  // `queueCounts` no se sabe si hay órdenes en otras colas: una cola ELEGIDA
  // (presente en la URL) vacía no afirma «Todavía no hay órdenes» y ofrece
  // «Todas»; la entrada por defecto sin `queue` conserva el vacío inicial.
  // `?queue=MINE` de un rol sin chip «Mías» se respeta (lo resuelve el
  // servidor por la sesión): ningún chip queda marcado y aplica este vacío.
  const queueEmptyWithOthers =
    activeQueue !== 'ALL' &&
    (queueCounts === null ? query.queue !== undefined : queueCounts.ALL > 0);
  const assigneeLabel =
    orders.find((order) => order.assignee?.id === query.assigneeId)?.assignee?.displayLabel ?? null;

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
        hasMore: ordersMeta.hasMore,
        onLoadMore: () => void loadOrders({ append: true }),
      };

  // Deep link: el monolito leía `window.location.search` al montar
  // (OperationsClient.tsx:716-725); aquí el mismo disparo pasa a leer
  // `useSearchParams()` (dictamen G3 §3.3). El hook no cambia.
  useEffect(() => {
    if (executionOrderId) {
      void openExecutionOrder(executionOrderId);
    }
  }, [executionOrderId, openExecutionOrder]);

  return (
    <div className="space-y-6">
      {error && (
        <Alert
          variant="error"
          icon={<AlertCircle />}
          live="polite"
          action={
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() =>
                zoneState.status === 'error' && (query.windowFrom || query.windowTo)
                  ? zoneState.retry()
                  : void loadOrders()
              }
            >
              Reintentar
            </Button>
          }
        >
          <AlertTitle>No pudimos cargar la información</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {deepLinkFailed && (
        <Alert
          variant="error"
          icon={<AlertCircle />}
          live="polite"
          action={
            <Button asChild={true} variant="secondary" size="sm">
              <Link href={EXECUTION_ORDERS_PATH}>Ver todas las órdenes de trabajo</Link>
            </Button>
          }
        >
          <AlertTitle>No pudimos abrir esta orden de trabajo</AlertTitle>
          <AlertDescription>
            El enlace puede estar desactualizado o el elemento puede no estar disponible para ti.
          </AlertDescription>
        </Alert>
      )}

      {/* Destino del foco al cerrar un detalle abierto por enlace (spec §2). El total va en el
          pie (ADR-065 §4). */}
      <h2 ref={resultsHeaderRef} tabIndex={-1} className="sr-only">
        Bandeja de órdenes de trabajo
      </h2>

      <Card padding="none" className="overflow-hidden">
        {/* B · Colas: escriben su filtro en la URL (CA-3). */}
        {/* El desplazamiento va por dentro del margen, como en Tareas. */}
        <div className="px-4 pt-3 md:px-5">
          <div className="max-w-full min-w-0 overflow-x-auto overscroll-x-contain py-1 md:overflow-x-visible">
            <div
              role="group"
              aria-label="Colas de trabajo"
              className="flex w-max flex-nowrap gap-2 md:w-auto md:flex-wrap"
            >
              {visibleQueues.map((queue) => (
                <FilterChip
                  key={queue.value}
                  pressed={activeQueue === queue.value}
                  onClick={() => selectQueue(queue.value)}
                  count={queueCounts?.[queue.value]}
                  className="shrink-0"
                >
                  {queue.label}
                </FilterChip>
              ))}
            </div>
          </div>
        </div>

        <ExecutionOrdersToolbar
          filters={query}
          onFilterChange={handleFilterChange}
          onClearFilters={handleClearFilters}
          onRefresh={() => void loadOrders()}
          isRefreshing={isRefreshing}
          assigneeLabel={assigneeLabel}
          moreFiltersRef={moreFiltersRef}
          // En «Cargar más» no hay pie con conteo: va en la franja (ADR-064 §3).
          {...(!randomAccess && !isLoading && ordersMeta.total > 0
            ? {
                loadMoreCount: {
                  shown: orders.length,
                  total: ordersMeta.total,
                  resource: ORDERS_RESOURCE,
                },
              }
            : {})}
        />

        {query.historyRetention ? (
          <p className="px-4 pb-2 text-sm text-iwana-neutral-800 md:px-5 dark:text-iwana-neutral-300">
            Órdenes terminadas cuyo historial vence en los próximos 30 días, primero la más próxima.
            Incluye las anuladas.
          </p>
        ) : null}

        {/* Carga inicial: filas skeleton con forma de tabla dentro del shell
              (contrato de componente §6.5); sin datos reales aún. */}
        {!isLoading && orders.length === 0 ? (
          /* El error no co-renderiza el vacío (§6.7): sin filas previas, la
               alerta superior ES el estado de la bandeja. */
          error ? null : (
            <div className="border-t border-line-subtle p-4">
              {noHistoryExpiring ? (
                <EmptyState
                  variant="block"
                  icon={<Info />}
                  title="No hay historiales por vencer"
                  message="Ninguna orden terminada tiene un historial que venza en los próximos 30 días."
                  action={
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        leaveEmptyState(() => handleFilterChange({ historyRetention: undefined }))
                      }
                    >
                      Quitar filtro
                    </Button>
                  }
                />
              ) : hasActiveFilters ? (
                <EmptyState
                  variant="block"
                  icon={<Info />}
                  title="No hay órdenes con estos filtros"
                  message="Prueba con otros filtros o límpialos para ver todas las órdenes."
                  action={
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => leaveEmptyState(handleClearFilters)}
                    >
                      Limpiar filtros
                    </Button>
                  }
                />
              ) : queueEmptyWithOthers ? (
                <EmptyState
                  variant="block"
                  icon={<Info />}
                  title="No hay órdenes en esta cola"
                  message="Las demás órdenes, incluidas las terminadas, están en «Todas»."
                  action={
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => selectQueue('ALL')}
                    >
                      Ver todas
                    </Button>
                  }
                />
              ) : (
                <EmptyState
                  variant="block"
                  icon={<Info />}
                  title="Todavía no hay órdenes de trabajo"
                  message={
                    isFieldRole
                      ? 'Cuando te asignen una orden de trabajo, la verás aquí.'
                      : 'Las órdenes nacen de las visitas programadas. Cuando Programación agende una visita, su orden aparecerá aquí.'
                  }
                  action={
                    isFieldRole ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => void loadOrders()}
                      >
                        Actualizar
                      </Button>
                    ) : (
                      <Button asChild={true} variant="secondary" size="sm">
                        <Link href="/dashboard/scheduling">Ir a Programación</Link>
                      </Button>
                    )
                  }
                />
              )}
            </div>
          )
        ) : (
          <ExecutionOrdersTable
            orders={orders}
            total={ordersMeta.total}
            isLoading={isLoading}
            refreshing={isRefreshing || isLoadingMore}
            from={from}
            to={to}
            onOpenRow={handleOpenRow}
            activeRowId={executionOrderId}
            pagination={pagination}
          />
        )}
      </Card>

      <ExecutionOrderDrawer
        open={Boolean(orderConsole.selectedExecutionOrder) || orderConsole.isLoadingExecutionOrder}
        order={orderConsole.selectedExecutionOrder}
        activities={orderConsole.executionOrderActivities}
        activitiesMeta={orderConsole.executionOrderActivitiesMeta}
        itemUsage={orderConsole.executionOrderItemUsage}
        itemUsageMeta={orderConsole.executionOrderItemUsageMeta}
        itemUsageError={orderConsole.executionOrderItemUsageError}
        onRetryItemUsage={orderConsole.retryExecutionOrderItemUsage}
        evidence={orderConsole.executionOrderEvidence}
        evidenceMeta={orderConsole.executionOrderEvidenceMeta}
        isLoadingMoreActivities={orderConsole.isLoadingMoreExecutionOrderActivities}
        isLoadingMoreItemUsage={orderConsole.isLoadingMoreExecutionOrderItemUsage}
        isLoadingMoreEvidence={orderConsole.isLoadingMoreExecutionOrderEvidence}
        onLoadMoreActivities={orderConsole.loadMoreExecutionOrderActivities}
        onLoadMoreItemUsage={orderConsole.loadMoreExecutionOrderItemUsage}
        onLoadMoreEvidence={orderConsole.loadMoreExecutionOrderEvidence}
        evidenceState={orderConsole.executionOrderEvidenceState}
        itemsState={orderConsole.executionOrderInventoryState}
        executorCustodyState={orderConsole.executorCustodyState}
        executorCustodyName={orderConsole.executorCustodyName}
        itemCategoryName={orderConsole.itemCategoryName}
        executorCustodyAssets={orderConsole.executorCustodyAssets}
        executorCustodyAssetsMeta={orderConsole.executorCustodyAssetsMeta}
        executorCustodyBalances={orderConsole.executorCustodyBalances}
        executorCustodyBalancesMeta={orderConsole.executorCustodyBalancesMeta}
        isLoadingMoreExecutorCustody={orderConsole.isLoadingMoreExecutorCustody}
        onLoadMoreExecutorCustody={orderConsole.loadMoreExecutorCustody}
        onOpenRequirementAction={orderConsole.openRequirementAction}
        template={orderConsole.executionOrderTemplate}
        itemOptions={orderConsole.executionOrderItemOptions}
        custodyOptions={orderConsole.executionOrderCustodyOptions}
        missingRequirements={orderConsole.executionOrderMissingRequirements}
        isLoading={orderConsole.isLoadingExecutionOrder}
        isSubmitting={orderConsole.isSubmittingExecutionOrder}
        isAnalyzingEvidence={orderConsole.isAnalyzingEvidence}
        error={orderConsole.executionOrderError}
        closeError={orderConsole.executionOrderCloseError}
        successMessage={orderConsole.executionOrderSuccess}
        offline={orderConsole.offline}
        onRefreshDetail={orderConsole.retryExecutionOrder}
        onClose={() => {
          const openedFromRow = openedFromRowRef.current;
          openedFromRowRef.current = false;
          closeExecutionOrder();
          // Cierre no destructivo (spec §4.6; CA-06): retira solo
          // `executionOrderId` preservando filtros, página y orden; sustituye al
          // `router.replace('/dashboard/operations')` del monolito (:1303).
          router.replace(
            withSearchParams(
              EXECUTION_ORDERS_PATH,
              mergeUrlSearchParams(searchParams, { executionOrderId: null }),
            ),
          );
          if (!openedFromRow) {
            // Deep link sin disparador de fila: el foco aterriza en el
            // encabezado de la región de resultados (UX spec §8.2.2/§11.3).
            window.requestAnimationFrame(() => {
              resultsHeaderRef.current?.focus();
            });
          }
        }}
        onStart={orderConsole.handleStartExecutionOrder}
        onRunCommand={async (command, idempotencyKey) => {
          await orderConsole.handleRunExecutionOrderCommand(command, idempotencyKey);
          // La bandeja y los conteos se releen sin retener el diálogo.
          void loadOrders();
        }}
        onRegisterActivity={orderConsole.handleRegisterExecutionOrderFieldWork}
        onUpdateActivity={orderConsole.handleUpdateExecutionOrderFieldWork}
        onDeleteActivity={orderConsole.handleDeleteExecutionOrderFieldWork}
        onRegisterItemUsage={orderConsole.handleRegisterExecutionOrderItemUsage}
        onRegisterItemUsageBatch={orderConsole.handleRegisterExecutionOrderItemUsageBatch}
        onReverseItemUsage={orderConsole.handleReverseExecutionOrderItemUsage}
        onUploadEvidence={orderConsole.handleUploadEvidence}
        nonRealizationCauses={nonRealizationCauses}
        onUploadNonRealizationEvidence={(file) =>
          orderConsole.handleUploadEvidence(file, NON_REALIZATION_EVIDENCE_REQUIREMENT_KEY, {
            evidenceType: 'PHOTO',
            onError: orderConsole.reportCloseError,
          })
        }
        onCloseOrder={orderConsole.handleCloseExecutionOrder}
      />
    </div>
  );
}
