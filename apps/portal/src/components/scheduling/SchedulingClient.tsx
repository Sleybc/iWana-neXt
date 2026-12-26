'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { AlertTriangle, CheckCircle2, Info, Plus } from 'lucide-react';
import { dayKeyOf, formatCivilDayLong, timeOfDay } from '@/lib/agenda-time';
import {
  WfmWorkType,
  WorkOrderSourceContext,
  TaskOriginContext,
  RescheduleVisitHistoryResponseSchema,
  type RescheduleVisitRequest,
} from '@iwana/shared';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  formatInt,
  SkeletonBlock,
  PageHeader,
  useMediaQuery,
  useToast,
  FilterChip,
} from '@iwana/ui';
import type {
  EligibleAssignee,
  ListWfmVisitRequestsResponse,
  UpdateWfmVisitRequestContextDto,
  WfmDashboardSummary,
  WfmScheduleEvent,
  WfmScheduleRecommendation,
  WfmVisitRequest,
  WfmWorkOrder,
  ExecutionOrderDetailResponse,
} from '@/lib/api-client';
import { AccessPermissionKey } from '@iwana/shared';
import { ApiError, assuranceApi, crmApi, tasksApi, wfmApi } from '@/lib/api-client';
import { collectListPages } from '@/lib/list-meta';
import { usePermissions } from '@/components/access-control/permissions-context';
import { useAuth } from '@/components/auth/AuthProvider';
import {
  INSTALLATION_SCHEDULING_MIN_PROGRESS,
  canScheduleInstallation,
} from '@/components/crm/expedientes/expediente-scheduling';
import { AgendaZoneGate, AgendaZoneLabel, useAgendaTimeZone } from './agenda-zone';
import { mapSchedulingError } from './scheduling-errors';
import { buildNewVisitHref } from './new-visit-link';
import { FreshOnNavigation } from '@/components/shared/FreshOnNavigation';
import { useArrivalFocus } from '@/components/shared/arrival-focus';
import { loadSchedulableUsers } from './scheduling-users';
import { ScheduleCalendar } from './ScheduleCalendar';
import type { PendingVisitDropPayload, ScheduleCalendarSlotSelection } from './ScheduleCalendar';
import { SchedulingDashboard } from './SchedulingDashboard';
import { ScheduleEventDrawer } from './ScheduleEventDrawer';
import type { RescheduleHistoryState } from './ScheduleEventDrawer';
import { RescheduleVisitDialog } from './RescheduleVisitDialog';
import type { RescheduleProposal } from './RescheduleVisitDialog';
import { formatRescheduleDay, getRescheduleBlock } from './reschedule-visit-ui';
import { ScheduleList } from './ScheduleList';
import { SchedulingToolbar } from './SchedulingToolbar';
import { MoveEventToPendingDialog } from './MoveEventToPendingDialog';
import { CancelVisitDialog, mapCancelVisitError } from './CancelVisitDialog';
import type { CancelVisitError } from './CancelVisitDialog';
import { ScheduleVisitRequestConfirmDialog } from './ScheduleVisitRequestConfirmDialog';
import type {
  ManualSchedulePayload,
  VisitRecommendationDraft,
} from './VisitRequestRecommendationPanel';
import { VisitRequestRecommendationPanel } from './VisitRequestRecommendationPanel';
import {
  enrichScheduleEventWithCrmCoordinates,
  syncExpedienteAfterScheduleEvent,
} from './scheduling-expediente-sync';
import { scheduleVisitRequestWithFollowUp } from './scheduling-visit-request-sync';
import { buildSchedulingDemoState, shouldUseSchedulingDemoState } from './scheduling-demo-data';
import { useSchedulingDerivedState } from './useSchedulingDerivedState';
import {
  deriveDurationMinutes,
  toLocalDateValue,
  toLocalTimeValue,
  toManualSchedulePayload,
} from './schedule-event-time';
import {
  buildDailyDraftFromDrop,
  buildDisplayWindowFromOperatingWindow,
  isSameDailyDraft,
  getDailyDraftValidationMessage,
  moveDailyDraftToTime,
  validateDailyDraft,
  type DailyDraftEvent,
} from './daily-schedule-draft';
import {
  calendarClosuresRange,
  useCalendarClosures,
  useDailyDisplayOperatingWindow,
  useOperatingWindowsByDate,
} from './useOperatingWindow';
import { AGENDA_EVENT_PARAM, isAgendaEventId, removeAgendaEventParam } from './agenda-event-link';
import { getPendingShortcutLabel, useSchedulingPendingCounts } from './scheduling-pending-counts';
import {
  buildSchedulingRangeForView,
  buildSchedulingSearchParams,
  buildDefaultSchedulingFilters,
  getTechnicianDisplayName,
  filterRecommendationCandidateUsers,
  filterOperationalTechnicians,
  formatSchedulingExpedienteLabel,
  formatSchedulingRangeLabel,
  formatWfmDayLabel,
  getDefaultSchedulingView,
  getSchedulingQueryKeyWithoutViewState,
  hydrateSchedulingFiltersFromSearchParams,
  isScheduleEventTerminalStatus,
  toApiDateRange,
  type SchedulingFilters,
} from './scheduling-ui';
import {
  readPendingVisitSchedulingHandoff,
  clearPendingVisitSchedulingHandoff,
} from './pending-visit-scheduling-handoff';
import {
  getVisitRequestPresentationStatus,
  isTerminalVisitRequestStatus,
  getVisitRequestTitle,
} from './pending-visits-ui';
import type { MatrixManualScheduleDraft } from './matrix-scheduling-selection';

function SchedulingSkeleton() {
  return (
    <div className="space-y-6" aria-busy="true">
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 4 }).map((_, index) => (
          <SkeletonBlock key={index} className="h-36" />
        ))}
      </div>
      <SkeletonBlock className="h-40" />
      <div className="grid gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(320px,1fr)]">
        <SkeletonBlock className="h-130" />
        <SkeletonBlock className="h-130" />
      </div>
    </div>
  );
}

/** «Pendientes» y «Visitas sin realizar»: navegación que no depende de la hora de la empresa. */
function PendingShortcutLinks({
  counts,
}: {
  counts?: { toSchedule: number | null; unrealized: number | null };
}) {
  return (
    <>
      <Button asChild variant="link" className="gap-1.5">
        <Link
          href="/dashboard/scheduling/pending-visits"
          aria-label={getPendingShortcutLabel('Pendientes', counts?.toSchedule ?? null)}
        >
          Pendientes
          {counts?.toSchedule != null ? (
            <Badge variant="neutral" className="tabular-nums" aria-hidden="true">
              {counts.toSchedule}
            </Badge>
          ) : null}
        </Link>
      </Button>
      <Button asChild variant="link" className="gap-1.5">
        <Link
          href="/dashboard/scheduling/unrealized-visits"
          aria-label={getPendingShortcutLabel('Visitas sin realizar', counts?.unrealized ?? null)}
        >
          Visitas sin realizar
          {counts?.unrealized != null ? (
            <Badge variant="neutral" className="tabular-nums" aria-hidden="true">
              {counts.unrealized}
            </Badge>
          ) : null}
        </Link>
      </Button>
    </>
  );
}

interface SchedulingClientProps {
  surface?: 'dashboard' | 'agenda';
}

export function SchedulingClient({ surface = 'agenda' }: SchedulingClientProps) {
  return (
    <AgendaZoneGate
      title={surface === 'agenda' ? 'Agenda' : 'Programación'}
      actions={surface === 'agenda' ? <PendingShortcutLinks /> : undefined}
    >
      {surface === 'agenda' ? (
        // La Agenda lee vista y filtros de la dirección al montar.
        <FreshOnNavigation>
          <SchedulingClientContent surface={surface} />
        </FreshOnNavigation>
      ) : (
        <SchedulingClientContent surface={surface} />
      )}
    </AgendaZoneGate>
  );
}

const CLOSURES_FAILED_MESSAGE =
  'No pudimos cargar los festivos y cierres de la empresa: puede haber días cerrados sin marcar.';

/** Rango y filtros que se piden al servidor: identifican lo que muestran las visitas leídas. */
function buildEventParams(filters: SchedulingFilters, timeZone: string) {
  return {
    // «Solo atrasadas» no manda rango: salen todas, por antiguas que sean.
    ...(filters.overdueOnly ? { overdue: true as const } : toApiDateRange(filters, timeZone)),
    ...(filters.technicianId ? { assignedUserId: filters.technicianId } : {}),
    ...(filters.type ? { type: filters.type } : {}),
    ...(filters.status ? { status: filters.status } : {}),
  };
}

