'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { AlertTriangle, CheckCircle2, ClipboardList } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle, SkeletonBlock, PageHeader } from '@iwana/ui';
import {
  AccessPermissionKey,
  formatFullName,
  WorkOrderPriority,
  WorkOrderSourceContext,
  WfmWorkType,
} from '@iwana/shared';
import {
  ApiError,
  assuranceApi,
  crmApi,
  type EligibleAssignee,
  type ListWfmVisitRequestsResponse,
  type UpdateWfmVisitRequestContextDto,
  type VisitAttemptDecision,
  type WfmVisitRequest,
  type WfmVisitRequestFilterOptionsResponse,
  type WfmScheduleRecommendation,
  wfmApi,
} from '@/lib/api-client';
import { usePermissions } from '@/components/access-control/permissions-context';
import { useAuth } from '@/components/auth/AuthProvider';
import { useSessionUser } from '@/components/auth/use-session-user';
import {
  INSTALLATION_SCHEDULING_MIN_PROGRESS,
  canScheduleInstallation,
} from '@/components/crm/expedientes/expediente-scheduling';
import {
  buildDefaultPendingVisitFilters,
  formatVisitRequestLocationLabel,
  hydrateMissingVisitRequestContext,
  hydratePendingVisitFiltersFromSearchParams,
  OPEN_VISIT_REQUEST_FILTER,
  requiresAttemptDecision,
  type PendingVisitFilters,
  getVisitRequestTitle,
} from './pending-visits-ui';
import {
  filterRecommendationCandidateUsers,
  formatSchedulingExpedienteLabel,
  getWfmWorkTypeLabel,
  isScheduleEventTerminalStatus,
  parseOptionalCoordinate,
} from './scheduling-ui';
import { FreshOnNavigation } from '@/components/shared/FreshOnNavigation';
import { CRM_VISIT_REQUEST_ORIGIN_LABEL } from './visit-request-origin-orchestration';
import { PendingVisitRequestInbox } from './PendingVisitRequestInbox';
import { PendingVisitRequestDetailPanel } from './PendingVisitRequestDetailPanel';
import { buildPendingVisitSchedulingHref } from './pending-visit-scheduling-handoff';
import { toLocalDateValue, toManualSchedulePayload } from './schedule-event-time';
import { AgendaZoneGate, useAgendaTimeZone } from './agenda-zone';
import { VisitRequestRecommendationPanel } from './VisitRequestRecommendationPanel';
import type { VisitRecommendationDraft } from './VisitRequestRecommendationPanel';
import { ScheduleVisitRequestConfirmDialog } from './ScheduleVisitRequestConfirmDialog';
import type { ScheduleCollisionInfo } from './ScheduleVisitRequestConfirmDialog';
import { ExhaustedAttemptsDecisionDialog } from './ExhaustedAttemptsDecisionDialog';
import { scheduleVisitRequestWithFollowUp } from './scheduling-visit-request-sync';
import type { MatrixManualScheduleDraft } from './matrix-scheduling-selection';

const CRM_EXPEDIENTE_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function toOptionalUuid(value: string | null | undefined): string | undefined {
  if (!value) {
    return undefined;
  }

  return CRM_EXPEDIENTE_ID_PATTERN.test(value) ? value : undefined;
}

function toOptionalTrimmedText(value: string | null | undefined): string | undefined {
  const normalized = value?.trim();
  return normalized ? normalized : undefined;
}

const ACCESS_DENIED_MESSAGE = 'Tu acceso actual no permite esta acción en la bandeja de visitas.';

function mapPendingVisitError(error: unknown): string {
  if (error instanceof Error && error.message === ACCESS_DENIED_MESSAGE) return error.message;
  if (error instanceof ApiError) {
    if (error.status === 401) return 'Tu sesión expiró. Inicia sesión nuevamente para continuar.';
    if (error.status === 403) return 'Tu acceso actual no puede usar la bandeja global de visitas.';
    if (error.status === 404) return 'La solicitud ya no está disponible.';
    return error.message;
  }

  return 'No fue posible completar la operación. Intenta de nuevo.';
}

/** Guardar el contexto: 403 y 400 de la sede de la solicitud (ADR-120 D2, B-06/B-07). */
function mapSaveContextError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 403) {
      // La API nombra la sede en su mensaje solo cuando el rechazo es de alcance de sede.
      return /sede/i.test(error.message)
        ? 'Tu perfil no cubre la sede actual de esta solicitud o la sede elegida. Pide a un administrador ampliar tu alcance o coordina con Operaciones.'
        : 'Tu acceso actual no permite guardar cambios en esta solicitud.';
    }
    if (error.status === 400 && /sede/i.test(error.message)) {
      return 'La sede elegida no existe o está inactiva. Elige una sede activa e intenta de nuevo.';
    }
  }
  return mapPendingVisitError(error);
}

function buildCrmVisitRequestDraft(
  response: Awaited<ReturnType<typeof crmApi.getExpediente>>,
  ticketId: string,
) {
  const expedienteLabel = formatSchedulingExpedienteLabel(response.data.id);
  const operationalNotes = [response.data.specialAccessNotes, response.data.technicalObservations]
    .filter((value): value is string => Boolean(value?.trim()))
    .join(' | ')
    .slice(0, 500);

  return {
    originContext: WorkOrderSourceContext.CRM,
    originRef: response.data.id,
    originLabel: CRM_VISIT_REQUEST_ORIGIN_LABEL,
    workType: WfmWorkType.INSTALLATION,
    priority: WorkOrderPriority.NORMAL,
    title: getWfmWorkTypeLabel(WfmWorkType.INSTALLATION),
    description: operationalNotes || `Solicitud creada desde la oportunidad ${expedienteLabel}.`,
    address: toOptionalTrimmedText(response.data.address),
    municipality: toOptionalTrimmedText(
      formatVisitRequestLocationLabel(response.data.municipality),
    ),
    sector: toOptionalTrimmedText(formatVisitRequestLocationLabel(response.data.neighborhood)),
    latitude: parseOptionalCoordinate(response.data.latitude) ?? null,
    longitude: parseOptionalCoordinate(response.data.longitude) ?? null,
    expedienteId: response.data.id,
    subscriberId: toOptionalUuid(response.data.subscriberSummary?.id),
    ticketId: toOptionalTrimmedText(ticketId),
  };
}

