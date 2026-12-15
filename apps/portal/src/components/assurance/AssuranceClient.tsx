'use client';

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { CheckCircle2, ChevronDown, Loader2 } from 'lucide-react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  EmptyState,
  FilterChip,
  SkeletonBlock,
  PageHeader,
} from '@iwana/ui';
import {
  AccessPermissionKey,
  AssuranceWorkQueueSchema,
  TicketFieldDecision,
  TicketListSearchSchema,
  TicketStatus,
} from '@iwana/shared';
import type { AssuranceWorkQueue, ListMeta } from '@iwana/shared';
import type {
  AssuranceDashboardSummary,
  AssuranceSlaPolicy,
  AssuranceTicket,
  InternalUser,
  ListAssuranceTicketsParams,
} from '@/lib/api-client';
import { ApiError, assuranceApi } from '@/lib/api-client';
import { mergeUrlSearchParams, withSearchParams } from '@/lib/merge-url-search-params';
import { EMPTY_LIST_META, listPageWindow, normalizeListMeta } from '@/lib/list-meta';
import { PORTAL_DEFAULT_PAGE_SIZE } from '@/lib/portal-page-size';
import { useTableQueryState } from '@/lib/use-table-query-state';
import { useAuth } from '@/components/auth/AuthProvider';
import { usePermissions } from '@/components/access-control/permissions-context';
import { AssuranceCreateTicketForm } from './AssuranceCreateTicketForm';
import type { AssuranceCreateTicketSubmitPayload } from './AssuranceCreateTicketForm';
import { AssuranceTicketDrawer } from './AssuranceTicketDrawer';
import { AssuranceTicketsTable, TICKETS_RESOURCE } from './AssuranceTicketsTable';
import type { ReassignPayload } from './AssigneeReassignControl';
import {
  ASSURANCE_INBOX_QUEUES,
  ASSURANCE_TICKET_PRIORITY_LABELS,
  ASSURANCE_TICKET_TYPE_LABELS,
  getAssuranceDefaultInboxQueue,
  getAssuranceQueueLabel,
  getAssuranceTicketStatusLabel,
  getAssuranceTicketTypeLabel,
  getAssuranceUserDisplayName,
} from './assurance-labels';
import type { AssuranceInboxQueue } from './assurance-labels';
import { AssuranceAccessState } from './assurance-ui';
import { createAssuranceVisitRequestAndRoute } from '@/components/scheduling/visit-request-origin-orchestration';
import {
  ASSURANCE_CREATE_FROM_QUERY_KEY,
  ASSURANCE_DASHBOARD_PATH,
  ASSURANCE_TICKET_QUERY_KEY,
} from './assurance-routes';
import { TICKET_CLIENT_SEARCH_PERMISSIONS } from './assurance-ticket-links';
import type { SearchablePickerItem } from '@/components/shared/SearchablePicker';
import {
  getFollowUpSubscriber,
  getPqrCreatedNotice,
  PQR_CONTINUE_TO_SCHEDULE_LABEL,
  formatPqrCreatedMessage,
} from './assurance-ticket-model';
import {
  canOperateAssuranceTicket,
  getAssuranceAccess,
  loadOperationalUsers,
  mapAssuranceError,
  useAssuranceTicketDetail,
} from './use-assurance-ticket-detail';

const LIST_FILTER_KEYS = ['status', 'priority', 'type', 'queueName', 'slaBreachStatus'] as const;
/** `queue` = cola de trabajo del servidor (spec §3 J); `search` = búsqueda de servidor (§3 K). */
const TICKET_FILTER_KEYS = [...LIST_FILTER_KEYS, 'queue', 'search'] as const;
const CLEARED_LIST_FILTERS = {
  status: null,
  priority: null,
  type: null,
  queueName: null,
  slaBreachStatus: null,
} as const;
const PAGE_OUT_OF_RANGE_NOTICE = 'Esa página ya no existe. Mostrando la última página disponible.';

function mapAssuranceViewError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 404) {
      return 'No fue posible cargar la mesa de ayuda porque el servicio no está disponible en este entorno.';
    }
  }

  return mapAssuranceError(error);
}

function AssuranceSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true">
      <SkeletonBlock className="h-40" />
      <SkeletonBlock className="h-[540px]" />
    </div>
  );
}

/**
 * Cola activa según la URL (spec §3 B y J, CA-3, CA-4). Un `?queue=` válido manda y se pide al
 * servidor como `workQueue`. Sin filtros ni `queue`, la cola por defecto del rol (D2). Con filtros de
 * un enlace entrante (H10) y sin `queue`, no se envía cola: la lista llega igual que antes y se marca
 * la cola equivalente si la hay.
 */