function SchedulingClientContent({ surface }: Required<SchedulingClientProps>) {
  const timeZone = useAgendaTimeZone();
  const { toast } = useToast();
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user, isLoading: authLoading } = useAuth();
  const { hasPermission } = usePermissions();
  const [filters, setFilters] = useState<SchedulingFilters>(() =>
    hydrateSchedulingFiltersFromSearchParams(
      new URLSearchParams(searchParams.toString()),
      buildDefaultSchedulingFilters(timeZone, getDefaultSchedulingView()),
    ),
  );
  const [events, setEvents] = useState<WfmScheduleEvent[]>([]);
  /** Visitas del rango según el servidor, solo si la carga quedó recortada. */
  const [truncatedTotal, setTruncatedTotal] = useState<number | null>(null);
  /** Falló una relectura: `events` si no entraron las visitas, `summary` si solo el resumen. */
  const [staleRead, setStaleRead] = useState<'events' | 'summary' | null>(null);
  /** `buildEventParams` de la última lectura buena de visitas. */
  const [eventsReadKey, setEventsReadKey] = useState<string | null>(null);
  /** Lecturas secundarias que no entraron en la última carga. */
  const [missingReads, setMissingReads] = useState<string[]>([]);
  /** Rango y estado con los que se leyeron las visitas en pantalla: no los de la barra. */
  const [eventsReading, setEventsReading] = useState<{
    rangeLabel: string;
    status: SchedulingFilters['status'];
    overdueOnly: boolean;
  } | null>(null);
  const [summary, setSummary] = useState<WfmDashboardSummary | null>(null);
  const [technicians, setTechnicians] = useState<EligibleAssignee[]>([]);
  const [workOrders, setWorkOrders] = useState<WfmWorkOrder[]>([]);
  const [pendingVisitResponse, setPendingVisitResponse] =
    useState<ListWfmVisitRequestsResponse | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [hasLoadedOnce, setHasLoadedOnce] = useState(false);
  const [readAt, setReadAt] = useState<Date | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [isDemoMode, setIsDemoMode] = useState(false);

  const [selectedPendingVisitRequest, setSelectedPendingVisitRequest] =
    useState<WfmVisitRequest | null>(null);
  const [pendingVisitRecommendations, setPendingVisitRecommendations] = useState<
    WfmScheduleRecommendation[]
  >([]);
  const [selectedPendingRecommendationId, setSelectedPendingRecommendationId] = useState<
    string | null
  >(null);
  const [pendingManualSelectionDraft, setPendingManualSelectionDraft] =
    useState<MatrixManualScheduleDraft | null>(null);
  const [isPendingConfirmOpen, setIsPendingConfirmOpen] = useState(false);
  // La franja del diálogo viene del borrador de la agenda: ahí se puede cambiar la duración.
  const [isConfirmingDailyDraft, setIsConfirmingDailyDraft] = useState(false);
  const [isPendingContextSaving, setIsPendingContextSaving] = useState(false);
  const [isPendingScheduling, setIsPendingScheduling] = useState(false);
  const [isLoadingPendingRecommendations, setIsLoadingPendingRecommendations] = useState(false);
  const [pendingRecommendationError, setPendingRecommendationError] = useState<string | null>(null);
  // Por qué falló «Confirmar agendamiento»: se ve dentro del diálogo y no en el panel.
  const [pendingConfirmError, setPendingConfirmError] = useState<string | null>(null);
  const [pendingScheduleCreateWorkOrder, setPendingScheduleCreateWorkOrder] = useState(true);
  const [pendingScheduleWorkOrderNotes, setPendingScheduleWorkOrderNotes] = useState('');
  const [dailyDraft, setDailyDraft] = useState<DailyDraftEvent | null>(null);

  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);
  const [eventLinkNotice, setEventLinkNotice] = useState<string | null>(null);
  const handledEventLinkRef = useRef<string | null>(null);
  const [selectedEvent, setSelectedEvent] = useState<WfmScheduleEvent | null>(null);
  const [selectedExecutionOrder, setSelectedExecutionOrder] =
    useState<ExecutionOrderDetailResponse | null>(null);
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [isDrawerLoading, setIsDrawerLoading] = useState(false);
  const [drawerError, setDrawerError] = useState<string | null>(null);
  const [workOrderWarning, setWorkOrderWarning] = useState<string | null>(null);
  const [executionOrderError, setExecutionOrderError] = useState<string | null>(null);
  const [isMoveToPendingOpen, setIsMoveToPendingOpen] = useState(false);
  const [moveToPendingError, setMoveToPendingError] = useState<string | null>(null);
  const [isMoveToPendingSubmitting, setIsMoveToPendingSubmitting] = useState(false);
  const [shouldRestoreDrawerAfterPendingMove, setShouldRestoreDrawerAfterPendingMove] =
    useState(false);

  // Reagendar visita (spec 2026-12-17): un solo diálogo a la vez, nunca junto a «Mover a pendientes».
  const [rescheduleTarget, setRescheduleTarget] = useState<{
    event: WfmScheduleEvent;
    executionOrder: ExecutionOrderDetailResponse | null;
    proposal: RescheduleProposal | null;
    restoreDrawer: boolean;
  } | null>(null);
  // Cancelar visita (spec MOD05 §5-bis.6).
  const [cancelTarget, setCancelTarget] = useState<{
    event: WfmScheduleEvent;
    restoreDrawer: boolean;
  } | null>(null);
  const [cancelError, setCancelError] = useState<CancelVisitError | null>(null);
  const [isCancelSubmitting, setIsCancelSubmitting] = useState(false);
  const cancelInFlightRef = useRef(false);
  // Orden del último detalle cargado: el menú «⋯» la necesita antes de abrir el diálogo.
  const loadedOrderRef = useRef<ExecutionOrderDetailResponse | null>(null);
  const [rescheduleHistory, setRescheduleHistory] = useState<RescheduleHistoryState | undefined>();
  // Al volver de un diálogo al detalle, el foco va al botón que lo abrió cuando se pinta.
  const focusDrawerTriggerRef = useRef<string | null>(null);
  // Visita a enfocar cuando la agenda termine de recargar tras reagendar.
  const focusEventAfterLoadRef = useRef<string | null>(null);

  const loadSequenceRef = useRef(0);
  // Conteos del encabezado (§3 H): se recargan con Actualizar y tras agendar, confirmar
  // borrador o devolver a pendientes; no al cambiar de vista, fecha o filtro.
  const [pendingCountsRefreshKey, setPendingCountsRefreshKey] = useState(0);
  const hasLoadedDataRef = useRef(false);
  const handledPendingVisitQueryRef = useRef<string | null>(null);
  const canView = hasPermission(AccessPermissionKey.WFM_SCHEDULE_READ);
  // Sin `dispatch.read` el despacho solo muestra lo asignado al propio usuario.
  const canDispatchRead = hasPermission(AccessPermissionKey.WFM_DISPATCH_READ);
  const canManage = hasPermission(AccessPermissionKey.WFM_DISPATCH_MANAGE);
  // Crear una solicitud (botón, celda de la agenda y enlace desde CRM) crea la tarea (`POST tasks`),
  // su evento (`POST wfm/events`) y los vincula (`link-schedule-event`): pide las tres claves.
  const canCreateRequest =
    hasPermission(AccessPermissionKey.WFM_VISIT_REQUESTS_MANAGE) &&
    hasPermission(AccessPermissionKey.OPERATIONS_TASKS_CREATE) &&
    hasPermission(AccessPermissionKey.OPERATIONS_TASKS_MANAGE);
  // Leer una solicitud por id (`GET visit-requests/:id`) y los responsables elegibles tienen su clave.
  const canReadRequests = hasPermission(AccessPermissionKey.WFM_VISIT_REQUESTS_READ);
  const canReadPlanning = hasPermission(AccessPermissionKey.WFM_PLANNING_READ);
  const canManageRequests = hasPermission(AccessPermissionKey.WFM_VISIT_REQUESTS_MANAGE);
  const isAgendaSurface = surface === 'agenda';
  const isDashboardSurface = surface === 'dashboard';
  const agendaHeadingRef = useRef<HTMLHeadingElement | null>(null);
  /** Solo tras «Reintentar carga» con éxito. */
  const [retryAnnouncement, setRetryAnnouncement] = useState('');
  const agendaPath = '/dashboard/scheduling/agenda';
  const currentQuery = searchParams.toString();
  const isOwnWorkOnly = !canDispatchRead;
  const pendingCounts = useSchedulingPendingCounts(
    isAgendaSurface && !authLoading && Boolean(user) && canView && canDispatchRead,
    pendingCountsRefreshKey,
  );
  const hasAgendaQueryContext = Boolean(readPendingVisitSchedulingHandoff(searchParams));
  const shouldRedirectDashboardToAgenda =
    isDashboardSurface && (isOwnWorkOnly || hasAgendaQueryContext);
  const { techniciansById, assigneeOptions, calendarDays, selectedTechnician } =
    useSchedulingDerivedState({
      technicians,
      events,
      filters,
      selectedEvent,
    });
  const operationalUsers = useMemo(() => filterOperationalTechnicians(technicians), [technicians]);
  const visibleTechnicians = useMemo(() => {
    if (!filters.technicianId) {
      return operationalUsers;
    }

    const selectedUser = technicians.find((technician) => technician.id === filters.technicianId);
    return selectedUser ? [selectedUser] : [];
  }, [filters.technicianId, operationalUsers, technicians]);
  const dailyDisplayDateLocal = filters.view === 'day' ? filters.fromDate : null;
  const dailyDisplaySiteId =
    dailyDraft?.organizationSiteId ?? selectedPendingVisitRequest?.organizationSiteId ?? null;
  const { operatingWindow: dailyOperatingWindow } = useDailyDisplayOperatingWindow({
    dateLocal: dailyDisplayDateLocal,
    organizationSiteId: dailyDisplaySiteId,
    // El endpoint exige wfm.planning.read: sin él no se pide (respondería 403 y no se inventan horas).
    enabled:
      isAgendaSurface &&
      canReadPlanning &&
      filters.view === 'day' &&
      Boolean(dailyDisplayDateLocal),
  });
  // Semana: la ventana de cada día visible (horario por día de la semana y festivos de la empresa).
  const weekDates = useMemo(
    () => (filters.view === 'week' ? calendarDays.map((day) => day.key) : []),
    [calendarDays, filters.view],
  );
  const weekOperatingWindows = useOperatingWindowsByDate({
    dates: weekDates,
    organizationSiteId: dailyDisplaySiteId,
    enabled: isAgendaSurface && canReadPlanning && filters.view === 'week',
  });
  const agendaOperatingWindows = useMemo(
    () =>
      filters.view === 'day' && dailyOperatingWindow && dailyDisplayDateLocal
        ? { [dailyDisplayDateLocal]: dailyOperatingWindow }
        : weekOperatingWindows,
    [dailyDisplayDateLocal, dailyOperatingWindow, filters.view, weekOperatingWindows],
  );
  const dailyDisplayWindow = useMemo(
    () => buildDisplayWindowFromOperatingWindow(dailyOperatingWindow),
    [dailyOperatingWindow],
  );
  // Bajo md no hay conmutador de vistas: no se nombran «Día», «Semana» ni «Lista» (§3.19).
  const isDesktop = useMediaQuery('(min-width: 768px)', true);
  // Festivos y cierres: una sola lectura por rango para Día, Semana, Mes y la lista del celular
  // (la lista de escritorio no los pinta). Solo pide `wfm.schedule.read`, que ya abre la Agenda.
  const [closuresRefreshKey, setClosuresRefreshKey] = useState(0);
  const showsClosures = !filters.overdueOnly && (filters.view !== 'list' || !isDesktop);
  const closuresRange = useMemo(
    () =>
      showsClosures
        ? calendarClosuresRange(
            filters.view === 'month' ? 'month' : filters.view === 'week' ? 'week' : 'day',
            calendarDays.map((day) => day.key),
          )
        : null,
    [calendarDays, filters.view, showsClosures],
  );
  const { closures: calendarClosures, failed: closuresFailed } = useCalendarClosures({
    range: closuresRange,
    organizationSiteId: dailyDisplaySiteId,
    enabled: isAgendaSurface && canView && closuresRange !== null,
    refreshKey: closuresRefreshKey,
  });
  const currentUser = useMemo(
    () => (user ? { id: user.id, name: user.displayName } : null),
    [user],
  );

  const workOrdersById = useMemo(
    () => new Map(workOrders.map((workOrder) => [workOrder.id, workOrder])),
    [workOrders],
  );
  const selectedPendingRecommendation =
    pendingVisitRecommendations.find(
      (recommendation) =>
        `${recommendation.technicianId}::${recommendation.scheduledStartAt}` ===
        selectedPendingRecommendationId,
    ) ?? null;

  const handlePendingVisitDrop = useCallback(
    (payload: PendingVisitDropPayload) => {
      if (!canManageRequests) {
        return;
      }

      const draft = buildDailyDraftFromDrop(payload);
      setDailyDraft(validateDailyDraft(draft, dailyOperatingWindow, events, timeZone));
    },
    [canManageRequests, dailyOperatingWindow, events, timeZone],
  );

  const handleDailyDraftChange = useCallback(
    (nextDraft: DailyDraftEvent) => {
      setDailyDraft(validateDailyDraft(nextDraft, dailyOperatingWindow, events, timeZone));
    },
    [dailyOperatingWindow, events, timeZone],
  );

  // La duración elegida en el diálogo se aplica al borrador de la rejilla y a lo que se envía.
  const handleDailyDraftDurationChange = useCallback(
    (durationMinutes: number) => {
      if (!dailyDraft) {
        return;
      }

      const moved = moveDailyDraftToTime(
        { ...dailyDraft, durationMinutes },
        dailyDraft.dayKey,
        dailyDraft.assignedUserId,
        toLocalTimeValue(dailyDraft.scheduledStartAt, timeZone),
        timeZone,
      );
      // Sin franja válida para esa duración (hora inexistente): el borrador se queda como estaba.
      if (deriveDurationMinutes(moved.scheduledStartAt, moved.scheduledEndAt) !== durationMinutes) {
        return;
      }

      setDailyDraft(validateDailyDraft(moved, dailyOperatingWindow, events, timeZone));
      setPendingConfirmError(null);
      setPendingManualSelectionDraft((current) =>
        current ? { ...current, duration: String(durationMinutes) } : current,
      );
    },
    [dailyDraft, dailyOperatingWindow, events, timeZone],
  );

  const handleDailyDraftDiscard = useCallback(() => {
    setDailyDraft(null);
  }, []);

  const handleDailyDraftConfirm = useCallback(async () => {
    if (!dailyDraft || dailyDraft.validationState !== 'valid') {
      return;
    }

    const draftRequestIsLoaded = selectedPendingVisitRequest?.id === dailyDraft.visitRequestId;
    if (!draftRequestIsLoaded && !canReadRequests) {
      return;
    }

    try {
      const visitRequest =
        selectedPendingVisitRequest?.id === dailyDraft.visitRequestId
          ? selectedPendingVisitRequest
          : await wfmApi.visitRequests.get(dailyDraft.visitRequestId);

      setSelectedPendingVisitRequest(visitRequest);
      setPendingManualSelectionDraft({
        technicianId: dailyDraft.assignedUserId,
        date: dailyDraft.dayKey,
        dayLabel: formatCivilDayLong(dailyDraft.dayKey),
        availabilityLabel: 'Borrador validado en despacho diario',
        riskMessages: [],
        startTime: toLocalTimeValue(dailyDraft.scheduledStartAt, timeZone),
        duration: String(dailyDraft.durationMinutes),
        source: 'manual',
      });
      setPendingVisitRecommendations([]);
      setSelectedPendingRecommendationId(null);
      setIsConfirmingDailyDraft(true);
      setPendingConfirmError(null);
      setIsPendingConfirmOpen(true);
    } catch (confirmError) {
      setError(
        `No fue posible preparar la confirmación del borrador. ${mapSchedulingError(confirmError)}`,
      );
    }
  }, [canReadRequests, dailyDraft, selectedPendingVisitRequest, timeZone]);

  useEffect(() => {
    setDailyDraft((current) => {
      if (!current) {
        return current;
      }

      const nextDraft = validateDailyDraft(current, dailyOperatingWindow, events, timeZone);
      return isSameDailyDraft(current, nextDraft) ? current : nextDraft;
    });
  }, [dailyOperatingWindow, events, timeZone]);

  const clearPendingVisitQueryParams = useCallback(() => {
    if (!pathname) {
      return;
    }

    const nextParams = clearPendingVisitSchedulingHandoff(searchParams);
    const nextQuery = nextParams.toString();
    router.replace(nextQuery ? `${pathname}?${nextQuery}` : pathname);
  }, [pathname, router, searchParams]);

  const clearPendingVisitSelection = useCallback(() => {
    setSelectedPendingVisitRequest(null);
    setPendingVisitRecommendations([]);
    setSelectedPendingRecommendationId(null);
    setPendingManualSelectionDraft(null);
    setPendingRecommendationError(null);
    clearPendingVisitQueryParams();
  }, [clearPendingVisitQueryParams]);

  const showPendingPanelBesideCalendar =
    Boolean(selectedPendingVisitRequest) && filters.view !== 'day';

  // El historial no bloquea el detalle: si falla, el resto sigue y se ofrece «Volver a cargar».
  const loadRescheduleHistory = useCallback(async (eventId: string) => {
    setRescheduleHistory({ status: 'loading' });
    try {
      const response = await wfmApi.events.reschedules(eventId);
      // Se valida contra el contrato: si no cumple, el historial se trata como no disponible.
      const parsed = RescheduleVisitHistoryResponseSchema.safeParse(response);
      setRescheduleHistory(
        parsed.success ? { status: 'ready', items: parsed.data } : { status: 'error' },
      );
    } catch {
      setRescheduleHistory({ status: 'error' });
    }
  }, []);

  const loadEventDetails = useCallback(
    async (eventId: string, options?: { fromLink?: boolean }) => {
      setSelectedEventId(eventId);
      void loadRescheduleHistory(eventId);
      setIsDrawerOpen(true);
      setIsDrawerLoading(true);
      setDrawerError(null);
      setWorkOrderWarning(null);
      setExecutionOrderError(null);

      try {
        const eventDetail = await wfmApi.events.get(eventId);
        let workOrderDetail: WfmWorkOrder | null = null;
        let executionOrderDetail: ExecutionOrderDetailResponse | null = null;
        if (eventDetail.workOrderId) {
          try {
            workOrderDetail = await wfmApi.workOrders.get(eventDetail.workOrderId);
          } catch (workOrderError) {
            setWorkOrderWarning(
              `La orden de trabajo vinculada no está disponible en este momento. ${mapSchedulingError(workOrderError)}`,
            );
          }
        }

        if (eventDetail.executionOrderId) {
          try {
            executionOrderDetail = await tasksApi.executionOrders.get(eventDetail.executionOrderId);
          } catch (executionOrderError) {
            setExecutionOrderError(
              `La OT vinculada no está disponible en este momento. ${mapSchedulingError(executionOrderError)}`,
            );
          }
        }

        const enrichedEvent = await enrichScheduleEventWithCrmCoordinates(
          eventDetail,
          workOrderDetail,
          crmApi.getExpediente,
        );
        setSelectedEvent(enrichedEvent);
        setSelectedExecutionOrder(executionOrderDetail);
        loadedOrderRef.current = executionOrderDetail;
        return enrichedEvent;
      } catch (detailError) {
        if (options?.fromLink && detailError instanceof ApiError && detailError.status === 404) {
          // Inexistente o ajeno: la API no los distingue y la agenda tampoco (CA-9).
          setSelectedEventId(null);
          setSelectedEvent(null);
          setSelectedExecutionOrder(null);
          setIsDrawerOpen(false);
          setEventLinkNotice('La visita del enlace no está disponible. Se muestra la agenda.');
          return null;
        }
        setSelectedEvent(null);
        setSelectedExecutionOrder(null);
        setWorkOrderWarning(null);
        setExecutionOrderError(null);
        setDrawerError(mapSchedulingError(detailError));
        return null;
      } finally {
        setIsDrawerLoading(false);
      }
    },
    [loadRescheduleHistory],
  );

  const loadData = useCallback(
    async (options?: { keepPendingCounts?: boolean }) => {
      const requestId = loadSequenceRef.current + 1;
      loadSequenceRef.current = requestId;
      if (hasLoadedDataRef.current && !options?.keepPendingCounts) {
        setPendingCountsRefreshKey((key) => key + 1);
      }
      hasLoadedDataRef.current = true;
      setIsLoading(true);
      setError(null);
      setInfoMessage(null);
      setRetryAnnouncement('');

      const eventParams = buildEventParams(filters, timeZone);
      const summaryPromise =
        canDispatchRead && isDashboardSurface
          ? wfmApi.dashboard.getSummary()
          : Promise.resolve<WfmDashboardSummary | null>(null);
      const workOrdersPromise =
        canDispatchRead && (isDashboardSurface || isAgendaSurface)
          ? collectListPages((page) => wfmApi.workOrders.list({ page, limit: 100 }), {
              maxPages: 20,
              limit: 100,
            })
          : Promise.resolve({ data: [] as WfmWorkOrder[], meta: null });
      const pendingVisitPromise =
        canDispatchRead && (isDashboardSurface || (isAgendaSurface && filters.view === 'day'))
          ? wfmApi.visitRequests.list({
              page: 1,
              limit: isDashboardSurface ? 12 : 8,
              // El backend filtra estados programables y excluye trabajo ya agendado;
              // el filtro local de pending-visits-ui queda como defensa en profundidad.
              scope: 'actionable',
            })
          : Promise.resolve<ListWfmVisitRequestsResponse | null>(null);

      const [eventsResult, summaryResult, techniciansResult, workOrdersResult, pendingVisitResult] =
        await Promise.allSettled([
          collectListPages((page) => wfmApi.events.list({ ...eventParams, page, limit: 100 }), {
            maxPages: 20,
            limit: 100,
          }),
          summaryPromise,
          canReadPlanning ? loadSchedulableUsers() : Promise.resolve([] as EligibleAssignee[]),
          workOrdersPromise,
          pendingVisitPromise,
        ]);

      if (requestId !== loadSequenceRef.current) {
        return;
      }

      // Que fallen las visitas no descarta lo demás que sí llegó (el resumen del tablero).
      const eventsData = eventsResult.status === 'fulfilled' ? eventsResult.value : null;
      const missing: string[] = [];
      const resolvedTechnicians =
        techniciansResult.status === 'fulfilled' ? techniciansResult.value : null;
      const resolvedPendingVisitResponse =
        pendingVisitResult.status === 'fulfilled' ? (pendingVisitResult.value ?? null) : null;
      const demoState =
        eventsData &&
        resolvedTechnicians &&
        shouldUseSchedulingDemoState({
          surface,
          filters,
          events: eventsData.data,
          technicians: resolvedTechnicians,
          pendingVisitResponse: resolvedPendingVisitResponse,
        })
          ? buildSchedulingDemoState(filters, timeZone)
          : null;

      if (eventsData) {
        setIsDemoMode(!!demoState);
        setEvents(demoState?.events ?? eventsData.data);
        setEventsReadKey(JSON.stringify(eventParams));
        setEventsReading({
          rangeLabel: formatSchedulingRangeLabel(filters, timeZone),
          status: filters.status,
          overdueOnly: Boolean(filters.overdueOnly),
        });
        const total = eventsData.meta?.total ?? 0;
        const truncated = !demoState && total > eventsData.data.length;
        setTruncatedTotal(truncated ? total : null);
      } else if (eventsResult.status === 'rejected') {
        setError(mapSchedulingError(eventsResult.reason));
      }

      if (summaryResult.status === 'fulfilled') {
        setSummary(summaryResult.value ?? null);
      }
      setStaleRead(
        !eventsData ? 'events' : summaryResult.status === 'fulfilled' ? null : 'summary',
      );

      if (techniciansResult.status === 'fulfilled') {
        setTechnicians(
          Array.isArray(demoState?.technicians)
            ? demoState.technicians
            : Array.isArray(techniciansResult.value)
              ? techniciansResult.value
              : [],
        );
      } else {
        missing.push(
          'No fue posible actualizar el directorio de responsables. Se mantiene la última versión disponible.',
        );
      }

      if (workOrdersResult.status === 'fulfilled') {
        setWorkOrders(workOrdersResult.value.data);
      } else {
        missing.push(
          'No fue posible actualizar la lista de órdenes de trabajo. Se mantiene la última versión disponible.',
        );
      }

      if (pendingVisitResult.status === 'fulfilled') {
        setPendingVisitResponse(
          demoState?.pendingVisitResponse ?? pendingVisitResult.value ?? null,
        );
      } else {
        missing.push(
          'No fue posible actualizar las decisiones pendientes. Se mantiene la última versión disponible.',
        );
      }

      setMissingReads(missing);
      setInfoMessage(demoState?.infoMessage ?? null);
      setHasLoadedOnce(true);
      // «Última lectura» es la del resumen: si no entró, no se mueve.
      if (summaryResult.status === 'fulfilled') {
        setReadAt(new Date());
      }
      setIsLoading(false);
      return Boolean(eventsData);
    },
    [
      canDispatchRead,
      canReadPlanning,
      filters,
      isAgendaSurface,
      isDashboardSurface,
      surface,
      timeZone,
    ],
  );

  const loadPendingVisitFromHandoff = useCallback(
    async (visitRequestId: string, focusDate?: string | null) => {
      if (!canReadRequests) {
        return;
      }

      try {
        const visitRequest = await wfmApi.visitRequests.get(visitRequestId);
        const presentationStatus = getVisitRequestPresentationStatus(visitRequest);

        if (isTerminalVisitRequestStatus(presentationStatus)) {
          setInfoMessage('La solicitud seleccionada ya no está disponible para agendar.');
          setSelectedPendingVisitRequest(null);
          clearPendingVisitQueryParams();
          return;
        }

        setSelectedPendingVisitRequest(visitRequest);
        setPendingVisitRecommendations([]);
        setSelectedPendingRecommendationId(null);
        setPendingManualSelectionDraft(null);
        setPendingRecommendationError(null);
        setFilters((current) => ({
          ...current,
          overdueOnly: undefined,
          ...buildSchedulingRangeForView('day', focusDate ?? current.fromDate),
          view: 'day',
        }));
      } catch (pendingVisitError) {
        setInfoMessage(
          `No fue posible abrir la solicitud pendiente en agenda. ${mapSchedulingError(pendingVisitError)}`,
        );
        setSelectedPendingVisitRequest(null);
        clearPendingVisitQueryParams();
      }
    },
    [canReadRequests, clearPendingVisitQueryParams],
  );

  useEffect(() => {
    if (!infoMessage) {
      return;
    }

    const timeoutId = window.setTimeout(() => {
      setInfoMessage((current) => (current === infoMessage ? null : current));
    }, 8000);

    return () => {
      window.clearTimeout(timeoutId);
    };
  }, [infoMessage]);

  useEffect(() => {
    if (!selectedPendingVisitRequest) {
      setPendingScheduleCreateWorkOrder(true);
      setPendingScheduleWorkOrderNotes('');
      return;
    }

    setPendingScheduleCreateWorkOrder(true);
    setPendingScheduleWorkOrderNotes(selectedPendingVisitRequest.description ?? '');
  }, [selectedPendingVisitRequest]);

  useEffect(() => {
    if (authLoading || !user || !canView) {
      return;
    }

    // Recarga por cambio de vista, fecha o filtro: los conteos de pendientes no dependen de eso.
    void loadData({ keepPendingCounts: true });
  }, [authLoading, canView, loadData, user]);

  useEffect(() => {
    if (
      authLoading ||
      !user ||
      !pathname ||
      !shouldRedirectDashboardToAgenda ||
      pathname === agendaPath
    ) {
      return;
    }

    router.replace(currentQuery ? `${agendaPath}?${currentQuery}` : agendaPath);
  }, [
    agendaPath,
    authLoading,
    currentQuery,
    pathname,
    router,
    shouldRedirectDashboardToAgenda,
    user,
  ]);

  useEffect(() => {
    if (authLoading || !user || !canView || !canReadRequests || !isAgendaSurface) {
      return;
    }

    const handoff = readPendingVisitSchedulingHandoff(searchParams);
    const queryKey = getSchedulingQueryKeyWithoutViewState(searchParams);

    if (!handoff) {
      return;
    }

    if (handledPendingVisitQueryRef.current === queryKey) {
      return;
    }

    handledPendingVisitQueryRef.current = queryKey;
    void loadPendingVisitFromHandoff(handoff.visitRequestId, handoff.focusDate);
  }, [
    authLoading,
    canReadRequests,
    canView,
    isAgendaSurface,
    loadPendingVisitFromHandoff,
    searchParams,
    user,
  ]);

  const pageTitle = isAgendaSurface ? 'Agenda' : 'Programación';
  const pageSubtitle = isAgendaSurface
    ? 'Coordina visitas agendadas, pendientes por asignar y solicitudes manuales excepcionales.'
    : 'Dashboard inicial del módulo para ubicar prioridades, revisar presión operativa y decidir dónde entrar a trabajar.';

  // §5.4: «Nueva visita» es una página; la celda libre la abre con fecha, hora, duración y técnico.
  const newVisitHref = buildNewVisitHref({ agendaQuery: currentQuery });
  const openNewVisitFromSlot = useCallback(
    (selection: ScheduleCalendarSlotSelection) => {
      if (!canCreateRequest) {
        return;
      }

      router.push(
        buildNewVisitHref({
          agendaQuery: currentQuery,
          date: toLocalDateValue(selection.scheduledStartAt, timeZone),
          start: toLocalTimeValue(selection.scheduledStartAt, timeZone),
          durationMinutes:
            deriveDurationMinutes(selection.scheduledStartAt, selection.scheduledEndAt) || 60,
          ...(selection.assignedUserId ? { technicianId: selection.assignedUserId } : {}),
        }),
      );
    },
    [canCreateRequest, currentQuery, router, timeZone],
  );

  // Spec MOD09 agenda §3 E: vista, fecha base y filtros viajan en la dirección sin recargar.
  const applyAgendaFilters = useCallback(
    (next: SchedulingFilters) => {
      setFeedback(null);
      setFilters(next);

      if (!isAgendaSurface || !pathname) {
        return;
      }

      const currentQueryString = searchParams.toString();
      const nextQuery = buildSchedulingSearchParams(
        new URLSearchParams(currentQueryString),
        next,
      ).toString();
      if (nextQuery !== currentQueryString) {
        router.replace(`${pathname}?${nextQuery}`, { scroll: false });
      }
    },
    [isAgendaSurface, pathname, router, searchParams],
  );

  const openAgendaDay = useCallback(
    (dayKey: string) => {
      applyAgendaFilters({
        ...filters,
        overdueOnly: undefined,
        ...buildSchedulingRangeForView('day', dayKey),
        view: 'day',
      });
    },
    [applyAgendaFilters, filters],
  );
  const linkedEventId = isAgendaSurface ? searchParams.get(AGENDA_EVENT_PARAM) : null;

  const clearEventLinkParam = useCallback(() => {
    if (!pathname || !searchParams.has(AGENDA_EVENT_PARAM)) {
      return;
    }
    const nextQuery = removeAgendaEventParam(
      new URLSearchParams(searchParams.toString()),
    ).toString();
    router.replace(nextQuery ? `${pathname}?${nextQuery}` : pathname, { scroll: false });
  }, [pathname, router, searchParams]);

  // Enlace a un evento (spec MOD09 agenda §3 G): abre su panel sobre el día del evento.
  useEffect(() => {
    if (!linkedEventId) {
      handledEventLinkRef.current = null;
      return;
    }
    if (authLoading || !user || !canView || handledEventLinkRef.current === linkedEventId) {
      return;
    }
    handledEventLinkRef.current = linkedEventId;
    if (!isAgendaEventId(linkedEventId)) {
      setEventLinkNotice('La visita del enlace no está disponible. Se muestra la agenda.');
      clearEventLinkParam();
      return;
    }
    setEventLinkNotice(null);
    void loadEventDetails(linkedEventId, { fromLink: true }).then((linkedEvent) => {
      if (!linkedEvent) {
        clearEventLinkParam();
        return;
      }
      const dayKey = toLocalDateValue(linkedEvent.scheduledStartAt, timeZone);
      if (dayKey && (filters.view !== 'day' || filters.fromDate !== dayKey)) {
        openAgendaDay(dayKey);
      }
    });
    // Solo reacciona a un id nuevo; filtros y día los toma del render en que llega el enlace.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authLoading, canView, linkedEventId, user]);

  const openReschedule = useCallback(
    (
      event: WfmScheduleEvent,
      options: {
        proposal?: RescheduleProposal | null;
        executionOrder?: ExecutionOrderDetailResponse | null;
        fromDrawer?: boolean;
      } = {},
    ) => {
      if (isMoveToPendingOpen || rescheduleTarget) {
        return;
      }
      const fromDrawer = Boolean(options.fromDrawer);
      setRescheduleTarget({
        event,
        executionOrder: options.executionOrder ?? null,
        proposal: options.proposal ?? null,
        restoreDrawer: fromDrawer && isDrawerOpen,
      });
      if (fromDrawer) {
        setIsDrawerOpen(false);
      }
    },
    [isDrawerOpen, isMoveToPendingOpen, rescheduleTarget],
  );

  const closeReschedule = useCallback(
    (reload = false) => {
      const target = rescheduleTarget;
      setRescheduleTarget(null);
      if (target?.restoreDrawer && selectedEventId) {
        setIsDrawerOpen(true);
        focusDrawerTriggerRef.current = '[data-reschedule-trigger]';
      } else if (target) {
        // Devuelve el foco al bloque o al «⋯» desde el que se abrió.
        window.requestAnimationFrame(() =>
          document
            .querySelector<HTMLElement>(`[data-event-id="${target.event.id}"]`)
            ?.focus({ preventScroll: true }),
        );
      }
      if (reload) {
        void loadData({ keepPendingCounts: true });
      }
    },
    [loadData, rescheduleTarget, selectedEventId],
  );

  const submitReschedule = useCallback(
    async (request: RescheduleVisitRequest) => {
      const target = rescheduleTarget;
      if (!target) {
        return;
      }
      const updated = await wfmApi.events.reschedule(target.event.id, request);
      const owner = techniciansById.get(updated.assignedUserId);
      toast({
        title: 'Visita reagendada',
        description: `${updated.title} · ${formatRescheduleDay(updated.scheduledStartAt, timeZone)} ${timeOfDay(updated.scheduledStartAt, timeZone)} a ${timeOfDay(updated.scheduledEndAt, timeZone)} · ${owner ? getTechnicianDisplayName(owner) : 'Responsable no disponible'}`,
      });
      focusEventAfterLoadRef.current = updated.id;
      const newDay = dayKeyOf(new Date(updated.scheduledStartAt), timeZone);
      setRescheduleTarget(null);
      if (filters.overdueOnly) {
        // La visita sale de las atrasadas: no hay rango que mover ni bloque al que volver.
        focusEventAfterLoadRef.current = null;
        await loadData({ keepPendingCounts: true });
        window.requestAnimationFrame(() => agendaHeadingRef.current?.focus());
      } else if (newDay && (newDay < filters.fromDate || newDay > filters.toDate)) {
        // El día nuevo queda fuera del rango: la agenda se mueve a él y la recarga el cambio de filtros.
        applyAgendaFilters({
          ...filters,
          ...buildSchedulingRangeForView(filters.view, newDay),
        });
      } else {
        await loadData({ keepPendingCounts: true });
      }
      // Guardado desde el detalle: no se reabre; el foco ya va a la visita movida.
      if (target.restoreDrawer) {
        setSelectedEventId(null);
        setSelectedEvent(null);
        setSelectedExecutionOrder(null);
        clearEventLinkParam();
      }
      window.requestAnimationFrame(() => {
        const node = document.querySelector<HTMLElement>(`[data-event-id="${updated.id}"]`);
        if (node) {
          focusEventAfterLoadRef.current = null;
          node.focus({ preventScroll: true });
        }
      });
    },
    [
      applyAgendaFilters,
      clearEventLinkParam,
      filters,
      loadData,
      rescheduleTarget,
      techniciansById,
      timeZone,
      toast,
    ],
  );

  const refreshRescheduleEvent = useCallback(async () => {
    const target = rescheduleTarget;
    if (!target) {
      return null;
    }
    try {
      const fresh = await wfmApi.events.get(target.event.id);
      setRescheduleTarget({ ...target, event: fresh });
      return fresh;
    } catch (refreshError) {
      if (refreshError instanceof ApiError && refreshError.status === 404) {
        return null;
      }
      throw refreshError;
    }
  }, [rescheduleTarget]);

  useEffect(() => {
    const selector = focusDrawerTriggerRef.current;
    if (!selector || !isDrawerOpen) {
      return;
    }
    const frame = window.requestAnimationFrame(() => {
      const button = document.querySelector<HTMLElement>(selector);
      if (button) {
        focusDrawerTriggerRef.current = null;
        button.focus();
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [isDrawerOpen, selectedEvent, rescheduleTarget, cancelTarget]);

  // Tras reagendar, el foco va a la visita en su lugar nuevo cuando la agenda ya la pintó.
  useEffect(() => {
    const eventId = focusEventAfterLoadRef.current;
    if (!eventId || isLoading) {
      return;
    }
    const node = document.querySelector<HTMLElement>(`[data-event-id="${eventId}"]`);
    if (node) {
      focusEventAfterLoadRef.current = null;
      node.focus({ preventScroll: true });
    }
  }, [events, isLoading]);

  const openCancel = (event: WfmScheduleEvent, restoreDrawer: boolean) => {
    setCancelError(null);
    setIsDrawerOpen(false);
    setCancelTarget({ event, restoreDrawer });
  };

  const closeCancel = () => {
    const target = cancelTarget;
    const stale = cancelError?.stale ?? false;
    setCancelTarget(null);
    setCancelError(null);
    if (!target) {
      return;
    }
    if (target.restoreDrawer) {
      if (stale) {
        void loadData();
        void loadEventDetails(target.event.id);
      } else {
        focusDrawerTriggerRef.current = '[data-cancel-visit-trigger]';
        setIsDrawerOpen(true);
      }
      return;
    }
    void (stale ? loadData() : Promise.resolve()).then(() =>
      window.requestAnimationFrame(() =>
        (
          document.querySelector<HTMLElement>(`[data-event-id="${target.event.id}"]`) ??
          agendaHeadingRef.current
        )?.focus({ preventScroll: true }),
      ),
    );
  };

  const submitCancel = async () => {
    const target = cancelTarget;
    if (!target || cancelInFlightRef.current) {
      return;
    }
    cancelInFlightRef.current = true;
    setCancelError(null);
    setIsCancelSubmitting(true);
    try {
      await wfmApi.events.remove(target.event.id);
      setCancelTarget(null);
      setSelectedEventId(null);
      setSelectedEvent(null);
      setSelectedExecutionOrder(null);
      clearEventLinkParam();
      setFeedback(null);
      toast({
        title: 'Visita cancelada',
        description: `${target.event.title} se quitó de la agenda.`,
      });
      await loadData();
      window.requestAnimationFrame(() => agendaHeadingRef.current?.focus());
    } catch (cancelVisitError) {
      setCancelError(mapCancelVisitError(cancelVisitError));
    } finally {
      cancelInFlightRef.current = false;
      setIsCancelSubmitting(false);
    }
  };

  const renderPendingDispatchPanel = (compactRail = false) => {
    if (!selectedPendingVisitRequest) {
      return null;
    }

    return (
      <VisitRequestRecommendationPanel
        selectedVisitRequest={selectedPendingVisitRequest}
        customerDisplayName={selectedPendingVisitRequest.customerDisplayName ?? null}
        techniciansById={techniciansById}
        recommendations={pendingVisitRecommendations}
        selectedRecommendationId={selectedPendingRecommendationId}
        manualSelectionDraft={pendingManualSelectionDraft}
        isLoadingRecommendations={isLoadingPendingRecommendations}
        recommendationError={pendingRecommendationError}
        isSavingContext={isPendingContextSaving}
        presentation="inline"
        compactRail={compactRail}
        onRecommend={async (draft: VisitRecommendationDraft) => {
          const recommendationCandidates = filterRecommendationCandidateUsers(technicians);

          if (recommendationCandidates.length === 0) {
            setPendingRecommendationError(
              'No hay personas activas disponibles en agenda para calcular recomendaciones.',
            );
            return;
          }

          setIsLoadingPendingRecommendations(true);
          setPendingRecommendationError(null);

          try {
            const nextRecommendations = await wfmApi.visitRequests.recommend(
              selectedPendingVisitRequest.id,
              {
                durationMinutes: draft.durationMinutes,
                candidateUserIds: recommendationCandidates.map((technician) => technician.id),
                searchHorizonDays: draft.searchHorizonDays,
                ...(selectedPendingVisitRequest.organizationSiteId
                  ? {
                      organizationSiteId: selectedPendingVisitRequest.organizationSiteId,
                    }
                  : {}),
                municipality: draft.municipality,
                sector: draft.sector,
                maxResults: 8,
              },
            );
            setPendingVisitRecommendations(nextRecommendations);
            setSelectedPendingRecommendationId(
              nextRecommendations[0]
                ? `${nextRecommendations[0].technicianId}::${nextRecommendations[0].scheduledStartAt}`
                : null,
            );
          } catch (pendingError) {
            setPendingRecommendationError(mapSchedulingError(pendingError));
          } finally {
            setIsLoadingPendingRecommendations(false);
          }
        }}
        onSelectRecommendation={(recommendationId) => {
          setSelectedPendingRecommendationId(recommendationId);
        }}
        onManualSelectionChange={(draft) => {
          setPendingManualSelectionDraft(draft);
          if (draft?.source === 'manual') {
            setSelectedPendingRecommendationId(null);
          }
        }}
        onSaveContext={async (payload: UpdateWfmVisitRequestContextDto) => {
          setIsPendingContextSaving(true);
          try {
            const updated = await wfmApi.visitRequests.updateContext(
              selectedPendingVisitRequest.id,
              payload,
            );
            setSelectedPendingVisitRequest(updated);
            setFeedback(
              `La solicitud ${getVisitRequestTitle(updated)} actualizó su contexto operativo.`,
            );
          } catch (pendingError) {
            throw new Error(mapSchedulingError(pendingError));
          } finally {
            setIsPendingContextSaving(false);
          }
        }}
        onOpenConfirm={() => {
          setIsConfirmingDailyDraft(false);
          setPendingConfirmError(null);
          setIsPendingConfirmOpen(true);
        }}
        onClose={clearPendingVisitSelection}
      />
    );
  };

  // R6: al volver de «Nueva visita» el foco llega al `h1` de la agenda (si abre un evento, su panel
  // lo toma después). Espera a que el `h1` definitivo exista.
  useArrivalFocus(agendaHeadingRef, !authLoading && Boolean(user) && canView && isAgendaSurface);

  if (authLoading) {
    return (
      <div className="space-y-6">
        <PageHeader
          title={pageTitle}
          description={
            isAgendaSurface
              ? 'Cargando la agenda operativa de campo.'
              : 'Cargando el resumen operativo de programación.'
          }
        />
        <SchedulingSkeleton />
      </div>
    );
  }

  if (!user) {
    return (
      <div className="space-y-6">
        <PageHeader title={pageTitle} description="Error al cargar el módulo" />
        <Alert variant="error" icon={<AlertTriangle />} live="polite">
          <AlertTitle>Módulo temporalmente no disponible</AlertTitle>
          <AlertDescription>
            {isAgendaSurface
              ? 'No fue posible resolver la sesión del portal para cargar la agenda operativa.'
              : 'No fue posible resolver la sesión del portal para cargar el resumen operativo de programación.'}
          </AlertDescription>
        </Alert>
      </div>
    );
  }

  if (!canView) {
    return (
      <div className="space-y-6">
        <PageHeader title={pageTitle} description="Acceso restringido" />
        <Alert variant="warning" icon={<AlertTriangle />} live="polite">
          <AlertTitle>Vista no autorizada</AlertTitle>
          <AlertDescription>
            {isAgendaSurface
              ? 'Tu acceso actual no tiene acceso a la agenda operativa del portal empresarial.'
              : 'Tu acceso actual no tiene acceso al resumen operativo de programación.'}
          </AlertDescription>
        </Alert>
      </div>
    );
  }

  if (shouldRedirectDashboardToAgenda) {
    return (
      <div className="space-y-6">
        <PageHeader title="Programación" description="Redirigiendo a la agenda operativa." />
        <SchedulingSkeleton />
      </div>
    );
  }

  const agendaEventCount = events.length;
  // La relectura falló y lo que hay en pantalla es de otro rango o filtro: no se enseña como actual.
  const outdatedEvents =
    staleRead === 'events' && eventsReadKey !== JSON.stringify(buildEventParams(filters, timeZone));
  // Al entrar o salir de «solo atrasadas» lo que hay en pantalla es otra lista.
  const modeChanged =
    eventsReading !== null && eventsReading.overdueOnly !== Boolean(filters.overdueOnly);
  const isInitialLoad = modeChanged || (isLoading && (!hasLoadedOnce || outdatedEvents));
  const overdueCount = truncatedTotal ?? events.length;
  // Sin ningún resumen que mostrar tras leer, las tarjetas ofrecen volver a cargar.
  const missingSummary = canDispatchRead && summary === null;
  const dashboardState =
    isInitialLoad || (missingSummary && isLoading)
      ? 'loading'
      : missingSummary && hasLoadedOnce
        ? 'error'
        : 'ready';
  // El botón desaparece al cargar: el foco va al encabezado del rango y se dice que ya está.
  const retryLoad = async () => {
    const loaded = await loadData();
    if (!loaded || !isAgendaSurface) return;
    setRetryAnnouncement(
      `Agenda cargada. ${filters.overdueOnly ? 'Visitas atrasadas' : formatSchedulingRangeLabel(filters, timeZone)}.`,
    );
    window.requestAnimationFrame(() => agendaHeadingRef.current?.focus());
  };

  const loadErrorAlert =
    error && (events.length === 0 || outdatedEvents) && !isLoading ? (
      <Alert
        variant="error"
        icon={<AlertTriangle />}
        live="polite"
        action={
          <Button type="button" variant="secondary" onClick={() => void retryLoad()}>
            Reintentar carga
          </Button>
        }
      >
        <AlertTitle>No fue posible cargar la programación</AlertTitle>
        <AlertDescription>{error}</AlertDescription>
      </Alert>
    ) : null;

  // Cifras que se conservan de una lectura anterior: nunca sin aviso ni reintento.
  const staleEvents = staleRead === 'events' && events.length > 0 && !outdatedEvents;
  const staleFigures =
    staleEvents || (staleRead === 'summary' && summary !== null) || missingReads.length > 0;
  // El estado de los datos dura mientras ese estado dure; `infoMessage` es pasajero.
  const coverageMessage = [
    staleEvents
      ? 'No fue posible actualizar las visitas. Se mantiene la última versión disponible.'
      : null,
    truncatedTotal !== null && !outdatedEvents
      ? filters.overdueOnly
        ? `Hay ${formatInt(truncatedTotal)} visitas atrasadas y se cargaron las ${formatInt(events.length)} más antiguas. Filtra para ver las demás.`
        : `El rango tiene ${formatInt(truncatedTotal)} visitas y se cargaron ${formatInt(events.length)}. Las cifras cuentan solo las cargadas: acorta el rango o filtra.`
      : null,
    staleRead === 'summary'
      ? 'No fue posible actualizar el resumen de operaciones de campo. Se mantiene la última versión disponible.'
      : null,
    ...missingReads,
    infoMessage,
    closuresFailed ? CLOSURES_FAILED_MESSAGE : null,
  ]
    .filter(Boolean)
    .join(' ');
  const listReading = eventsReading ?? {
    rangeLabel: formatSchedulingRangeLabel(filters, timeZone),
    status: filters.status,
  };
  const hasListFilters = Boolean(filters.technicianId || filters.type || filters.status);

  return (
    <div className={isAgendaSurface ? 'space-y-4' : 'space-y-6'}>
      {isAgendaSurface ? (
        <PageHeader
          headingRef={agendaHeadingRef}
          title={pageTitle}
          description={
            <span className="tabular-nums">
              {filters.overdueOnly ? null : <>{formatSchedulingRangeLabel(filters, timeZone)} · </>}
              {/* Sin una lectura de este rango y filtro no hay cifra que afirmar. */}
              {loadErrorAlert || outdatedEvents || modeChanged
                ? null
                : filters.overdueOnly
                  ? `${formatInt(overdueCount)} ${overdueCount === 1 ? 'visita atrasada' : 'visitas atrasadas'} · `
                  : `${formatInt(agendaEventCount)} ${agendaEventCount === 1 ? 'visita' : 'visitas'} · `}
              <AgendaZoneLabel day={filters.fromDate} />
            </span>
          }
          actions={
            <>
              <PendingShortcutLinks counts={pendingCounts} />
              {canCreateRequest ? (
                <Button asChild>
                  <Link href={newVisitHref}>
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    Nueva visita
                  </Link>
                </Button>
              ) : null}
            </>
          }
        />
      ) : loadErrorAlert && summary === null ? (
        <PageHeader
          title={pageTitle}
          description={pageSubtitle}
          actions={<Badge variant="primary">{formatWfmDayLabel(new Date(), timeZone)}</Badge>}
        />
      ) : null}

      {isAgendaSurface ? (
        <div className="sr-only" aria-live="polite" aria-atomic="true">
          {retryAnnouncement}
        </div>
      ) : null}

      {isDemoMode && (
        <Alert variant="warning" icon={<AlertTriangle />} live="polite">
          <AlertTitle>Modo demostración activo</AlertTitle>
          <AlertDescription>
            Los datos mostrados son de muestra y no corresponden a información real del tenant.
          </AlertDescription>
        </Alert>
      )}

      {feedback && (
        <Alert variant="success" icon={<CheckCircle2 />} live="polite">
          <AlertTitle>Operación aplicada</AlertTitle>
          <AlertDescription>{feedback}</AlertDescription>
        </Alert>
      )}

      {eventLinkNotice ? (
        <Alert variant="neutral" icon={<Info />} live="polite">
          <AlertTitle>Visita no disponible</AlertTitle>
          <AlertDescription>{eventLinkNotice}</AlertDescription>
        </Alert>
      ) : null}
      {coverageMessage && (
        <Alert
          variant="neutral"
          icon={<Info />}
          live="polite"
          {...(staleFigures
            ? {
                action: (
                  <Button type="button" variant="secondary" onClick={() => void loadData()}>
                    Volver a cargar
                  </Button>
                ),
              }
            : {})}
        >
          <AlertTitle>Cobertura parcial</AlertTitle>
          <AlertDescription>{coverageMessage}</AlertDescription>
        </Alert>
      )}

      {isDashboardSurface ? (
        <>
          {loadErrorAlert}
          {loadErrorAlert && summary === null ? null : (
            <SchedulingDashboard
              title={pageTitle}
              summary={summary}
              events={events}
              eventsUnavailable={loadErrorAlert !== null || outdatedEvents}
              techniciansById={techniciansById}
              selectedDayKey={calendarDays[0]?.key ?? filters.fromDate}
              state={dashboardState}
              onRetry={() => void loadData()}
              readAt={readAt}
              onSelectEvent={(event) => void loadEventDetails(event.id)}
            />
          )}
        </>
      ) : (
        <>
          {/* La barra no se desmonta al recargar (hallazgo W0): solo el contenido espera. */}
          <SchedulingToolbar
            filters={filters}
            assigneeOptions={assigneeOptions}
            onFiltersChange={applyAgendaFilters}
            onRefresh={() => {
              setFeedback(null);
              setClosuresRefreshKey((key) => key + 1);
              void loadData();
            }}
            isRefreshing={isLoading}
          />

          {filters.overdueOnly ? (
            <FilterChip
              removable
              onRemove={() => {
                applyAgendaFilters({ ...filters, overdueOnly: undefined });
                agendaHeadingRef.current?.focus();
              }}
            >
              Solo visitas atrasadas
            </FilterChip>
          ) : null}

          {loadErrorAlert ??
            (isInitialLoad ? (
              <div aria-busy="true">
                <SkeletonBlock className="h-130" />
              </div>
            ) : (
              <div
                className={
                  showPendingPanelBesideCalendar
                    ? 'grid gap-6 xl:grid-cols-[minmax(0,1fr)_420px]'
                    : 'space-y-6'
                }
              >
                <div className="space-y-6">
                  {isDesktop && selectedPendingVisitRequest && filters.view !== 'day' && (
                    <Alert variant="neutral" icon={<Info />} live="polite">
                      <AlertTitle>Solicitud fijada desde pendientes</AlertTitle>
                      <AlertDescription>
                        Mantén esta solicitud visible mientras navegas entre día, semana y mes para
                        completar el despacho.
                      </AlertDescription>
                    </Alert>
                  )}
                  {filters.view === 'list' && (isDesktop || filters.overdueOnly) ? (
                    <ScheduleList
                      overdueOnly={filters.overdueOnly}
                      compact={!isDesktop}
                      onClearFilters={
                        hasListFilters
                          ? () => {
                              applyAgendaFilters({
                                ...filters,
                                technicianId: '',
                                type: '',
                                status: '',
                              });
                              agendaHeadingRef.current?.focus();
                            }
                          : undefined
                      }
                      events={events}
                      techniciansById={techniciansById}
                      rangeLabel={listReading.rangeLabel}
                      statusFilter={listReading.status}
                      truncated={truncatedTotal !== null}
                      onSelectEvent={(event) => void loadEventDetails(event.id)}
                      canManage={canManage}
                      onReschedule={(event) => openReschedule(event)}
                      onMoveToPending={(event) => {
                        void loadEventDetails(event.id).then((detail) => {
                          if (!detail) {
                            return;
                          }
                          setMoveToPendingError(null);
                          setShouldRestoreDrawerAfterPendingMove(false);
                          setIsDrawerOpen(false);
                          setIsMoveToPendingOpen(true);
                        });
                      }}
                      onCancelVisit={(event) => {
                        void loadEventDetails(event.id).then((detail) => {
                          const order = loadedOrderRef.current;
                          // Si no se puede, queda abierto el detalle, que dice por qué.
                          if (
                            !detail ||
                            (detail.executionOrderId && !order) ||
                            getRescheduleBlock(detail, order)
                          ) {
                            return;
                          }
                          openCancel(detail, false);
                        });
                      }}
                    />
                  ) : (
                    <ScheduleCalendar
                      days={calendarDays}
                      technicians={visibleTechnicians}
                      techniciansById={techniciansById}
                      workOrdersById={workOrdersById}
                      view={filters.view === 'list' ? 'day' : filters.view}
                      pendingVisitRequests={pendingVisitResponse?.items ?? []}
                      selectedPendingVisitRequestId={selectedPendingVisitRequest?.id ?? null}
                      showPendingVisitsRail={canDispatchRead && canManageRequests}
                      pendingAsideContent={
                        filters.view === 'day' && !dailyDraft
                          ? renderPendingDispatchPanel(true)
                          : undefined
                      }
                      displayWindow={dailyDisplayWindow}
                      operatingWindows={agendaOperatingWindows}
                      closures={calendarClosures}
                      currentUser={currentUser}
                      selectedTechnicianName={
                        selectedTechnician ? getTechnicianDisplayName(selectedTechnician) : null
                      }
                      dailyDraft={dailyDraft}
                      onSelectEvent={(event) => void loadEventDetails(event.id)}
                      onSelectPendingVisit={
                        filters.view === 'day' || !canReadRequests
                          ? undefined
                          : (visitRequestId) =>
                              void loadPendingVisitFromHandoff(visitRequestId, filters.fromDate)
                      }
                      onOpenPendingVisitsInbox={() => {
                        router.push('/dashboard/scheduling/pending-visits');
                      }}
                      onCreateEventSlot={canCreateRequest ? openNewVisitFromSlot : undefined}
                      onPendingVisitDrop={canManageRequests ? handlePendingVisitDrop : undefined}
                      onDailyDraftChange={canManageRequests ? handleDailyDraftChange : undefined}
                      onDailyDraftConfirm={
                        canManageRequests ? () => void handleDailyDraftConfirm() : undefined
                      }
                      onDailyDraftDiscard={canManageRequests ? handleDailyDraftDiscard : undefined}
                      onOpenDay={openAgendaDay}
                      canReschedule={canManage && !isMoveToPendingOpen}
                      onRescheduleEvent={(event, proposal) => openReschedule(event, { proposal })}
                      rescheduleOpenEventId={rescheduleTarget?.event.id ?? null}
                      onCreateRequest={
                        canCreateRequest ? () => router.push(newVisitHref) : undefined
                      }
                    />
                  )}
                </div>

                {showPendingPanelBesideCalendar ? renderPendingDispatchPanel(false) : null}
              </div>
            ))}
        </>
      )}

      <ScheduleVisitRequestConfirmDialog
        open={isPendingConfirmOpen}
        visitRequest={selectedPendingVisitRequest}
        recommendation={selectedPendingRecommendation}
        manualSelectionDraft={pendingManualSelectionDraft}
        techniciansById={techniciansById}
        isSubmitting={isPendingScheduling}
        createWorkOrder={pendingScheduleCreateWorkOrder}
        workOrderNotes={pendingScheduleWorkOrderNotes}
        error={pendingConfirmError}
        onOpenChange={(open) => {
          setPendingConfirmError(null);
          setIsPendingConfirmOpen(open);
        }}
        onCreateWorkOrderChange={setPendingScheduleCreateWorkOrder}
        onWorkOrderNotesChange={setPendingScheduleWorkOrderNotes}
        {...(isConfirmingDailyDraft &&
        dailyDraft &&
        dailyDraft.visitRequestId === selectedPendingVisitRequest?.id
          ? {
              onDurationChange: handleDailyDraftDurationChange,
              durationProblem:
                dailyDraft.validationState === 'valid'
                  ? null
                  : getDailyDraftValidationMessage(dailyDraft.validationState),
            }
          : {})}
        onConfirm={async () => {
          if (!selectedPendingVisitRequest) {
            return;
          }

          const manualPayload = toManualSchedulePayload(pendingManualSelectionDraft, timeZone);

          const payload = selectedPendingRecommendation
            ? {
                assignedUserId: selectedPendingRecommendation.technicianId,
                scheduledStartAt: selectedPendingRecommendation.scheduledStartAt,
                scheduledEndAt: selectedPendingRecommendation.scheduledEndAt,
              }
            : pendingManualSelectionDraft && manualPayload
              ? { assignedUserId: pendingManualSelectionDraft.technicianId, ...manualPayload }
              : null;

          if (!payload) {
            return;
          }

          setPendingConfirmError(null);
          setIsPendingScheduling(true);
          const scheduledVisitRequestId = selectedPendingVisitRequest.id;
          try {
            const feedbackMessage = await scheduleVisitRequestWithFollowUp({
              visitRequest: selectedPendingVisitRequest,
              payload,
              createWorkOrder: pendingScheduleCreateWorkOrder,
              workOrderNotes: pendingScheduleCreateWorkOrder
                ? pendingScheduleWorkOrderNotes.trim() || null
                : null,
            });
            setFeedback(feedbackMessage);
            setIsPendingConfirmOpen(false);
            setSelectedPendingVisitRequest(null);
            setPendingVisitRecommendations([]);
            setSelectedPendingRecommendationId(null);
            setPendingManualSelectionDraft(null);
            setDailyDraft(null);
            setPendingVisitResponse((current) => {
              if (!current) {
                return current;
              }

              const items = current.items.filter((item) => item.id !== scheduledVisitRequestId);

              return {
                ...current,
                items,
                meta: {
                  ...current.meta,
                  total: Math.max(0, current.meta.total - (current.items.length - items.length)),
                },
              };
            });
            clearPendingVisitQueryParams();
            await loadData();
          } catch (pendingError) {
            setPendingConfirmError(mapSchedulingError(pendingError));
          } finally {
            setIsPendingScheduling(false);
          }
        }}
      />

      <ScheduleEventDrawer
        open={isDrawerOpen}
        event={selectedEvent}
        technician={selectedTechnician}
        onOpenChange={(open) => {
          setIsDrawerOpen(open);
          if (!open) {
            clearEventLinkParam();
            setSelectedEventId(null);
            setSelectedEvent(null);
            setSelectedExecutionOrder(null);
            setDrawerError(null);
            setWorkOrderWarning(null);
            setExecutionOrderError(null);
          }
        }}
        onOpenMoveToPending={() => {
          setMoveToPendingError(null);
          setShouldRestoreDrawerAfterPendingMove(isDrawerOpen);
          setIsDrawerOpen(false);
          setIsMoveToPendingOpen(true);
        }}
        canReschedule={canManage}
        onOpenCancel={() => selectedEvent && openCancel(selectedEvent, true)}
        onOpenReschedule={() =>
          selectedEvent &&
          openReschedule(selectedEvent, {
            executionOrder: selectedExecutionOrder,
            fromDrawer: true,
          })
        }
        rescheduleHistory={rescheduleHistory}
        techniciansById={techniciansById}
        {...(selectedEventId
          ? { onRetryRescheduleHistory: () => void loadRescheduleHistory(selectedEventId) }
          : {})}
        isLoading={isDrawerLoading}
        error={drawerError}
        {...(selectedEventId
          ? {
              onRetry: async () => {
                await loadEventDetails(selectedEventId);
              },
              onRefreshDetail: async () => {
                await loadEventDetails(selectedEventId);
              },
            }
          : {})}
        executionOrder={selectedExecutionOrder}
        executionOrderError={executionOrderError}
        workOrderWarning={workOrderWarning}
        {...(selectedEvent?.executionOrderId
          ? {
              onOpenExecutionOrder: () =>
                router.push(
                  // Emisor actualizado a la URL canónica (F2, spec 2026-09-13 §4.2).
                  `/dashboard/operations/execution-orders?executionOrderId=${selectedEvent.executionOrderId}`,
                ),
            }
          : {})}
      />

      <RescheduleVisitDialog
        open={rescheduleTarget !== null}
        event={rescheduleTarget?.event ?? null}
        executionOrder={rescheduleTarget?.executionOrder ?? null}
        technicians={technicians}
        techniciansById={techniciansById}
        knownEvents={events}
        proposal={rescheduleTarget?.proposal ?? null}
        canReadPlanning={canReadPlanning}
        onOpenChange={(open) => {
          if (!open) {
            closeReschedule();
          }
        }}
        onSubmit={submitReschedule}
        onRefreshEvent={refreshRescheduleEvent}
        onDismissed={() => closeReschedule(true)}
      />

      <CancelVisitDialog
        event={cancelTarget?.event ?? null}
        error={cancelError}
        isSubmitting={isCancelSubmitting}
        onClose={closeCancel}
        onConfirm={() => void submitCancel()}
      />

      <MoveEventToPendingDialog
        open={isMoveToPendingOpen}
        event={selectedEvent}
        error={moveToPendingError}
        isSubmitting={isMoveToPendingSubmitting}
        onOpenChange={(open) => {
          setIsMoveToPendingOpen(open);

          if (!open && shouldRestoreDrawerAfterPendingMove && selectedEventId) {
            setIsDrawerOpen(true);
          }

          if (!open) {
            setShouldRestoreDrawerAfterPendingMove(false);
          }
        }}
        onConfirm={async (reason) => {
          if (!selectedEventId) {
            return;
          }

          setMoveToPendingError(null);
          setWorkOrderWarning(null);
          setExecutionOrderError(null);
          setIsMoveToPendingSubmitting(true);
          try {
            await wfmApi.events.moveToPending(selectedEventId, {
              intent: 'REPROGRAM',
              ...(reason ? { reason } : {}),
            });
            setFeedback(
              'La visita volvió a pendientes para reprocesar su nueva ventana de atención.',
            );
            setShouldRestoreDrawerAfterPendingMove(false);
            setIsMoveToPendingOpen(false);
            setSelectedEventId(null);
            setSelectedEvent(null);
            setSelectedExecutionOrder(null);
            await loadData();
            if (filters.overdueOnly) {
              window.requestAnimationFrame(() => agendaHeadingRef.current?.focus());
            }
          } catch (moveToPendingEventError) {
            const message = mapSchedulingError(moveToPendingEventError);
            setMoveToPendingError(message);
          } finally {
            setIsMoveToPendingSubmitting(false);
          }
        }}
      />
    </div>
  );
}