function upsertVisitRequestResponse(
  current: ListWfmVisitRequestsResponse | null,
  visitRequest: WfmVisitRequest,
): ListWfmVisitRequestsResponse {
  if (!current) {
    return {
      items: [visitRequest],
      meta: {
        total: 1,
        page: 1,
        limit: 20,
        totalPages: 1,
      },
    };
  }

  const items = [
    visitRequest,
    ...current.items.filter((item) => item.id !== visitRequest.id),
  ].slice(0, current.meta.limit);
  const alreadyIncluded = current.items.some((item) => item.id === visitRequest.id);
  const total = alreadyIncluded ? current.meta.total : current.meta.total + 1;

  return {
    items,
    meta: {
      ...current.meta,
      total,
      totalPages: Math.max(1, Math.ceil(total / current.meta.limit)),
    },
  };
}

function resolveCrmExpedienteId(visitRequest: WfmVisitRequest): string | null {
  if (visitRequest.originContext !== WorkOrderSourceContext.CRM) {
    return null;
  }

  if (visitRequest.expedienteId && CRM_EXPEDIENTE_ID_PATTERN.test(visitRequest.expedienteId)) {
    return visitRequest.expedienteId;
  }

  if (visitRequest.originRef && CRM_EXPEDIENTE_ID_PATTERN.test(visitRequest.originRef)) {
    return visitRequest.originRef;
  }

  return null;
}

function resolveCrmOpportunityCode(visitRequest: WfmVisitRequest): string | null {
  if (visitRequest.originContext !== WorkOrderSourceContext.CRM) {
    return null;
  }

  const originLabel = toOptionalTrimmedText(visitRequest.originLabel);
  if (!originLabel) {
    return null;
  }

  const match = originLabel.match(/^Oportunidad\s+([A-Za-z0-9-]+)/i);
  if (!match?.[1]) {
    return null;
  }

  return match[1].toUpperCase();
}

function toExpedienteDisplayName(expediente: {
  fullName?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  companyName?: string | null;
}): string | null {
  const fullName = toOptionalTrimmedText(expediente.fullName);
  if (fullName) {
    return fullName;
  }

  const firstName = toOptionalTrimmedText(expediente.firstName);
  const lastName = toOptionalTrimmedText(expediente.lastName);
  const personName = formatFullName(firstName, lastName).trim();
  if (personName) {
    return personName;
  }

  const companyName = toOptionalTrimmedText(expediente.companyName);
  return companyName ?? null;
}

async function findExpedienteByOpportunityCode(opportunityCode: string) {
  const searchPageLimit = 50;
  const searchMaxPages = 10;

  for (let page = 1; page <= searchMaxPages; page += 1) {
    const listResponse = await crmApi.listExpedientes({
      search: opportunityCode,
      view: 'all',
      includeCompleted: true,
      page,
      limit: searchPageLimit,
    });

    const matchedExpediente = listResponse.data.find((expediente) => {
      const expedienteCode = formatSchedulingExpedienteLabel(expediente.id).toUpperCase();
      return expedienteCode === opportunityCode;
    });

    if (matchedExpediente) {
      return matchedExpediente;
    }

    if (listResponse.data.length < searchPageLimit) {
      break;
    }
  }

  const fullScanPageLimit = 200;
  const fullScanMaxPages = 30;

  for (let page = 1; page <= fullScanMaxPages; page += 1) {
    const listResponse = await crmApi.listExpedientes({
      view: 'all',
      includeCompleted: true,
      page,
      limit: fullScanPageLimit,
    });

    const matchedExpediente = listResponse.data.find((expediente) => {
      const expedienteCode = formatSchedulingExpedienteLabel(expediente.id).toUpperCase();
      return expedienteCode === opportunityCode;
    });

    if (matchedExpediente) {
      return matchedExpediente;
    }

    if (listResponse.data.length < fullScanPageLimit) {
      break;
    }
  }

  return null;
}

export function PendingVisitRequestsView() {
  return (
    <AgendaZoneGate title="Visitas pendientes">
      <FreshOnNavigation>
        <PendingVisitRequestsContent />
      </FreshOnNavigation>
    </AgendaZoneGate>
  );
}

