'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { AlertTriangle, CheckCircle2, Info, Plus } from 'lucide-react';
import { formatCivilDayLong } from '@/lib/agenda-time';
import { WfmWorkType, WorkOrderSourceContext, TaskOriginContext } from '@iwana/shared';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  SkeletonBlock,
  PageHeader,
  useMediaQuery,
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
import { ScheduleCalendar } from './ScheduleCalendar';
import type { PendingVisitDropPayload, ScheduleCalendarSlotSelection } from './ScheduleCalendar';
import { SchedulingDashboard } from './SchedulingDashboard';
import { ScheduleEventDrawer } from './ScheduleEventDrawer';
import type { ScheduleEventFormInitialValues } from './ScheduleEventForm';
import { ScheduleList } from './ScheduleList';
import { SchedulingQuickCreateDialog } from './SchedulingQuickCreateDialog';
import {
  CreateTaskSchedulingDialog,
  type CreateTaskSchedulingValues,
} from './CreateTaskSchedulingDialog';
import {
  buildOrchestrationFeedback,
  submitTaskWithAttempt,
  type TaskSubmitAttempt,
} from './scheduling-task-orchestration';
import { SchedulingToolbar } from './SchedulingToolbar';
import { MoveEventToPendingDialog } from './MoveEventToPendingDialog';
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

const CRM_EXPEDIENTE_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const INTERNAL_AREA_OPTIONS = [
  { value: 'operations-area', label: 'Operaciones' },
  { value: 'noc-area', label: 'NOC' },
  { value: 'support-area', label: 'Soporte' },
];

function mapSchedulingError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) return 'Tu sesión expiró. Inicia sesión nuevamente para continuar.';
    if (error.status === 403) return 'No tienes permisos para consultar esta vista del portal.';
    if (error.status === 404) return 'El registro solicitado ya no está disponible.';
    if (error.code === 'IDEMPOTENCY_CONFLICT') {
      return 'La tarea ya se creó en un intento anterior y no se creará otra. Revísala en Tareas.';
    }
    return error.message;
  }

  return 'No fue posible completar la operación. Intenta de nuevo.';
}

async function loadSchedulableUsers(): Promise<EligibleAssignee[]> {
  const response = await wfmApi.eligibleAssignees.list();
  return Array.isArray(response) ? response : [];
}

function buildExpedienteInitialValues(
  response: Awaited<ReturnType<typeof crmApi.getExpediente>>,
): ScheduleEventFormInitialValues {
  const expedienteShortLabel = formatSchedulingExpedienteLabel(response.data.id);
  const title = `Instalación - ${response.data.fullName}`.slice(0, 160);
  const description = `Evento originado desde CRM para la oportunidad ${expedienteShortLabel}.`;
  const workOrderSummary = `Instalación asociada al expediente ${response.data.fullName}`.slice(
    0,
    200,
  );
  const workOrderNotes = [response.data.specialAccessNotes, response.data.technicalObservations]
    .filter((value): value is string => Boolean(value?.trim()))
    .join(' | ')
    .slice(0, 500);

  return {
    type: WfmWorkType.INSTALLATION,
    title,
    description,
    address: response.data.address ?? '',
    municipality: response.data.municipality ?? '',
    sector: response.data.neighborhood ?? response.data.zoneType ?? '',
    coordinates: (() => {
      const lat = response.data.latitude;
      const lng = response.data.longitude;
      return lat !== null && lat !== undefined && lng !== null && lng !== undefined
        ? `${lat}, ${lng}`
        : '';
    })(),
    expedienteId: response.data.id,
    createWorkOrder: true,
    workOrderType: WfmWorkType.INSTALLATION,
    workOrderSourceContext: WorkOrderSourceContext.CRM,
    workOrderSourceRef: response.data.id,
    workOrderSummary,
    workOrderNotes,
  };
}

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
      <SchedulingClientContent surface={surface} />
    </AgendaZoneGate>
  );
}

const CLOSURES_FAILED_MESSAGE =
  'No pudimos cargar los festivos y cierres de la empresa: puede haber días cerrados sin marcar.';