function resolveInboxQueue(
  urlFilters: Record<string, string>,
  defaultQueue: 'mine' | 'all',
): { workQueue: AssuranceWorkQueue | null; active: AssuranceInboxQueue | null } {
  const queueParam = AssuranceWorkQueueSchema.safeParse(urlFilters.queue);
  if (queueParam.success) return { workQueue: queueParam.data, active: queueParam.data };
  const hasListFilters = LIST_FILTER_KEYS.some((key) => Boolean(urlFilters[key]));
  if (!hasListFilters) return { workQueue: defaultQueue, active: defaultQueue };
  const status = urlFilters.status || undefined;
  const slaBreachStatus = urlFilters.slaBreachStatus || undefined;
  const match = ASSURANCE_INBOX_QUEUES.find(
    (queue) =>
      (queue.filters.status || queue.filters.slaBreachStatus) &&
      queue.filters.status === status &&
      queue.filters.slaBreachStatus === slaBreachStatus,
  );
  if (match) return { workQueue: null, active: match.value };
  return { workQueue: null, active: !status && !slaBreachStatus ? 'all' : null };
}

function AssuranceClientInner() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const ticketIdParam = searchParams.get(ASSURANCE_TICKET_QUERY_KEY);
  const createFromParam = searchParams.get(ASSURANCE_CREATE_FROM_QUERY_KEY);
  const { user, isLoading: authLoading } = useAuth();
  const { hasPermission, status: permissionsStatus, effectivePermissions } = usePermissions();
  // La cola inicial sale de las claves: hasta confirmar un conjunto no se pide la lista, para no
  // abrir en «Míos» y saltar a «Todos» (ADR-120 D7).
  const permissionsPending =
    permissionsStatus === 'loading' ||
    (permissionsStatus === 'degraded' && effectivePermissions.size === 0);
  const canManageWfmSchedule = hasPermission(AccessPermissionKey.WFM_SCHEDULE_MANAGE);
  // K: sin `list`, `read` ni `read_assigned` de suscriptores el servidor solo busca por número y
  // asunto (spec §4; ADR-120 SR-07).
  const canSearchByClient = TICKET_CLIENT_SEARCH_PERMISSIONS.some((key) => hasPermission(key));
  const outOfRangeShownRef = useRef(false);
  const hasLoadedOnceRef = useRef(false);

  const {
    page,
    pageSize,
    filters: urlFilters,
    setPage,
    setPageSize,
    setFilters,
    setQuery,
  } = useTableQueryState({
    filterKeys: TICKET_FILTER_KEYS,
    defaultPageSize: PORTAL_DEFAULT_PAGE_SIZE,
  });

  const urlSearch = urlFilters.search ?? '';
  const [searchValue, setSearchValue] = useState(urlSearch);
  /** Último valor de búsqueda escrito en (o leído de) la URL; evita pisar lo que se está tecleando. */
  const lastUrlSearchRef = useRef(urlSearch);
  const [summary, setSummary] = useState<AssuranceDashboardSummary | null>(null);
  const [tickets, setTickets] = useState<AssuranceTicket[]>([]);
  const [ticketsMeta, setTicketsMeta] = useState<ListMeta>(EMPTY_LIST_META);
  const [assignees, setAssignees] = useState<InternalUser[]>([]);
  const [slaPolicies, setSlaPolicies] = useState<AssuranceSlaPolicy[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [summaryMessage, setSummaryMessage] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  /**
   * Aviso de PQR radicada (spec MOD10 2026-11-29 §3.1.7): el CUN, o la advertencia si quedó
   * pendiente. Con visita, agendar es un paso aparte para no navegar sin mostrar el CUN.
   */
  const [pqrNotice, setPqrNotice] = useState<{
    tone: 'success' | 'warning';
    message: string;
    continueHref: string | null;
  } | null>(null);
  const [outOfRangeNotice, setOutOfRangeNotice] = useState<string | null>(null);

  const [isCreateOpen, setIsCreateOpen] = useState(false);
  /** Cliente precargado al crear desde un ticket cerrado (spec 2026-11-20 ticket cerrado §2). */
  const [createSubscriber, setCreateSubscriber] = useState<SearchablePickerItem | null>(null);
  const [createError, setCreateError] = useState<string | null>(null);
  const [isCreateSubmitting, setIsCreateSubmitting] = useState(false);

  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [assigningTicketId, setAssigningTicketId] = useState<string | null>(null);
  const [assignError, setAssignError] = useState<string | null>(null);

  const { canView: canViewAssurance, canManage: canManageAssurance } =
    getAssuranceAccess(hasPermission);
  const canViewSummary = hasPermission(AccessPermissionKey.ASSURANCE_DASHBOARD_READ);
  const canReadSlaPolicies = hasPermission(AccessPermissionKey.ASSURANCE_SLA_POLICIES_READ);
  const canCorrectPqrReceivedAt = hasPermission(
    AccessPermissionKey.ASSURANCE_TICKETS_PQR_RECEIVED_AT_CORRECT,
  );
  const assigneeLabelById = useMemo(
    () => new Map(assignees.map((entry) => [entry.id, getAssuranceUserDisplayName(entry)])),
    [assignees],
  );

  const randomAccess = ticketsMeta.capabilities.randomAccess === true;
  const inboxQueue = useMemo(
    () => resolveInboxQueue(urlFilters, getAssuranceDefaultInboxQueue(hasPermission)),
    [urlFilters, hasPermission],
  );

  const listFilters = useMemo((): ListAssuranceTicketsParams => {
    // H: orden de urgencia por defecto; con `order` no se envían `sortBy` ni `sortDir`.
    const next: ListAssuranceTicketsParams = {
      limit: pageSize,
      order: 'urgency',
    };
    if (inboxQueue.workQueue) {
      next.workQueue = inboxQueue.workQueue;
    }
    // Fuera de 2–100 caracteres el API responde 400: se omite (contrato TicketListSearchSchema).
    const search = TicketListSearchSchema.safeParse(urlFilters.search ?? '');
    if (search.success) {
      next.search = search.data;
    }
    // En modo cursor la posición posterior vive solo en memoria; no se envía
    // una página ficticia ni se serializa el cursor en la dirección.
    if (randomAccess && page > 1) {
      next.page = page;
    }
    if (urlFilters.status) {
      next.status = urlFilters.status as ListAssuranceTicketsParams['status'];
    }
    if (urlFilters.priority) {
      next.priority = urlFilters.priority as ListAssuranceTicketsParams['priority'];
    }
    if (urlFilters.type) {
      next.type = urlFilters.type as ListAssuranceTicketsParams['type'];
    }
    if (urlFilters.queueName) {
      next.queueName = urlFilters.queueName as ListAssuranceTicketsParams['queueName'];
    }
    if (urlFilters.slaBreachStatus) {
      next.slaBreachStatus =
        urlFilters.slaBreachStatus as ListAssuranceTicketsParams['slaBreachStatus'];
    }
    return next;
  }, [inboxQueue.workQueue, page, pageSize, randomAccess, urlFilters]);

  // K: la búsqueda va a la URL y de ahí al servidor (ya no filtra la página). La pausa al teclear
  // es la de `ListToolbar` (200 ms): aquí no se suma otra.
  useEffect(() => {
    const parsed = TicketListSearchSchema.safeParse(searchValue);
    const next = parsed.success ? parsed.data : '';
    if (next === lastUrlSearchRef.current) return;
    lastUrlSearchRef.current = next;
    setFilters({ search: next || null });
  }, [searchValue, setFilters]);

  // La URL manda: «Atrás» o un enlace con otra búsqueda actualizan el campo.
  useEffect(() => {
    if (urlSearch === lastUrlSearchRef.current) return;
    lastUrlSearchRef.current = urlSearch;
    setSearchValue(urlSearch);
  }, [urlSearch]);

  const loadTicketsPage = useCallback(
    async (params: ListAssuranceTicketsParams, opts?: { soft?: boolean; withChrome?: boolean }) => {
      if (!user || !canViewAssurance) {
        return;
      }

      const soft = opts?.soft === true && hasLoadedOnceRef.current;
      const withChrome = opts?.withChrome !== false;

      if (soft) {
        setRefreshing(true);
      } else {
        setIsLoading(true);
      }
      setError(null);
      if (withChrome) {
        setSummaryMessage(null);
      }

      try {
        if (withChrome) {
          const [ticketsResult, usersResult, summaryResult, slaResult] = await Promise.allSettled([
            assuranceApi.tickets.list(params),
            loadOperationalUsers(),
            canViewSummary ? assuranceApi.dashboard.getSummary() : Promise.resolve(null),
            canReadSlaPolicies ? assuranceApi.slaPolicies.list() : Promise.resolve([]),
          ]);

          if (ticketsResult.status === 'rejected') {
            setError(mapAssuranceViewError(ticketsResult.reason));
            setTickets([]);
            setTicketsMeta(EMPTY_LIST_META);
          } else {
            const result = ticketsResult.value;
            const nextMeta = normalizeListMeta(result.meta, {
              dataLength: result.data.length,
              ...(params.limit !== undefined ? { limit: params.limit } : {}),
            });
            const requestedPage = params.page ?? 1;
            const totalPages = nextMeta.totalPages ?? 0;

            if (totalPages > 0 && requestedPage > totalPages) {
              if (!outOfRangeShownRef.current) {
                outOfRangeShownRef.current = true;
                setOutOfRangeNotice(PAGE_OUT_OF_RANGE_NOTICE);
              }
              setQuery({ page: totalPages }, { history: 'replace' });
              return;
            }

            if (result.data.length === 0 && requestedPage > 1 && nextMeta.total > 0) {
              const fallback = Math.max(1, totalPages || requestedPage - 1);
              setQuery({ page: fallback }, { history: 'replace' });
              return;
            }

            setTickets(result.data);
            setTicketsMeta({
              ...nextMeta,
              page: nextMeta.page ?? requestedPage,
              total: result.total ?? nextMeta.total,
            });
            hasLoadedOnceRef.current = true;
          }

          if (usersResult.status === 'fulfilled') {
            setAssignees(usersResult.value);
          }

          if (summaryResult.status === 'fulfilled') {
            setSummary(summaryResult.value);
            if (!summaryResult.value) {
              setSummaryMessage('Resumen no disponible con tus accesos actuales.');
            }
          } else {
            setSummary(null);
            setSummaryMessage(mapAssuranceError(summaryResult.reason));
          }

          if (slaResult.status === 'fulfilled') {
            setSlaPolicies(slaResult.value);
          } else {
            setSlaPolicies([]);
          }
        } else {
          const result = await assuranceApi.tickets.list(params);
          const nextMeta = normalizeListMeta(result.meta, {
            dataLength: result.data.length,
            ...(params.limit !== undefined ? { limit: params.limit } : {}),
          });
          setTickets(result.data);
          setTicketsMeta({
            ...nextMeta,
            page: nextMeta.page ?? params.page ?? 1,
            total: result.total ?? nextMeta.total,
          });
          hasLoadedOnceRef.current = true;
        }
      } catch (loadError) {
        setError(mapAssuranceViewError(loadError));
        if (!soft) {
          setTickets([]);
          setTicketsMeta(EMPTY_LIST_META);
        }
      } finally {
        setIsLoading(false);
        setRefreshing(false);
      }
    },
    [canReadSlaPolicies, canViewAssurance, canViewSummary, setQuery, user],
  );

  const loadData = useCallback(async () => {
    await loadTicketsPage(listFilters, { soft: true, withChrome: true });
  }, [listFilters, loadTicketsPage]);

  const handleLoadMoreTickets = useCallback(() => {
    // El contrato actual de Assurance solo expone paginación numerada en sus
    // parámetros tipados. No simulamos páginas ni fabricamos un cursor local.
    if (!randomAccess) return;
  }, [randomAccess]);

  useEffect(() => {
    if (authLoading) {
      return;
    }

    if (!user || !canViewAssurance || permissionsPending) {
      return;
    }

    void loadTicketsPage(listFilters, { soft: true, withChrome: !hasLoadedOnceRef.current });
  }, [authLoading, canViewAssurance, listFilters, loadTicketsPage, permissionsPending, user]);

  const selectInboxQueue = useCallback(
    (queue: AssuranceInboxQueue) => {
      // J: la cola va en la URL y al servidor; el estado y el plazo de un enlace entrante se quitan
      // para no acotarla sin que se vea. Prioridad, tipo y área se conservan.
      setFilters({ queue, status: null, slaBreachStatus: null });
    },
    [setFilters],
  );

  /** G · «Asignarme» sin abrir el ticket; la guarda es `canManage` (D4). */
  const assignToMe = useCallback(
    async (ticket: AssuranceTicket) => {
      if (!user || !canManageAssurance) return;
      setAssignError(null);
      setFeedback(null);
      setAssigningTicketId(ticket.id);
      try {
        await assuranceApi.tickets.assign(ticket.id, { assignedUserId: user.id });
        setFeedback(`El ticket ${ticket.ticketNumber} quedó asignado a ti.`);
        await loadData();
      } catch (assignTicketError) {
        setAssignError(mapAssuranceError(assignTicketError));
      } finally {
        setAssigningTicketId(null);
      }
    },
    [canManageAssurance, loadData, user],
  );

  // Reasignar desde la fila (spec 2026-11-20 asignación visible, bloque C): mismo flujo y mensajes
  // que «Asignarme»; el responsable elegido sale de la lista que ya alimenta el detalle.
  const reassignTicket = useCallback(
    async (ticket: AssuranceTicket, payload: ReassignPayload) => {
      if (!canManageAssurance) return;
      setAssignError(null);
      setFeedback(null);
      setAssigningTicketId(ticket.id);
      try {
        await assuranceApi.tickets.assign(ticket.id, payload);
        const label = payload.assignedUserId
          ? assigneeLabelById.get(payload.assignedUserId)
          : undefined;
        setFeedback(
          payload.assignedUserId === null
            ? `El ticket ${ticket.ticketNumber} quedó sin asignar.`
            : label
              ? `El ticket ${ticket.ticketNumber} quedó asignado a ${label}.`
              : `El responsable del ticket ${ticket.ticketNumber} quedó actualizado.`,
        );
        await loadData();
      } catch (assignTicketError) {
        setAssignError(mapAssuranceError(assignTicketError));
      } finally {
        setAssigningTicketId(null);
      }
    },
    [assigneeLabelById, canManageAssurance, loadData],
  );
  const assigneeOptions = useMemo(
    () =>
      assignees.map((entry) => ({ value: entry.id, label: getAssuranceUserDisplayName(entry) })),
    [assignees],
  );

  const pageCount = ticketsMeta.totalPages ?? (ticketsMeta.total > 0 ? 1 : 0);
  const effectivePage = ticketsMeta.page ?? page;
  const { from, to } = listPageWindow({
    page: effectivePage,
    limit: ticketsMeta.limit || pageSize,
    total: ticketsMeta.total,
  });
  const ticketDetail = useAssuranceTicketDetail({ onAfterAction: loadData });
  const { open: openTicketDetail, clearMessages: clearTicketMessages } = ticketDetail;

  /** Escribe o quita `?ticketId=` conservando filtros, página y orden (patrón `?executionOrderId=`). */
  const writeTicketParam = useCallback(
    (ticketId: string | null, history: 'push' | 'replace') => {
      const href = withSearchParams(
        pathname,
        mergeUrlSearchParams(searchParams, { [ASSURANCE_TICKET_QUERY_KEY]: ticketId }),
      );
      if (history === 'push') router.push(href, { scroll: false });
      else router.replace(href, { scroll: false });
    },
    [pathname, router, searchParams],
  );

  const openTicket = useCallback(
    (ticket: AssuranceTicket) => {
      setIsDrawerOpen(true);
      void openTicketDetail(ticket.id, ticket);
      // Abrir añade una entrada al historial: «Atrás» cierra el panel (spec §6 CA-11).
      writeTicketParam(ticket.id, 'push');
    },
    [openTicketDetail, writeTicketParam],
  );

  // §3 G (CA-11): anterior y siguiente recorren la lista filtrada ya cargada sin cerrar el panel.
  // Cada paso reemplaza `?ticketId=` para no llenar el historial; «Atrás» sigue cerrando el panel.
  const openTicketId = isDrawerOpen ? ticketDetail.ticketId : null;
  const openTicketIndex = openTicketId
    ? tickets.findIndex((ticket) => ticket.id === openTicketId)
    : -1;
  const stepToTicket = useCallback(
    (ticket: AssuranceTicket) => {
      void openTicketDetail(ticket.id, ticket);
      writeTicketParam(ticket.id, 'replace');
    },
    [openTicketDetail, writeTicketParam],
  );
  const previousTicket = openTicketIndex > 0 ? tickets[openTicketIndex - 1] : undefined;
  const nextTicket =
    openTicketIndex >= 0 && openTicketIndex < tickets.length - 1
      ? tickets[openTicketIndex + 1]
      : undefined;
  const ticketNavigation = {
    position: openTicketIndex >= 0 ? openTicketIndex + 1 : null,
    total: tickets.length,
    onPrevious: previousTicket ? () => stepToTicket(previousTicket) : undefined,
    onNext: nextTicket ? () => stepToTicket(nextTicket) : undefined,
  };

  const closeTicket = useCallback(() => {
    setIsDrawerOpen(false);
    clearTicketMessages();
  }, [clearTicketMessages]);

  // Ticket cerrado o cancelado: abre «Crear ticket» con su cliente (spec 2026-11-20 §2).
  const openCreateFromTicket = useCallback(
    (source: AssuranceTicket) => {
      closeTicket();
      setCreateError(null);
      setCreateSubscriber(getFollowUpSubscriber(source));
      setIsCreateOpen(true);
    },
    [closeTicket],
  );

  // La página propia del ticket llega con `?crearDesde=`: se lee el ticket, se abre la creación y
  // el parámetro se retira para que recargar no la reabra.
  useEffect(() => {
    if (!createFromParam || authLoading || !user || !canManageAssurance) return;
    let cancelled = false;
    void assuranceApi.tickets
      .get(createFromParam)
      .then((source) => {
        if (!cancelled) openCreateFromTicket(source);
      })
      .catch(() => {
        if (!cancelled) {
          setCreateSubscriber(null);
          setIsCreateOpen(true);
        }
      })
      .finally(() => {
        if (!cancelled) {
          router.replace(
            withSearchParams(
              pathname,
              mergeUrlSearchParams(searchParams, {
                [ASSURANCE_CREATE_FROM_QUERY_KEY]: null,
              }),
            ),
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [
    createFromParam,
    authLoading,
    user,
    canManageAssurance,
    openCreateFromTicket,
    router,
    pathname,
    searchParams,
  ]);

  // La URL manda (spec §6 CA-11): recargar con `?ticketId=` reabre el panel y «Atrás» (el
  // parámetro desaparece) lo cierra. Solo se reacciona a cambios del parámetro, no a cada render.
  const lastTicketParamRef = useRef<string | null | undefined>(undefined);
  const openedTicketIdRef = useRef<string | null>(null);
  openedTicketIdRef.current = isDrawerOpen ? ticketDetail.ticketId : null;
  useEffect(() => {
    if (authLoading || !user || !canViewAssurance) return;
    const previous = lastTicketParamRef.current;
    lastTicketParamRef.current = ticketIdParam;
    if (previous === ticketIdParam) return;

    if (ticketIdParam) {
      if (openedTicketIdRef.current !== ticketIdParam) {
        setIsDrawerOpen(true);
        void openTicketDetail(ticketIdParam);
      }
    } else if (previous) {
      closeTicket();
    }
  }, [authLoading, canViewAssurance, closeTicket, openTicketDetail, ticketIdParam, user]);

  if (authLoading) {
    return (
      <div className="space-y-6">
        <PageHeader title="Mesa de ayuda" />
        <AssuranceSkeleton />
      </div>
    );
  }

  if (!user) {
    return <AssuranceAccessState reason="session" />;
  }

  if (!canViewAssurance) {
    return <AssuranceAccessState reason="role" />;
  }

  const queueChips = (
    // B/J · Colas de trabajo; el conteo de cada una sale de `byWorkQueue` (SQL, CA-10).
    <div className="overflow-x-auto overscroll-x-contain md:overflow-x-visible">
      <div
        role="group"
        aria-label="Colas de trabajo"
        className="flex w-max flex-nowrap gap-2 md:w-auto md:flex-wrap"
      >
        {ASSURANCE_INBOX_QUEUES.map((queue) => (
          <FilterChip
            key={queue.value}
            pressed={inboxQueue.active === queue.value}
            onClick={() => selectInboxQueue(queue.value)}
            count={summary?.byWorkQueue?.[queue.value]}
            className="shrink-0"
          >
            {queue.label}
          </FilterChip>
        ))}
      </div>
    </div>
  );

  const ticketsTotal = ticketsMeta.total;
  // E9: un solo `PageHeader` (un `h1`) en todos los estados; el conteo solo con datos cargados.
  const pageHeader = (
    <PageHeader
      title="Mesa de ayuda"
      description={
        !isLoading && ticketsTotal > 0
          ? `${ticketsTotal} ${ticketsTotal === 1 ? TICKETS_RESOURCE.singular : TICKETS_RESOURCE.plural}`
          : undefined
      }
      actions={
        <>
          {canViewSummary ? (
            <Button asChild variant="secondary">
              <Link href={ASSURANCE_DASHBOARD_PATH}>Ver tablero</Link>
            </Button>
          ) : null}
          {canManageAssurance ? (
            <Button
              type="button"
              variant="primary"
              onClick={() => {
                setCreateSubscriber(null);
                setIsCreateOpen(true);
              }}
            >
              Nuevo ticket
            </Button>
          ) : null}
        </>
      }
    />
  );

  return (
    <div className="space-y-4">
      {pageHeader}
      {feedback && (
        <Alert variant="success" icon={<CheckCircle2 />} live="polite">
          <AlertTitle>Operación completada</AlertTitle>
          <AlertDescription>{feedback}</AlertDescription>
        </Alert>
      )}
      {/* Región viva siempre montada: solo cambia su contenido, para que se anuncie el CUN.
          `contents` evita que, vacía, sume el espacio vertical del contenedor. */}
      <div role="status" aria-live="polite" aria-atomic="true" className="contents">
        {pqrNotice ? (
          <Alert
            live="off"
            variant={pqrNotice.tone}
            action={
              <div className="flex flex-wrap gap-2">
                {pqrNotice.continueHref ? (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => router.push(pqrNotice.continueHref as string)}
                  >
                    {PQR_CONTINUE_TO_SCHEDULE_LABEL}
                  </Button>
                ) : null}
                <Button type="button" variant="ghost" size="sm" onClick={() => setPqrNotice(null)}>
                  Cerrar
                </Button>
              </div>
            }
          >
            <AlertTitle>
              {pqrNotice.tone === 'success' ? 'PQR radicada' : 'CUN pendiente'}
            </AlertTitle>
            <AlertDescription>{pqrNotice.message}</AlertDescription>
          </Alert>
        ) : null}
      </div>
      {error && (
        <Alert variant="error" live="polite">
          <AlertTitle>No fue posible cargar la vista</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {assignError && (
        <Alert variant="error" live="polite">
          <AlertTitle>No fue posible asignarte el ticket</AlertTitle>
          <AlertDescription>{assignError}</AlertDescription>
        </Alert>
      )}
      {outOfRangeNotice ? (
        <Alert variant="warning" live="polite">
          <AlertTitle>Página fuera de rango</AlertTitle>
          <AlertDescription>{outOfRangeNotice}</AlertDescription>
        </Alert>
      ) : null}

      {isLoading && tickets.length === 0 ? (
        <AssuranceSkeleton />
      ) : (
        <>
          <AssuranceTicketsTable
            tickets={tickets}
            total={ticketsMeta.total}
            isLoading={isLoading}
            refreshing={refreshing}
            randomAccess={randomAccess}
            page={effectivePage}
            pageCount={Math.max(1, pageCount)}
            pageSize={pageSize}
            from={from}
            to={to}
            hasMore={ticketsMeta.hasMore}
            filters={listFilters}
            searchValue={searchValue}
            searchByClient={canSearchByClient}
            assigneeLabelById={assigneeLabelById}
            queues={queueChips}
            queueEmptyState={
              inboxQueue.workQueue === 'mine' ? (
                <EmptyState
                  variant="embedded"
                  title="No tienes tickets asignados"
                  message="Cuando te asignen un ticket aparecerá en esta cola."
                  action={
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => selectInboxQueue('all')}
                    >
                      Ver todos los tickets
                    </Button>
                  }
                />
              ) : undefined
            }
            onFiltersChange={(nextFilters) => {
              setFilters({
                // QA1-D1 (CA-3): filtrar dentro de una cola la conserva en la URL.
                queue: inboxQueue.workQueue,
                status: nextFilters.status ?? null,
                priority: nextFilters.priority ?? null,
                type: nextFilters.type ?? null,
                queueName: nextFilters.queueName ?? null,
                slaBreachStatus: nextFilters.slaBreachStatus ?? null,
              });
            }}
            onSearchChange={setSearchValue}
            onClearFilters={() => {
              setSearchValue('');
              lastUrlSearchRef.current = '';
              setFilters({ ...CLEARED_LIST_FILTERS, queue: null, search: null });
            }}
            onPageChange={setPage}
            onPageSizeChange={setPageSize}
            onLoadMore={handleLoadMoreTickets}
            onOpenTicket={(ticket) => {
              setFeedback(null);
              openTicket(ticket);
            }}
            canManage={canManageAssurance}
            onAssignToMe={(ticket) => void assignToMe(ticket)}
            assigneeOptions={assigneeOptions}
            onReassign={(ticket, payload) => void reassignTicket(ticket, payload)}
            assigningTicketId={assigningTicketId}
          />

          {canViewSummary ? (
            // F · Resumen plegado al pie, con el mismo alcance de rol que antes.
            <details className="group rounded-2xl border border-line bg-white dark:bg-dark-surface-2">
              <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-2xl px-5 py-3 text-sm font-semibold text-iwana-primary dark:text-white/90 [&::-webkit-details-marker]:hidden">
                Resumen de la mesa de ayuda
                <ChevronDown
                  className="h-4 w-4 transition-transform group-open:rotate-180"
                  aria-hidden="true"
                />
              </summary>
              <div className="space-y-4 border-t border-line-subtle px-5 py-4">
                {summaryMessage ? (
                  <Alert variant="primary" live="polite">
                    <AlertTitle>Resumen parcial</AlertTitle>
                    <AlertDescription>{summaryMessage}</AlertDescription>
                  </Alert>
                ) : null}
                <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                  {(
                    [
                      [getAssuranceTicketStatusLabel(TicketStatus.OPEN), summary?.openCount],
                      [
                        getAssuranceTicketStatusLabel(TicketStatus.ASSIGNED),
                        summary?.assignedCount,
                      ],
                      [
                        getAssuranceTicketStatusLabel(TicketStatus.IN_PROGRESS),
                        summary?.inProgressCount,
                      ],
                      ['Resueltos hoy', summary?.resolvedTodayCount],
                      ['Plazo de atención vencido', summary?.breachedCount],
                    ] as const
                  ).map(([label, value]) => (
                    <div
                      key={label}
                      className="rounded-xl bg-iwana-surface-soft px-4 py-3 dark:bg-dark-surface-3"
                    >
                      <dt className="text-xs text-iwana-neutral-800 dark:text-iwana-neutral-300">
                        {label}
                      </dt>
                      <dd className="mt-1 text-xl font-semibold tabular-nums text-iwana-primary dark:text-white/90">
                        {value ?? 'No disponible'}
                      </dd>
                    </div>
                  ))}
                </dl>
                <div className="grid gap-4 md:grid-cols-3">
                  {(
                    [
                      [
                        'Por prioridad',
                        summary?.byPriority,
                        (key: string) =>
                          ASSURANCE_TICKET_PRIORITY_LABELS[
                            key as keyof typeof ASSURANCE_TICKET_PRIORITY_LABELS
                          ] ?? key,
                      ],
                      [
                        'Por tipo',
                        summary?.byType,
                        (key: string) =>
                          ASSURANCE_TICKET_TYPE_LABELS[
                            key as keyof typeof ASSURANCE_TICKET_TYPE_LABELS
                          ] ?? getAssuranceTicketTypeLabel(key),
                      ],
                      ['Por área', summary?.byQueue, (key: string) => getAssuranceQueueLabel(key)],
                    ] as const
                  ).map(([title, counts, labelOf]) => (
                    <div key={title}>
                      <p className="text-xs font-semibold text-iwana-neutral-800 dark:text-iwana-neutral-300">
                        {title}
                      </p>
                      <div className="mt-2 flex flex-wrap gap-2">
                        {counts && Object.keys(counts).length > 0 ? (
                          Object.entries(counts).map(([key, count]) => (
                            <Badge key={key} variant="neutral">
                              {labelOf(key)}: {count}
                            </Badge>
                          ))
                        ) : (
                          <span className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
                            No disponible
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </details>
          ) : null}
        </>
      )}

      <Dialog open={isCreateOpen} onOpenChange={setIsCreateOpen}>
        <DialogContent size="lg">
          <DialogHeader closeLabel="Cerrar formulario de ticket">
            <DialogTitle>Crear ticket</DialogTitle>
            <DialogDescription>
              Registra el caso de un cliente o un caso interno de la empresa.
            </DialogDescription>
          </DialogHeader>
          <DialogBody>
            {canManageAssurance ? (
              <AssuranceCreateTicketForm
                // El formulario fija sus valores al montar: otra clave al cambiar de cliente.
                key={createSubscriber?.id ?? 'sin-cliente'}
                subscriber={createSubscriber}
                assignees={assignees}
                slaPolicies={slaPolicies}
                allowWfmFollowUp={canManageWfmSchedule}
                error={createError}
                isSubmitting={isCreateSubmitting}
                onCancel={() => setIsCreateOpen(false)}
                onSubmit={async ({
                  ticket,
                  followUpAction,
                }: AssuranceCreateTicketSubmitPayload) => {
                  setCreateError(null);
                  setFeedback(null);
                  setPqrNotice(null);
                  setIsCreateSubmitting(true);
                  let createdTicket: AssuranceTicket | undefined;
                  // Fuera del try: un fallo al recargar no es un fallo de la creación ni de la visita.
                  let reload = false;
                  try {
                    createdTicket = await assuranceApi.tickets.create(ticket);
                    const notice = getPqrCreatedNotice(createdTicket);

                    if (
                      ticket.fieldDecision !== TicketFieldDecision.FIELD_SERVICE_REQUIRED ||
                      followUpAction === 'ticket-only' ||
                      !canManageWfmSchedule
                    ) {
                      setIsCreateOpen(false);
                      if (notice) {
                        setPqrNotice({
                          tone: notice.tone,
                          message: notice.message,
                          continueHref: null,
                        });
                      } else {
                        setFeedback(
                          `El ticket ${createdTicket.ticketNumber ?? createdTicket.id} fue creado.`,
                        );
                      }
                      reload = true;
                      return;
                    }

                    const result = await createAssuranceVisitRequestAndRoute({
                      ticketId: createdTicket.id,
                      subject: createdTicket.subject,
                      priority: createdTicket.priority,
                      notes: createdTicket.description,
                      nextAction: followUpAction,
                    });

                    setIsCreateOpen(false);
                    if (!notice) {
                      router.push(result.href);
                      return;
                    }
                    setPqrNotice({
                      tone: notice.tone,
                      message: notice.message,
                      continueHref: result.href,
                    });
                    reload = true;
                  } catch (createTicketError) {
                    const notice = createdTicket ? getPqrCreatedNotice(createdTicket) : null;
                    if (notice) {
                      // La PQR ya existe: no se reabre el formulario, que radicaría otra con otro CR.
                      setIsCreateOpen(false);
                      setPqrNotice({
                        tone: notice.tone,
                        message: formatPqrCreatedMessage(notice, { visitFailed: true }),
                        continueHref: null,
                      });
                      reload = true;
                    } else {
                      setCreateError(mapAssuranceError(createTicketError));
                    }
                  } finally {
                    setIsCreateSubmitting(false);
                    // En el finally para que el `return` de la rama sin visita no omita la recarga.
                    if (reload) await loadData();
                  }
                }}
              />
            ) : (
              <EmptyState
                variant="block"
                title="Creación no disponible"
                message="Tus accesos permiten consultar la mesa de ayuda, pero no crear tickets desde el portal."
              />
            )}
          </DialogBody>
        </DialogContent>
      </Dialog>

      <AssuranceTicketDrawer
        open={isDrawerOpen}
        {...ticketDetail.detailProps}
        navigation={ticketNavigation}
        assignees={assignees}
        canManage={canManageAssurance}
        canOperate={canOperateAssuranceTicket(
          hasPermission,
          ticketDetail.detailProps.ticket,
          user?.id,
        )}
        canConfigurePqrOperatorCode={hasPermission(AccessPermissionKey.TENANT_SETTINGS_MANAGE)}
        canCorrectPqrReceivedAt={canCorrectPqrReceivedAt}
        onCreateFollowUpTicket={canManageAssurance ? openCreateFromTicket : undefined}
        onCreateLinkedTask={() => {
          const ticketId = ticketDetail.ticketId;
          if (!ticketId) return;
          closeTicket();
          router.push(
            // Emisor actualizado a la URL canónica (F2, spec 2026-09-13 §4.2).
            `/dashboard/operations/tasks/new?ticketId=${encodeURIComponent(ticketId)}&fromAssurance=1`,
          );
        }}
        onClose={() => {
          closeTicket();
          // Cerrar quita `?ticketId=` sin añadir otra entrada al historial.
          writeTicketParam(null, 'replace');
        }}
      />
    </div>
  );
}

export function AssuranceClient() {
  return (
    <Suspense
      fallback={
        <div className="space-y-6">
          <PageHeader title="Mesa de ayuda" />
          <div className="flex items-center justify-center gap-2 py-16 text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
            <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
            Cargando mesa de ayuda...
          </div>
        </div>
      }
    >
      <AssuranceClientInner />
    </Suspense>
  );
}