function PendingVisitRequestsContent() {
  const timeZone = useAgendaTimeZone();
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user, isLoading: authLoading } = useAuth();
  const { hasPermission } = usePermissions();
  const [filters, setFilters] = useState<PendingVisitFilters>(() =>
    hydratePendingVisitFiltersFromSearchParams(new URLSearchParams(searchParams.toString())),
  );
  const [response, setResponse] = useState<ListWfmVisitRequestsResponse | null>(null);
  /** Selección fuera del buffer de página (no derivar con `items.find` al paginar). */
  const [selectedVisitRequest, setSelectedVisitRequest] = useState<WfmVisitRequest | null>(null);
  const [filterOptions, setFilterOptions] = useState<WfmVisitRequestFilterOptionsResponse | null>(
    null,
  );
  const [isLoadingInbox, setIsLoadingInbox] = useState(false);
  // Una marca por lectura: que fallen los filtros o los técnicos no recarga la bandeja, que
  // reescribiría el contexto sin guardar del despacho.
  const [inboxReadFailed, setInboxReadFailed] = useState(false);
  const [filterOptionsReadFailed, setFilterOptionsReadFailed] = useState(false);
  const [assigneesReadFailed, setAssigneesReadFailed] = useState(false);
  const inboxUser = useSessionUser(user, inboxReadFailed);
  const filterOptionsUser = useSessionUser(user, filterOptionsReadFailed);
  const assigneesUser = useSessionUser(user, assigneesReadFailed);
  const [isLoadingMoreInbox, setIsLoadingMoreInbox] = useState(false);
  const [isLoadingFilterOptions, setIsLoadingFilterOptions] = useState(false);
  const [isSavingContext, setIsSavingContext] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);
  const [crmCustomerNames, setCrmCustomerNames] = useState<Record<string, string>>({});
  const handledCrmBootstrapRef = useRef<string | null>(null);
  const handledSelectedVisitRequestRef = useRef<string | null>(null);
  const pinnedCrmVisitRequestRef = useRef<WfmVisitRequest | null>(null);
  const crmCustomerLookupInFlightRef = useRef<Set<string>>(new Set());
  const inboxLoadSequenceRef = useRef(0);
  const [techniciansById, setTechniciansById] = useState<Map<string, EligibleAssignee>>(new Map());
  const [recommendations, setRecommendations] = useState<WfmScheduleRecommendation[]>([]);
  const [selectedRecommendationId, setSelectedRecommendationId] = useState<string | null>(null);
  const [manualSelectionDraft, setManualSelectionDraft] =
    useState<MatrixManualScheduleDraft | null>(null);
  const [isLoadingRecommendations, setIsLoadingRecommendations] = useState(false);
  const [recommendationError, setRecommendationError] = useState<string | null>(null);
  // Por qué falló «Confirmar agendamiento»: se ve dentro del diálogo y no en el panel.
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const [isConfirmOpen, setIsConfirmOpen] = useState(false);
  const [isScheduling, setIsScheduling] = useState(false);
  const [scheduleCreateWorkOrder, setScheduleCreateWorkOrder] = useState(true);
  const [scheduleWorkOrderNotes, setScheduleWorkOrderNotes] = useState('');
  const [isDispatchDrawerOpen, setIsDispatchDrawerOpen] = useState(false);
  const [isLoadingEligibleAssignees, setIsLoadingEligibleAssignees] = useState(false);
  /** ADR-076 — colisión detectada en el diálogo de confirmación. */
  const [scheduleCollisionInfo, setScheduleCollisionInfo] = useState<ScheduleCollisionInfo | null>(
    null,
  );
  /** ADR-076 — motivo de visita adicional forzada. */
  const [scheduleAdditionalReason, setScheduleAdditionalReason] = useState('');
  /** ADR-077 E5 — diálogo de decisión al agotar 3 intentos. */
  const [isExhaustedDecisionOpen, setIsExhaustedDecisionOpen] = useState(false);
  const [exhaustedDecisionVisitRequest, setExhaustedDecisionVisitRequest] =
    useState<WfmVisitRequest | null>(null);
  const [exhaustedDecisionError, setExhaustedDecisionError] = useState<string | null>(null);
  const [isExhaustedDecisionSubmitting, setIsExhaustedDecisionSubmitting] = useState(false);
  /** Override autorizado para el próximo schedule (FORCE_RESCHEDULE). */
  const [authorizedAttemptDecision, setAuthorizedAttemptDecision] =
    useState<VisitAttemptDecision | null>(null);

  const canReadDispatch = hasPermission(AccessPermissionKey.WFM_DISPATCH_READ);
  const canAccess = canReadDispatch || hasPermission(AccessPermissionKey.WFM_VISIT_REQUESTS_READ);
  const canAccessDetailedAgenda = hasPermission(AccessPermissionKey.WFM_SCHEDULE_READ);
  // Sin `dispatch.read` solo se operan solicitudes de origen CRM abiertas por id.
  const isCrmOnlyAccess = !canReadDispatch;
  // Cada acción pide la clave de la ruta que invoca: leer por id, gestionar y personal elegible.
  const canReadById = hasPermission(AccessPermissionKey.WFM_VISIT_REQUESTS_READ);
  const canManageRequests = hasPermission(AccessPermissionKey.WFM_VISIT_REQUESTS_MANAGE);
  const canReadPlanning = hasPermission(AccessPermissionKey.WFM_PLANNING_READ);
  const selectedVisitRequestId = selectedVisitRequest?.id ?? null;
  const selectedVisitRequestCustomerName = useMemo(() => {
    if (
      !selectedVisitRequest ||
      selectedVisitRequest.originContext !== WorkOrderSourceContext.CRM
    ) {
      return null;
    }

    const backendCustomerName = toOptionalTrimmedText(selectedVisitRequest.customerDisplayName);
    if (backendCustomerName) {
      return backendCustomerName;
    }

    const selectedExpedienteId = resolveCrmExpedienteId(selectedVisitRequest);
    if (selectedExpedienteId) {
      const resolvedName = crmCustomerNames[selectedExpedienteId];
      if (resolvedName) {
        return resolvedName;
      }
    }

    const selectedOpportunityCode = resolveCrmOpportunityCode(selectedVisitRequest);
    if (selectedOpportunityCode) {
      const resolvedName = crmCustomerNames[selectedOpportunityCode];
      if (resolvedName) {
        return resolvedName;
      }
    }

    const normalizedOriginLabel = toOptionalTrimmedText(selectedVisitRequest.originLabel);
    if (normalizedOriginLabel && normalizedOriginLabel.toLowerCase().startsWith('cliente ')) {
      return normalizedOriginLabel.slice('Cliente '.length).trim();
    }

    return null;
  }, [crmCustomerNames, selectedVisitRequest]);

  const getVisitRequestById = useCallback(
    async (visitRequestId: string): Promise<WfmVisitRequest> => {
      if (!canReadById) {
        throw new Error(ACCESS_DENIED_MESSAGE);
      }

      return wfmApi.visitRequests.get(visitRequestId);
    },
    [canReadById],
  );

  function handleOpenDispatch(visitRequestId: string) {
    const fromPage = response?.items.find((item) => item.id === visitRequestId) ?? null;
    if (fromPage) {
      if (requiresAttemptDecision(fromPage) && authorizedAttemptDecision !== 'FORCE_RESCHEDULE') {
        setExhaustedDecisionVisitRequest(fromPage);
        setExhaustedDecisionError(null);
        setIsExhaustedDecisionOpen(true);
        return;
      }
      setSelectedVisitRequest(fromPage);
      resetRecommendationState();
      setIsDispatchDrawerOpen(true);
      return;
    }

    void (async () => {
      try {
        const visitRequest = await getVisitRequestById(visitRequestId);
        if (
          requiresAttemptDecision(visitRequest) &&
          authorizedAttemptDecision !== 'FORCE_RESCHEDULE'
        ) {
          setExhaustedDecisionVisitRequest(visitRequest);
          setExhaustedDecisionError(null);
          setIsExhaustedDecisionOpen(true);
          return;
        }
        setSelectedVisitRequest(visitRequest);
        resetRecommendationState();
        setIsDispatchDrawerOpen(true);
      } catch (loadError) {
        setError(mapPendingVisitError(loadError));
      }
    })();
  }

  function handleDecideExhaustedAttempts(visitRequestId: string) {
    const fromPage = response?.items.find((item) => item.id === visitRequestId) ?? null;
    if (fromPage) {
      setExhaustedDecisionVisitRequest(fromPage);
      setExhaustedDecisionError(null);
      setIsExhaustedDecisionOpen(true);
      return;
    }

    void (async () => {
      try {
        const visitRequest = await getVisitRequestById(visitRequestId);
        setExhaustedDecisionVisitRequest(visitRequest);
        setExhaustedDecisionError(null);
        setIsExhaustedDecisionOpen(true);
      } catch (loadError) {
        setError(mapPendingVisitError(loadError));
      }
    })();
  }

  async function handleExhaustedAttemptDecision(
    decision: VisitAttemptDecision,
    closeReason?: string,
  ) {
    const visitRequest = exhaustedDecisionVisitRequest;
    if (!visitRequest) {
      return;
    }

    setIsExhaustedDecisionSubmitting(true);
    setExhaustedDecisionError(null);

    try {
      if (decision === 'CLOSE_CASE') {
        if (!canManageRequests) {
          setExhaustedDecisionError(ACCESS_DENIED_MESSAGE);
          return;
        }

        const reason = closeReason?.trim();
        if (!reason) {
          setExhaustedDecisionError('Indica el motivo del cierre para continuar.');
          return;
        }
        await wfmApi.visitRequests.cancel(visitRequest.id, { cancelReason: reason });
        setFeedback(`El caso de ${getVisitRequestTitle(visitRequest)} quedó cerrado.`);
        setIsExhaustedDecisionOpen(false);
        setExhaustedDecisionVisitRequest(null);
        setAuthorizedAttemptDecision(null);
        await loadInbox();
        return;
      }

      setAuthorizedAttemptDecision('FORCE_RESCHEDULE');
      setIsExhaustedDecisionOpen(false);
      setSelectedVisitRequest(visitRequest);
      resetRecommendationState();
      setIsDispatchDrawerOpen(true);
      setFeedback(
        'Decisión registrada: puedes reagendar de todas formas. Confirma técnico y franja.',
      );
    } catch (decisionError) {
      setExhaustedDecisionError(mapPendingVisitError(decisionError));
      // 409: la solicitud ya cambió en el servidor.
      if (decisionError instanceof ApiError && decisionError.status === 409) void loadInbox();
    } finally {
      setIsExhaustedDecisionSubmitting(false);
    }
  }

  function clearCrmQueryParams() {
    if (!pathname) {
      return;
    }

    const nextParams = new URLSearchParams(searchParams.toString());
    nextParams.delete('expedienteId');
    const nextQuery = nextParams.toString();
    router.replace(nextQuery ? `${pathname}?${nextQuery}` : pathname);
  }

  const loadEligibleAssignees = useCallback(async (): Promise<Map<string, EligibleAssignee>> => {
    if (!canReadPlanning) {
      return new Map();
    }

    const response = await wfmApi.eligibleAssignees.list();
    const assignees = Array.isArray(response) ? response : [];
    const collected = new Map<string, EligibleAssignee>();

    assignees.forEach((assignee) => {
      collected.set(assignee.id, assignee);
    });

    return collected;
  }, [canReadPlanning]);

  async function refreshEligibleAssignees(): Promise<Map<string, EligibleAssignee>> {
    setIsLoadingEligibleAssignees(true);
    try {
      const collected = await loadEligibleAssignees();
      setTechniciansById(collected);
      return collected;
    } finally {
      setIsLoadingEligibleAssignees(false);
    }
  }

  async function loadInbox(
    nextFilters: PendingVisitFilters = filters,
    pinnedVisitRequest?: WfmVisitRequest,
  ): Promise<void> {
    const loadSequence = inboxLoadSequenceRef.current + 1;
    inboxLoadSequenceRef.current = loadSequence;
    const append = nextFilters.page > 1;
    if (append) {
      setIsLoadingMoreInbox(true);
    } else {
      setIsLoadingInbox(true);
    }
    setError(null);
    setInboxReadFailed(false);

    try {
      const nextResponse = await wfmApi.visitRequests.list({
        ...(nextFilters.status === OPEN_VISIT_REQUEST_FILTER
          ? { scope: 'open' as const }
          : nextFilters.status
            ? { status: nextFilters.status }
            : {}),
        ...(nextFilters.originContext ? { originContext: nextFilters.originContext } : {}),
        ...(nextFilters.priority ? { priority: nextFilters.priority } : {}),
        ...(nextFilters.municipality ? { municipality: nextFilters.municipality } : {}),
        ...(nextFilters.sector ? { sector: nextFilters.sector } : {}),
        page: nextFilters.page,
        limit: nextFilters.limit,
      });

      if (loadSequence !== inboxLoadSequenceRef.current) {
        return;
      }

      const effectivePinnedVisitRequest = pinnedVisitRequest ?? pinnedCrmVisitRequestRef.current;
      const responseIncludesPinnedVisitRequest = effectivePinnedVisitRequest
        ? nextResponse.items.some((item) => item.id === effectivePinnedVisitRequest.id)
        : false;
      const visibleResponse =
        effectivePinnedVisitRequest && !responseIncludesPinnedVisitRequest
          ? upsertVisitRequestResponse(nextResponse, effectivePinnedVisitRequest)
          : nextResponse;

      if (
        effectivePinnedVisitRequest &&
        responseIncludesPinnedVisitRequest &&
        pinnedCrmVisitRequestRef.current?.id === effectivePinnedVisitRequest.id
      ) {
        pinnedCrmVisitRequestRef.current = null;
      }

      if (append) {
        setResponse((current) => {
          if (!current) {
            return visibleResponse;
          }
          const seen = new Set(current.items.map((item) => item.id));
          const appended = visibleResponse.items.filter((item) => !seen.has(item.id));
          return {
            ...visibleResponse,
            items: [...current.items, ...appended],
          };
        });
      } else {
        setResponse(visibleResponse);
        setSelectedVisitRequest((current) => {
          if (effectivePinnedVisitRequest) {
            return effectivePinnedVisitRequest;
          }

          if (current) {
            return visibleResponse.items.find((item) => item.id === current.id) ?? current;
          }

          return visibleResponse.items[0] ?? null;
        });
      }
    } catch (loadError) {
      if (loadSequence === inboxLoadSequenceRef.current) {
        setError(mapPendingVisitError(loadError));
        setInboxReadFailed(true);
      }
    } finally {
      if (loadSequence === inboxLoadSequenceRef.current) {
        setIsLoadingInbox(false);
        setIsLoadingMoreInbox(false);
      }
    }
  }

  async function loadFilterOptions(nextMunicipality = filters.municipality): Promise<void> {
    if (isCrmOnlyAccess) {
      return;
    }

    setIsLoadingFilterOptions(true);
    setFilterOptionsReadFailed(false);
    try {
      const nextOptions = await wfmApi.visitRequests.filterOptions(
        nextMunicipality ? { municipality: nextMunicipality } : undefined,
      );
      setFilterOptions(nextOptions);
    } catch (loadError) {
      setError(mapPendingVisitError(loadError));
      setFilterOptionsReadFailed(true);
    } finally {
      setIsLoadingFilterOptions(false);
    }
  }

  async function bootstrapCrmVisitRequest(expedienteId: string): Promise<void> {
    if (!canManageRequests) {
      setInfoMessage(ACCESS_DENIED_MESSAGE);
      clearCrmQueryParams();
      return;
    }

    setError(null);
    setInfoMessage(null);
    setFeedback(null);
    resetRecommendationState();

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
        setInfoMessage(
          `La oportunidad aún no está habilitada para agendar instalación. Debe estar en Listo para instalación y alcanzar al menos el ${INSTALLATION_SCHEDULING_MIN_PROGRESS}% de avance.`,
        );
        return;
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
        setInfoMessage(
          'Esta oportunidad ya tiene una visita activa en Programación. Revisa la visita existente antes de crear una nueva solicitud.',
        );
        return;
      }

      const ticketResult = await assuranceApi.tickets.findOrCreateInstallation({
        expedienteId: response.data.id,
        expedienteFullName: response.data.fullName,
      });

      const visitRequest = await wfmApi.visitRequests.create(
        buildCrmVisitRequestDraft(response, ticketResult.ticket.id),
      );
      pinnedCrmVisitRequestRef.current = visitRequest;

      const clearedFilters = buildDefaultPendingVisitFilters();
      setFilters(clearedFilters);
      setResponse((current) => upsertVisitRequestResponse(current, visitRequest));
      setSelectedVisitRequest(visitRequest);
      setIsDispatchDrawerOpen(true);
      setFeedback(
        `La solicitud ${getVisitRequestTitle(visitRequest)} quedó abierta en la bandeja.`,
      );

      await loadInbox(clearedFilters, visitRequest);
      void loadFilterOptions();
    } catch (bootstrapError) {
      setError(mapPendingVisitError(bootstrapError));
    }
  }

  useEffect(() => {
    if (authLoading || !inboxUser || !canAccess) {
      return;
    }

    // Con solo `visit_requests.read` la API entrega las solicitudes de origen CRM (ADR-120 D2).
    void loadInbox();
  }, [authLoading, canAccess, filters, inboxUser]);

  useEffect(() => {
    if (authLoading || !filterOptionsUser || !canAccess || isCrmOnlyAccess) {
      return;
    }

    void loadFilterOptions(filters.municipality);
  }, [authLoading, canAccess, filters.municipality, filterOptionsUser]);

  useEffect(() => {
    const items = response?.items ?? [];
    const pendingExpedienteIds = items
      .map((item) => resolveCrmExpedienteId(item))
      .filter((expedienteId): expedienteId is string => Boolean(expedienteId))
      .filter(
        (expedienteId) =>
          !crmCustomerNames[expedienteId] &&
          !crmCustomerLookupInFlightRef.current.has(`id:${expedienteId}`),
      );

    const pendingOpportunityCodes = items
      .filter((item) => !resolveCrmExpedienteId(item))
      .map((item) => resolveCrmOpportunityCode(item))
      .filter((code): code is string => Boolean(code))
      .filter(
        (code) =>
          !crmCustomerNames[code] && !crmCustomerLookupInFlightRef.current.has(`code:${code}`),
      );

    if (pendingExpedienteIds.length === 0 && pendingOpportunityCodes.length === 0) {
      return;
    }

    // Sin cancelar al re-ejecutarse: la clave ya figura «en curso» y no se vuelve a pedir, así que
    // descartar la respuesta cuando otra ya cambió `crmCustomerNames` dejaba ese nombre sin resolver.
    pendingExpedienteIds.forEach((expedienteId) => {
      crmCustomerLookupInFlightRef.current.add(`id:${expedienteId}`);

      void crmApi
        .getExpediente(expedienteId)
        .then((expedienteResponse) => {
          const fullName = toExpedienteDisplayName(expedienteResponse.data);
          if (!fullName) {
            return;
          }

          const expedienteCode = formatSchedulingExpedienteLabel(
            expedienteResponse.data.id,
          ).toUpperCase();

          setCrmCustomerNames((current) => {
            if (current[expedienteId] === fullName && current[expedienteCode] === fullName) {
              return current;
            }

            return {
              ...current,
              [expedienteId]: fullName,
              [expedienteCode]: fullName,
            };
          });
        })
        .catch(() => {
          // Conservamos el fallback visual actual si no resolvemos el nombre.
        })
        .finally(() => {
          crmCustomerLookupInFlightRef.current.delete(`id:${expedienteId}`);
        });
    });

    pendingOpportunityCodes.forEach((opportunityCode) => {
      crmCustomerLookupInFlightRef.current.add(`code:${opportunityCode}`);

      void findExpedienteByOpportunityCode(opportunityCode)
        .then((matchedExpediente) => {
          if (!matchedExpediente) {
            return;
          }

          const fullName = toExpedienteDisplayName(matchedExpediente);
          if (!fullName) {
            return;
          }

          setCrmCustomerNames((current) => {
            if (
              current[opportunityCode] === fullName &&
              current[matchedExpediente.id] === fullName
            ) {
              return current;
            }

            return {
              ...current,
              [opportunityCode]: fullName,
              [matchedExpediente.id]: fullName,
            };
          });
        })
        .catch(() => {
          // Conservamos fallback visual actual si no resolvemos el código.
        })
        .finally(() => {
          crmCustomerLookupInFlightRef.current.delete(`code:${opportunityCode}`);
        });
    });
  }, [crmCustomerNames, response?.items]);

  useEffect(() => {
    if (authLoading || !user) {
      return;
    }

    const expedienteId = searchParams.get('expedienteId');
    const queryKey = searchParams.toString();

    if (!expedienteId) {
      return;
    }

    if (!canAccess) {
      setInfoMessage(
        'Tu perfil no puede abrir solicitudes desde una oportunidad en la bandeja global.',
      );
      clearCrmQueryParams();
      return;
    }

    if (!CRM_EXPEDIENTE_ID_PATTERN.test(expedienteId)) {
      setError('El identificador de la oportunidad no es válido para abrir la bandeja pendiente.');
      clearCrmQueryParams();
      return;
    }

    if (handledCrmBootstrapRef.current === queryKey) {
      return;
    }

    handledCrmBootstrapRef.current = queryKey;
    clearCrmQueryParams();
    void bootstrapCrmVisitRequest(expedienteId);
  }, [authLoading, canAccess, searchParams, user]);

  useEffect(() => {
    if (authLoading || !user || !canAccess) {
      return;
    }

    const selectedFromQuery = searchParams.get('selectedVisitRequestId');
    const queryKey = searchParams.toString();

    if (!selectedFromQuery) {
      return;
    }

    if (handledSelectedVisitRequestRef.current === queryKey) {
      return;
    }

    handledSelectedVisitRequestRef.current = queryKey;
    setIsDispatchDrawerOpen(true);

    void (async () => {
      try {
        const fromPage = response?.items.find((item) => item.id === selectedFromQuery) ?? null;
        const visitRequest = fromPage ?? (await getVisitRequestById(selectedFromQuery));
        setSelectedVisitRequest(visitRequest);
      } catch (loadError) {
        setError(mapPendingVisitError(loadError));
        setIsDispatchDrawerOpen(false);
      }
    })();

    const nextParams = new URLSearchParams(searchParams.toString());
    nextParams.delete('selectedVisitRequestId');
    const nextQuery = nextParams.toString();
    router.replace(nextQuery ? `${pathname}?${nextQuery}` : pathname, { scroll: false });
  }, [
    authLoading,
    canAccess,
    getVisitRequestById,
    pathname,
    response?.items,
    router,
    searchParams,
    user,
  ]);

  useEffect(() => {
    const visitRequest = selectedVisitRequest;
    const expedienteId = visitRequest ? resolveCrmExpedienteId(visitRequest) : null;

    if (
      !visitRequest ||
      !expedienteId ||
      (visitRequest.address?.trim() &&
        visitRequest.municipality?.trim() &&
        visitRequest.sector?.trim())
    ) {
      return;
    }

    const visitRequestId = visitRequest.id;
    let cancelled = false;

    void crmApi
      .getExpediente(expedienteId)
      .then((response) => {
        if (cancelled) {
          return;
        }

        setSelectedVisitRequest((current) =>
          current?.id === visitRequestId
            ? hydrateMissingVisitRequestContext(current, response.data)
            : current,
        );
      })
      .catch(() => {
        // Conservamos los datos de la solicitud si la oportunidad no responde.
      });

    return () => {
      cancelled = true;
    };
  }, [selectedVisitRequest]);

  useEffect(() => {
    if (authLoading || !assigneesUser || !canAccess) {
      return;
    }

    let cancelled = false;

    void (async () => {
      setIsLoadingEligibleAssignees(true);
      setAssigneesReadFailed(false);
      try {
        const collected = await loadEligibleAssignees();
        if (!cancelled) {
          setTechniciansById(collected);
        }
      } catch (loadError) {
        if (!cancelled) {
          setRecommendationError(mapPendingVisitError(loadError));
          setAssigneesReadFailed(true);
        }
      } finally {
        if (!cancelled) {
          setIsLoadingEligibleAssignees(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [assigneesUser, authLoading, canAccess, loadEligibleAssignees]);

  function resetRecommendationState() {
    setRecommendations([]);
    setSelectedRecommendationId(null);
    setManualSelectionDraft(null);
    setRecommendationError(null);
  }

  function handleCancelRecommendations() {
    setRecommendations([]);
    setSelectedRecommendationId(null);
    setRecommendationError(null);
  }

  async function handleRecommend(payload: VisitRecommendationDraft): Promise<void> {
    if (!selectedVisitRequest) {
      return;
    }

    if (!canManageRequests) {
      setRecommendationError(ACCESS_DENIED_MESSAGE);
      return;
    }

    setIsLoadingRecommendations(true);
    setRecommendationError(null);

    try {
      let assigneesById =
        techniciansById.size > 0 ? techniciansById : await refreshEligibleAssignees();

      let candidateUserIds = filterRecommendationCandidateUsers(
        Array.from(assigneesById.values()),
      ).map((technician) => technician.id);

      if (candidateUserIds.length === 0 && assigneesById.size === 0) {
        assigneesById = await refreshEligibleAssignees();
        candidateUserIds = filterRecommendationCandidateUsers(
          Array.from(assigneesById.values()),
        ).map((technician) => technician.id);
      }

      if (candidateUserIds.length === 0) {
        setRecommendations([]);
        setSelectedRecommendationId(null);
        setRecommendationError(
          assigneesById.size === 0
            ? 'No fue posible cargar personas agendables del tenant. Verifica que existan usuarios activos y vuelve a intentar.'
            : 'No hay personas activas disponibles en agenda para recomendar esta solicitud todavía. Marca al menos un técnico como recurso operativo o crea un usuario con rol técnico.',
        );
        return;
      }

      const results = await wfmApi.visitRequests.recommend(selectedVisitRequest.id, {
        durationMinutes: payload.durationMinutes,
        searchHorizonDays: payload.searchHorizonDays,
        municipality: payload.municipality ?? undefined,
        sector: payload.sector ?? undefined,
        candidateUserIds,
        maxResults: 8,
        ...(selectedVisitRequest.organizationSiteId
          ? { organizationSiteId: selectedVisitRequest.organizationSiteId }
          : {}),
      });
      setRecommendations(results);
      const first = results[0];
      setSelectedRecommendationId(
        first ? `${first.technicianId}::${first.scheduledStartAt}` : null,
      );
    } catch (err) {
      setRecommendationError(mapPendingVisitError(err));
      setRecommendations([]);
      setSelectedRecommendationId(null);
    } finally {
      setIsLoadingRecommendations(false);
    }
  }

  const selectedRecommendation = selectedVisitRequest
    ? (recommendations.find((rec) =>
        rec.technicianId && rec.scheduledStartAt
          ? `${rec.technicianId}::${rec.scheduledStartAt}` === selectedRecommendationId
          : false,
      ) ?? null)
    : null;

  const isCrmVisitRequest = selectedVisitRequest?.originContext === WorkOrderSourceContext.CRM;

  const schedulingHref = selectedVisitRequest
    ? buildPendingVisitSchedulingHref({
        source: 'pending-visits',
        visitRequestId: selectedVisitRequest.id,
        focusDate: selectedVisitRequest.requestedWindowStartAt
          ? toLocalDateValue(selectedVisitRequest.requestedWindowStartAt, timeZone)
          : null,
      })
    : null;

  if (authLoading) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Visitas pendientes"
          description="Cargando la bandeja operativa de solicitudes por despachar."
        />
        <div className="space-y-6">
          <SkeletonBlock className="h-180" />
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="space-y-6">
        <PageHeader title="Visitas pendientes" description="Error al cargar la bandeja" />
        <Alert variant="error" icon={<AlertTriangle />} live="polite">
          <AlertTitle>Módulo temporalmente no disponible</AlertTitle>
          <AlertDescription>
            No fue posible resolver la sesión del portal para cargar la bandeja de visitas
            pendientes.
          </AlertDescription>
        </Alert>
      </div>
    );
  }

  if (!canAccess) {
    return (
      <div className="space-y-6">
        <PageHeader title="Visitas pendientes" description="Acceso restringido" />
        <Alert variant="warning" icon={<AlertTriangle />} live="polite">
          <AlertTitle>Vista no autorizada</AlertTitle>
          <AlertDescription>
            Tu acceso actual no tiene acceso a la bandeja global de visitas pendientes del portal
            empresarial.
          </AlertDescription>
        </Alert>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Visitas pendientes"
        description="Revisa la bandeja, elige una solicitud y abre el despacho para calcular franjas o confirmar agenda de campo."
      />

      {isCrmOnlyAccess && (
        <Alert variant="neutral" icon={<ClipboardList />} live="polite">
          <AlertTitle>Modo comercial asistido</AlertTitle>
          <AlertDescription>
            Con tu acceso actual ves y operas solo las solicitudes abiertas desde una oportunidad;
            el resto de la bandeja y sus filtros por territorio quedan reservados para Operaciones.
          </AlertDescription>
        </Alert>
      )}

      {feedback && (
        <Alert variant="success" icon={<CheckCircle2 />} live="polite">
          <AlertTitle>Operación aplicada</AlertTitle>
          <AlertDescription>{feedback}</AlertDescription>
        </Alert>
      )}

      {infoMessage && (
        <Alert variant="neutral" icon={<ClipboardList />} live="polite">
          <AlertTitle>Seguimiento operativo</AlertTitle>
          <AlertDescription>{infoMessage}</AlertDescription>
        </Alert>
      )}

      {error && (
        <Alert variant="error" icon={<AlertTriangle />} live="polite">
          <AlertTitle>No fue posible cargar la bandeja</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      <div className="space-y-4">
        <PendingVisitRequestInbox
          filters={filters}
          response={response}
          crmCustomerNames={crmCustomerNames}
          selectedVisitRequestId={selectedVisitRequestId}
          openDispatchVisitRequestId={isDispatchDrawerOpen ? selectedVisitRequestId : null}
          filterOptions={filterOptions}
          isLoading={isLoadingInbox}
          isLoadingMore={isLoadingMoreInbox}
          isLoadingFilterOptions={isLoadingFilterOptions}
          onFiltersChange={(next) => {
            setFeedback(null);
            setFilters(next);
            const nextParams = new URLSearchParams(searchParams.toString());
            if (next.status) {
              nextParams.set('status', next.status);
            } else {
              nextParams.delete('status');
            }
            const nextQuery = nextParams.toString();
            router.replace(nextQuery ? `${pathname}?${nextQuery}` : pathname, { scroll: false });
          }}
          onLoadMore={() => {
            setFeedback(null);
            setFilters((current) => ({
              ...current,
              page: current.page + 1,
            }));
          }}
          onOpenDispatch={handleOpenDispatch}
          onDecideExhaustedAttempts={handleDecideExhaustedAttempts}
          onRefresh={() => {
            setFeedback(null);
            if (filters.page > 1) {
              setFilters({ ...filters, page: 1 });
            } else {
              void loadInbox({ ...filters, page: 1 });
            }
            void loadFilterOptions();
          }}
        />
      </div>

      {isCrmVisitRequest ? (
        <>
          <VisitRequestRecommendationPanel
            key={selectedVisitRequest?.id ?? 'empty'}
            selectedVisitRequest={selectedVisitRequest}
            customerDisplayName={selectedVisitRequestCustomerName}
            techniciansById={techniciansById}
            recommendations={recommendations}
            selectedRecommendationId={selectedRecommendationId}
            isLoadingRecommendations={isLoadingRecommendations}
            recommendationError={recommendationError}
            isSavingContext={isSavingContext}
            isLoadingEligibleAssignees={isLoadingEligibleAssignees}
            onRecommend={handleRecommend}
            onSelectRecommendation={setSelectedRecommendationId}
            onCancelRecommendations={handleCancelRecommendations}
            onManualSelectionChange={setManualSelectionDraft}
            onSaveContext={async (payload: UpdateWfmVisitRequestContextDto) => {
              if (!selectedVisitRequest) {
                return;
              }

              if (!canManageRequests) {
                setError(ACCESS_DENIED_MESSAGE);
                return;
              }

              setIsSavingContext(true);
              try {
                const updated = await wfmApi.visitRequests.updateContext(
                  selectedVisitRequest.id,
                  payload,
                );
                setSelectedVisitRequest(updated);
                setFeedback(
                  `La solicitud ${getVisitRequestTitle(updated)} actualizó su contexto operativo.`,
                );
                await loadInbox();
              } catch (saveError) {
                throw new Error(mapSaveContextError(saveError));
              } finally {
                setIsSavingContext(false);
              }
            }}
            onOpenConfirm={() => setIsConfirmOpen(true)}
            presentation="peek"
            open={isDispatchDrawerOpen}
            onClose={() => setIsDispatchDrawerOpen(false)}
            detailedAgendaHref={canAccessDetailedAgenda ? schedulingHref : null}
            detailedAgendaFallbackMessage={
              !canAccessDetailedAgenda && schedulingHref
                ? 'Tu acceso actual no incluye la agenda detallada. Si ninguna franja sirve, guarda el contexto y coordina con Operaciones para cerrar el despacho.'
                : null
            }
          />
        </>
      ) : (
        <PendingVisitRequestDetailPanel
          key={selectedVisitRequest?.id ?? 'empty'}
          selectedVisitRequest={selectedVisitRequest}
          customerDisplayName={selectedVisitRequestCustomerName}
          isSavingContext={isSavingContext}
          schedulingHref={schedulingHref}
          presentation="drawer"
          open={isDispatchDrawerOpen}
          onClose={() => setIsDispatchDrawerOpen(false)}
          onSaveContext={async (payload: UpdateWfmVisitRequestContextDto) => {
            if (!selectedVisitRequest) {
              return;
            }

            if (!canManageRequests) {
              setError(ACCESS_DENIED_MESSAGE);
              return;
            }

            setIsSavingContext(true);
            try {
              const updated = await wfmApi.visitRequests.updateContext(
                selectedVisitRequest.id,
                payload,
              );
              setSelectedVisitRequest(updated);
              setFeedback(
                `La solicitud ${getVisitRequestTitle(updated)} actualizó su contexto operativo.`,
              );
              await loadInbox();
            } catch (saveError) {
              throw new Error(mapSaveContextError(saveError));
            } finally {
              setIsSavingContext(false);
            }
          }}
        />
      )}

      <ScheduleVisitRequestConfirmDialog
        open={isConfirmOpen}
        visitRequest={selectedVisitRequest}
        recommendation={selectedRecommendation}
        manualSelectionDraft={manualSelectionDraft}
        techniciansById={techniciansById}
        isSubmitting={isScheduling}
        createWorkOrder={scheduleCreateWorkOrder}
        workOrderNotes={scheduleWorkOrderNotes}
        collisionInfo={scheduleCollisionInfo}
        additionalReason={scheduleAdditionalReason}
        error={confirmError}
        onOpenChange={(open) => {
          setConfirmError(null);
          setIsConfirmOpen(open);
        }}
        onCreateWorkOrderChange={setScheduleCreateWorkOrder}
        onWorkOrderNotesChange={setScheduleWorkOrderNotes}
        onAdditionalReasonChange={setScheduleAdditionalReason}
        onConfirm={async () => {
          if (!selectedVisitRequest) {
            return;
          }

          const manualPayload = toManualSchedulePayload(manualSelectionDraft, timeZone);

          const payload = selectedRecommendation
            ? {
                assignedUserId: selectedRecommendation.technicianId,
                scheduledStartAt: selectedRecommendation.scheduledStartAt,
                scheduledEndAt: selectedRecommendation.scheduledEndAt,
              }
            : manualSelectionDraft && manualPayload
              ? { assignedUserId: manualSelectionDraft.technicianId, ...manualPayload }
              : null;

          if (!payload) {
            return;
          }

          setConfirmError(null);
          setIsScheduling(true);
          try {
            const feedbackMessage = await scheduleVisitRequestWithFollowUp({
              visitRequest: selectedVisitRequest,
              payload,
              createWorkOrder: scheduleCreateWorkOrder,
              workOrderNotes: scheduleCreateWorkOrder
                ? scheduleWorkOrderNotes.trim() || null
                : null,
              isAdditional: scheduleCollisionInfo?.hasOriginCollision === true,
              additionalReason: scheduleCollisionInfo?.hasOriginCollision
                ? scheduleAdditionalReason.trim() || null
                : null,
              attemptDecision:
                authorizedAttemptDecision === 'FORCE_RESCHEDULE' ||
                requiresAttemptDecision(selectedVisitRequest)
                  ? 'FORCE_RESCHEDULE'
                  : null,
            });
            setFeedback(feedbackMessage);
            setIsConfirmOpen(false);
            setAuthorizedAttemptDecision(null);
            resetRecommendationState();
            await loadInbox();
          } catch (schedulingError) {
            setConfirmError(mapPendingVisitError(schedulingError));
          } finally {
            setIsScheduling(false);
          }
        }}
      />

      <ExhaustedAttemptsDecisionDialog
        open={isExhaustedDecisionOpen}
        visitRequest={exhaustedDecisionVisitRequest}
        error={exhaustedDecisionError}
        isSubmitting={isExhaustedDecisionSubmitting}
        onOpenChange={(open) => {
          setIsExhaustedDecisionOpen(open);
          if (!open) {
            setExhaustedDecisionError(null);
          }
        }}
        onConfirm={handleExhaustedAttemptDecision}
      />
    </div>
  );
}