function SchedulingClientContent({ surface }: Required<SchedulingClientProps>) {
  const timeZone = useAgendaTimeZone();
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
  // Aviso del enlace de CRM (`open=create`): la carga de datos reemplaza `infoMessage` y no debe borrarlo.
  const [linkMessage, setLinkMessage] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [isDemoMode, setIsDemoMode] = useState(false);

  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  // Llave y progreso del envío en curso de cada diálogo; se descartan al cerrar o tras el éxito.
  const createAttemptRef = useRef<TaskSubmitAttempt | null>(null);
  const quickCreateAttemptRef = useRef<TaskSubmitAttempt | null>(null);
  const [isCreateSubmitting, setIsCreateSubmitting] = useState(false);
  const [createInitialValues, setCreateInitialValues] = useState<
    ScheduleEventFormInitialValues | undefined
  >(undefined);
  const [isQuickCreateOpen, setIsQuickCreateOpen] = useState(false);
  const [quickCreateInitialValues, setQuickCreateInitialValues] =
    useState<ScheduleEventFormInitialValues | null>(null);
  const [quickCreateError, setQuickCreateError] = useState<string | null>(null);
  const [isQuickCreateSubmitting, setIsQuickCreateSubmitting] = useState(false);
  const [createContextLabel, setCreateContextLabel] = useState<string | null>(null);
  const [expedienteContextId, setExpedienteContextId] = useState<string | null>(null);
  const [installationTicketId, setInstallationTicketId] = useState<string | null>(null);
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
  const [isPendingContextSaving, setIsPendingContextSaving] = useState(false);
  const [isPendingScheduling, setIsPendingScheduling] = useState(false);
  const [isLoadingPendingRecommendations, setIsLoadingPendingRecommendations] = useState(false);
  const [pendingRecommendationError, setPendingRecommendationError] = useState<string | null>(null);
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

  const loadSequenceRef = useRef(0);
  // Conteos del encabezado (§3 H): se recargan con Actualizar y tras agendar, confirmar
  // borrador o devolver a pendientes; no al cambiar de vista, fecha o filtro.
  const [pendingCountsRefreshKey, setPendingCountsRefreshKey] = useState(0);
  const hasLoadedDataRef = useRef(false);
  const handledCreateQueryRef = useRef<string | null>(null);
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
  const agendaPath = '/dashboard/scheduling/agenda';
  const currentQuery = searchParams.toString();
  const isOwnWorkOnly = !canDispatchRead;
  const pendingCounts = useSchedulingPendingCounts(
    isAgendaSurface && !authLoading && Boolean(user) && canView && canDispatchRead,
    pendingCountsRefreshKey,
  );
  const hasAgendaQueryContext =
    searchParams.get('open') === 'create' ||
    Boolean(readPendingVisitSchedulingHandoff(searchParams));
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
  // Etiquetas para precargar el responsable del wizard (del catálogo de
  // técnicos ya cargado por la agenda; CA-08: no es un directorio nuevo).
  const schedulingResponsibleLabelById = useMemo(
    () =>
      new Map(
        technicians.map((technician) => [technician.id, getTechnicianDisplayName(technician)]),
      ),
    [technicians],
  );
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
  const showsClosures = filters.view !== 'list' || !isDesktop;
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
  const hasPendingCreateQueryContext =
    searchParams.get('open') === 'create' && Boolean(searchParams.get('expedienteId'));
  const selectedPendingRecommendation =
    pendingVisitRecommendations.find(
      (recommendation) =>
        `${recommendation.technicianId}::${recommendation.scheduledStartAt}` ===
        selectedPendingRecommendationId,
    ) ?? null;

  const clearCreateContext = useCallback(() => {
    setCreateInitialValues(undefined);
    setCreateContextLabel(null);
    setExpedienteContextId(null);
    setInstallationTicketId(null);
    setCreateError(null);
    createAttemptRef.current = null;
  }, []);

  const clearQuickCreateContext = useCallback(() => {
    setQuickCreateInitialValues(null);
    setQuickCreateError(null);
    quickCreateAttemptRef.current = null;
  }, []);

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

  const clearCreateQueryParams = useCallback(() => {
    if (!pathname) {
      return;
    }

    const nextParams = new URLSearchParams(searchParams.toString());
    nextParams.delete('open');
    nextParams.delete('type');
    nextParams.delete('expedienteId');

    const nextQuery = nextParams.toString();
    router.replace(nextQuery ? `${pathname}?${nextQuery}` : pathname);
  }, [pathname, router, searchParams]);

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

  const hydrateCreateFromExpediente = useCallback(
    async (expedienteId: string, options?: { clearQueryOnFinish?: boolean }) => {
      try {
        const response = await crmApi.getExpediente(expedienteId);
        const canSchedule = canScheduleInstallation({
          status: response.data.status,
          overallProgress:
            response.completeness?.overall ??
            response.data.completenessOverall ??
            response.data.pipelineProgress ??
            0,
          canTransition:
            response.completeness?.installationReadiness?.canTransition ??
            response.installationReadiness?.canTransition ??
            false,
        });

        if (!canSchedule) {
          setLinkMessage(
            `El expediente aún no está habilitado para agendar instalación. Debe estar en Listo para instalación y alcanzar al menos el ${INSTALLATION_SCHEDULING_MIN_PROGRESS}% de avance.`,
          );
          return false;
        }

        const expedienteEventsResponse = await wfmApi.events.list({
          expedienteId: response.data.id,
          page: 1,
          limit: 100,
        });
        const existingActiveEvent = expedienteEventsResponse.data.find(
          (event) => !isScheduleEventTerminalStatus(event.status),
        );

        if (existingActiveEvent) {
          setLinkMessage(
            'Este expediente ya tiene un evento activo en Programación. Revisa el evento existente antes de crear uno nuevo.',
          );
          await loadEventDetails(existingActiveEvent.id);
          return false;
        }

        // Asegurar ticket operativo en Assurance (idempotente)
        let resolvedTicketId: string | null = null;
        try {
          const ticketResult = await assuranceApi.tickets.findOrCreateInstallation({
            expedienteId: response.data.id,
            expedienteFullName: response.data.fullName,
          });
          resolvedTicketId = ticketResult.ticket.id;
          setInstallationTicketId(ticketResult.ticket.id);
        } catch (ticketError) {
          setLinkMessage(
            `No fue posible asegurar el ticket de instalación. ${mapSchedulingError(ticketError)}`,
          );
          return false;
        }

        const baseInitialValues = buildExpedienteInitialValues(response);
        setCreateInitialValues({ ...baseInitialValues, ticketId: resolvedTicketId ?? '' });
        setCreateContextLabel(`Agendando instalación para ${response.data.fullName}.`);
        setExpedienteContextId(response.data.id);
        setCreateError(null);
        setIsCreateOpen(true);
        return true;
      } catch (prefillError) {
        setLinkMessage(mapSchedulingError(prefillError));
        return false;
      } finally {
        if (options?.clearQueryOnFinish) {
          clearCreateQueryParams();
        }
      }
    },
    [clearCreateQueryParams],
  );

  const loadEventDetails = useCallback(
    async (eventId: string, options?: { fromLink?: boolean }) => {
      setSelectedEventId(eventId);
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
        return enrichedEvent;
      } catch (detailError) {
        if (options?.fromLink && detailError instanceof ApiError && detailError.status === 404) {
          // Inexistente o ajeno: la API no los distingue y la agenda tampoco (CA-9).
          setSelectedEventId(null);
          setSelectedEvent(null);
          setSelectedExecutionOrder(null);
          setIsDrawerOpen(false);
          setEventLinkNotice('El evento del enlace no está disponible. Se muestra la agenda.');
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
    [],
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

      const range = toApiDateRange(filters, timeZone);
      const eventParams = {
        from: range.from,
        to: range.to,
        ...(filters.technicianId ? { assignedUserId: filters.technicianId } : {}),
        ...(filters.type ? { type: filters.type } : {}),
        ...(filters.status ? { status: filters.status } : {}),
      };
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

      if (eventsResult.status === 'rejected') {
        setError(mapSchedulingError(eventsResult.reason));
        setIsLoading(false);
        return;
      }

      const warnings: string[] = [];
      const resolvedEvents = eventsResult.value.data;
      const resolvedTechnicians =
        techniciansResult.status === 'fulfilled' ? techniciansResult.value : null;
      const resolvedPendingVisitResponse =
        pendingVisitResult.status === 'fulfilled' ? (pendingVisitResult.value ?? null) : null;
      const demoState =
        resolvedTechnicians &&
        shouldUseSchedulingDemoState({
          surface,
          filters,
          events: resolvedEvents,
          technicians: resolvedTechnicians,
          pendingVisitResponse: resolvedPendingVisitResponse,
        })
          ? buildSchedulingDemoState(filters, timeZone)
          : null;

      setIsDemoMode(!!demoState);
      setEvents(demoState?.events ?? resolvedEvents);

      if (summaryResult.status === 'fulfilled') {
        setSummary(summaryResult.value ?? null);
      } else {
        warnings.push(
          'No fue posible actualizar el resumen de operaciones de campo. Se mantiene la última versión disponible.',
        );
      }

      if (techniciansResult.status === 'fulfilled') {
        setTechnicians(
          Array.isArray(demoState?.technicians)
            ? demoState.technicians
            : Array.isArray(techniciansResult.value)
              ? techniciansResult.value
              : [],
        );
      } else {
        warnings.push(
          'No fue posible actualizar el directorio de responsables. Se mantiene la última versión disponible.',
        );
      }

      if (workOrdersResult.status === 'fulfilled') {
        setWorkOrders(workOrdersResult.value.data);
      } else {
        warnings.push(
          'No fue posible actualizar la lista de órdenes de trabajo. Se mantiene la última versión disponible.',
        );
      }

      if (pendingVisitResult.status === 'fulfilled') {
        setPendingVisitResponse(
          demoState?.pendingVisitResponse ?? pendingVisitResult.value ?? null,
        );
      } else {
        warnings.push(
          'No fue posible actualizar las decisiones pendientes. Se mantiene la última versión disponible.',
        );
      }

      if (demoState) {
        warnings.push(demoState.infoMessage);
      }

      setInfoMessage(warnings.length > 0 ? warnings.join(' ') : null);
      setHasLoadedOnce(true);
      setReadAt(new Date());
      setIsLoading(false);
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

  const finalizeTaskSchedulingCreate = useCallback(
    async (
      values: CreateTaskSchedulingValues,
      setErrorMessage: (message: string | null) => void,
      attemptRef: { current: TaskSubmitAttempt | null },
    ) => {
      setErrorMessage(null);

      const result = await submitTaskWithAttempt(attemptRef, {
        values,
        timeZone,
        sourceContext: expedienteContextId ? TaskOriginContext.CRM : TaskOriginContext.MANUAL,
        linkedTicketId: installationTicketId,
        linkedExpedienteId: expedienteContextId,
      });

      let feedbackMessage = buildOrchestrationFeedback(result);
      let transitionWarning: string | null = null;

      if (installationTicketId && result.event?.workOrderId) {
        try {
          await assuranceApi.tickets.linkWorkOrder(installationTicketId, {
            workOrderId: result.event.workOrderId,
          });
        } catch (linkWoError) {
          console.warn(
            'No fue posible vincular la orden de trabajo al ticket de instalación:',
            linkWoError,
          );
        }
      }

      if (expedienteContextId && result.event) {
        if (installationTicketId) {
          try {
            await crmApi.linkInstallationOperationalRefs(expedienteContextId, {
              ticketId: installationTicketId,
              workOrderId: result.event.workOrderId ?? '',
            });
          } catch (linkRefsError) {
            console.warn(
              'No fue posible persistir las refs operativas en el expediente:',
              linkRefsError,
            );
          }
        }

        try {
          await syncExpedienteAfterScheduleEvent({
            expedienteContextId,
            payloadExpedienteId: expedienteContextId,
            transitionExpedienteStatus: crmApi.transitionExpedienteStatus,
          });
          feedbackMessage += ' El expediente quedó marcado como instalación agendada.';
        } catch (transitionError) {
          transitionWarning = `La tarea se creó, pero no fue posible actualizar el expediente automáticamente. ${mapSchedulingError(transitionError)}`;
        }
      }

      setFeedback(feedbackMessage);
      setIsCreateOpen(false);
      setIsQuickCreateOpen(false);
      clearCreateContext();
      clearQuickCreateContext();
      await loadData();

      if (result.event) {
        await loadEventDetails(result.event.id);
      }

      if (transitionWarning) {
        setInfoMessage((current) =>
          current ? `${current} ${transitionWarning}` : transitionWarning,
        );
      }
    },
    [
      clearCreateContext,
      clearQuickCreateContext,
      expedienteContextId,
      installationTicketId,
      loadData,
      loadEventDetails,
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
    if (!linkMessage) {
      return;
    }

    const timeoutId = window.setTimeout(() => {
      setLinkMessage((current) => (current === linkMessage ? null : current));
    }, 8000);

    return () => {
      window.clearTimeout(timeoutId);
    };
  }, [linkMessage]);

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
    if (authLoading || !user || !isAgendaSurface) {
      return;
    }

    const open = searchParams.get('open');
    const type = searchParams.get('type');
    const expedienteId = searchParams.get('expedienteId');
    const queryKey = getSchedulingQueryKeyWithoutViewState(searchParams);

    if (open !== 'create') {
      return;
    }

    if (!canCreateRequest) {
      setLinkMessage('Tu acceso actual no permite crear agendamientos desde CRM en Programación.');
      clearCreateQueryParams();
      return;
    }

    if (!type && !expedienteId) {
      if (handledCreateQueryRef.current === queryKey) {
        return;
      }

      handledCreateQueryRef.current = queryKey;
      clearCreateQueryParams();
      if (!createInitialValues && !expedienteContextId) {
        clearCreateContext();
      }
      setIsCreateOpen(true);
      return;
    }

    if (type !== WfmWorkType.INSTALLATION || !expedienteId) {
      return;
    }

    if (!CRM_EXPEDIENTE_ID_PATTERN.test(expedienteId)) {
      setLinkMessage('El identificador del expediente no es válido para abrir el agendamiento.');
      clearCreateQueryParams();
      return;
    }

    if (handledCreateQueryRef.current === queryKey) {
      return;
    }

    handledCreateQueryRef.current = queryKey;

    void hydrateCreateFromExpediente(expedienteId, { clearQueryOnFinish: true });
  }, [
    authLoading,
    canCreateRequest,
    hydrateCreateFromExpediente,
    isAgendaSurface,
    searchParams,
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

  const openQuickCreateFromSlot = useCallback(
    (selection: ScheduleCalendarSlotSelection) => {
      if (!canCreateRequest) {
        return;
      }

      setQuickCreateError(null);
      setQuickCreateInitialValues({
        title: '',
        type: WfmWorkType.TECHNICAL_VISIT,
        ...(selection.assignedUserId ? { assignedUserId: selection.assignedUserId } : {}),
        recipientRefId: 'operations-area',
        scheduledDateLocal: toLocalDateValue(selection.scheduledStartAt, timeZone),
        scheduledStartTimeLocal: toLocalTimeValue(selection.scheduledStartAt, timeZone),
        durationMinutes:
          deriveDurationMinutes(selection.scheduledStartAt, selection.scheduledEndAt) || 60,
      } as ScheduleEventFormInitialValues);
      setIsQuickCreateOpen(true);
    },
    [canCreateRequest, timeZone],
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
      setEventLinkNotice('El evento del enlace no está disponible. Se muestra la agenda.');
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
        onOpenConfirm={() => setIsPendingConfirmOpen(true)}
        onClose={clearPendingVisitSelection}
      />
    );
  };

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

  const openCreateDialog = () => {
    if (hasPendingCreateQueryContext && !createInitialValues) {
      const pendingExpedienteId = searchParams.get('expedienteId');

      if (pendingExpedienteId) {
        void hydrateCreateFromExpediente(pendingExpedienteId, {
          clearQueryOnFinish: true,
        });
        return;
      }
    }

    if (!createInitialValues && !expedienteContextId && !hasPendingCreateQueryContext) {
      clearCreateContext();
    }
    setIsCreateOpen(true);
  };
  const agendaEventCount = events.length;
  const isInitialLoad = isLoading && !hasLoadedOnce;
  const loadErrorAlert =
    error && events.length === 0 && !isLoading ? (
      <Alert
        variant="error"
        icon={<AlertTriangle />}
        live="polite"
        action={
          <Button type="button" variant="secondary" onClick={() => void loadData()}>
            Reintentar carga
          </Button>
        }
      >
        <AlertTitle>No fue posible cargar la programación</AlertTitle>
        <AlertDescription>{error}</AlertDescription>
      </Alert>
    ) : null;

  return (
    <div className={isAgendaSurface ? 'space-y-4' : 'space-y-6'}>
      {isAgendaSurface ? (
        <PageHeader
          title={pageTitle}
          description={
            <span className="tabular-nums">
              {formatSchedulingRangeLabel(filters, timeZone)} · {agendaEventCount}{' '}
              {agendaEventCount === 1 ? 'evento' : 'eventos'} ·{' '}
              <AgendaZoneLabel day={filters.fromDate} />
            </span>
          }
          actions={
            <>
              <PendingShortcutLinks counts={pendingCounts} />
              {canCreateRequest ? (
                <Button
                  type="button"
                  onClick={openCreateDialog}
                  aria-label="Nueva solicitud manual"
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  Nueva solicitud
                </Button>
              ) : null}
            </>
          }
        />
      ) : loadErrorAlert ? (
        <PageHeader
          title={pageTitle}
          description={pageSubtitle}
          actions={<Badge variant="primary">{formatWfmDayLabel(new Date(), timeZone)}</Badge>}
        />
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
          <AlertTitle>Evento no disponible</AlertTitle>
          <AlertDescription>{eventLinkNotice}</AlertDescription>
        </Alert>
      ) : null}
      {(linkMessage || infoMessage || closuresFailed) && (
        <Alert variant="neutral" icon={<Info />} live="polite">
          <AlertTitle>Cobertura parcial</AlertTitle>
          <AlertDescription>
            {[linkMessage, infoMessage, closuresFailed ? CLOSURES_FAILED_MESSAGE : null]
              .filter(Boolean)
              .join(' ')}
          </AlertDescription>
        </Alert>
      )}

      {isDashboardSurface ? (
        (loadErrorAlert ?? (
          <SchedulingDashboard
            title={pageTitle}
            summary={summary}
            events={events}
            techniciansById={techniciansById}
            selectedDayKey={calendarDays[0]?.key ?? filters.fromDate}
            state={isInitialLoad ? 'loading' : 'ready'}
            readAt={readAt}
            onSelectEvent={(event) => void loadEventDetails(event.id)}
          />
        ))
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
                  {filters.view === 'list' && isDesktop ? (
                    <ScheduleList
                      events={events}
                      techniciansById={techniciansById}
                      rangeLabel={formatSchedulingRangeLabel(filters, timeZone)}
                      onSelectEvent={(event) => void loadEventDetails(event.id)}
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
                      onCreateEventSlot={canCreateRequest ? openQuickCreateFromSlot : undefined}
                      onPendingVisitDrop={canManageRequests ? handlePendingVisitDrop : undefined}
                      onDailyDraftChange={canManageRequests ? handleDailyDraftChange : undefined}
                      onDailyDraftConfirm={
                        canManageRequests ? () => void handleDailyDraftConfirm() : undefined
                      }
                      onDailyDraftDiscard={canManageRequests ? handleDailyDraftDiscard : undefined}
                      onOpenDay={openAgendaDay}
                      onCreateRequest={canCreateRequest ? openCreateDialog : undefined}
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
        onOpenChange={setIsPendingConfirmOpen}
        onCreateWorkOrderChange={setPendingScheduleCreateWorkOrder}
        onWorkOrderNotesChange={setPendingScheduleWorkOrderNotes}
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
            setPendingRecommendationError(mapSchedulingError(pendingError));
          } finally {
            setIsPendingScheduling(false);
          }
        }}
      />

      <CreateTaskSchedulingDialog
        open={isCreateOpen}
        contextTitle={createContextLabel ?? 'Solicitud manual de visita'}
        initialValues={createInitialValues ?? null}
        technicians={technicians}
        internalAreaOptions={INTERNAL_AREA_OPTIONS}
        responsibleLabelById={schedulingResponsibleLabelById}
        error={createError}
        isSubmitting={isCreateSubmitting}
        onOpenChange={(open) => {
          setIsCreateOpen(open);
          if (!open) {
            clearCreateContext();
          }
        }}
        onSubmit={async (values) => {
          setIsCreateSubmitting(true);
          try {
            await finalizeTaskSchedulingCreate(values, setCreateError, createAttemptRef);
          } catch (createTaskError) {
            setCreateError(mapSchedulingError(createTaskError));
          } finally {
            setIsCreateSubmitting(false);
          }
        }}
      />

      <SchedulingQuickCreateDialog
        open={isQuickCreateOpen}
        initialValues={quickCreateInitialValues}
        technicians={visibleTechnicians}
        internalAreaOptions={INTERNAL_AREA_OPTIONS}
        responsibleLabelById={schedulingResponsibleLabelById}
        error={quickCreateError}
        isSubmitting={isQuickCreateSubmitting}
        onOpenChange={(open) => {
          setIsQuickCreateOpen(open);
          if (!open) {
            clearQuickCreateContext();
          }
        }}
        onSubmit={async (values) => {
          setIsQuickCreateSubmitting(true);
          try {
            await finalizeTaskSchedulingCreate(values, setQuickCreateError, quickCreateAttemptRef);
          } catch (createTaskError) {
            setQuickCreateError(mapSchedulingError(createTaskError));
          } finally {
            setIsQuickCreateSubmitting(false);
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
            await wfmApi.events.moveToPending(selectedEventId, reason ? { reason } : undefined);
            setFeedback(
              'El evento volvió a pendientes para reprocesar su nueva ventana de atención.',
            );
            setShouldRestoreDrawerAfterPendingMove(false);
            setIsMoveToPendingOpen(false);
            setSelectedEventId(null);
            setSelectedEvent(null);
            setSelectedExecutionOrder(null);
            await loadData();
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
