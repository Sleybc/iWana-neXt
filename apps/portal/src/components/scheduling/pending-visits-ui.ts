import type { BadgeProps } from '@iwana/ui';
import { VisitRequestStatus, WorkOrderPriority, WorkOrderSourceContext } from '@iwana/shared';
import type { ExpedienteRecord, WfmVisitRequest } from '@/lib/api-client';
import { formatExpedienteDisplayRef } from '@/lib/expediente-labels';
import { formatLocationLabel } from '@/components/crm/subscribers/subscriber-ui';
import { getWfmWorkTypeLabel } from './scheduling-ui';

type BadgeVariant = NonNullable<BadgeProps['variant']>;

/** ADR-077 — chip informativo de reintento para la bandeja de pendientes. */
export interface RetryChipInfo {
  label: string;
  variant: BadgeVariant;
  accessibleText: string;
}

export function getVisitRequestRetryChip(visitRequest: WfmVisitRequest): RetryChipInfo | null {
  if (visitRequest.status !== VisitRequestStatus.REQUIRES_RESCHEDULE) {
    return null;
  }

  const retryCount = visitRequest.retryCount ?? 0;

  if (retryCount >= 3) {
    return {
      label: 'Requiere decisión',
      variant: 'error',
      accessibleText:
        'Se agotaron los tres intentos. Alguien debe decidir si continúa o se cierra.',
    };
  }

  if (retryCount > 0) {
    return {
      label: `Intento ${retryCount} de 3`,
      variant: 'warning',
      accessibleText: visitRequest.lastNonRealizationCauseLabel
        ? `La visita no se pudo hacer: ${visitRequest.lastNonRealizationCauseLabel}. Es el intento ${retryCount}.`
        : `La visita no se pudo hacer. Es el intento ${retryCount}.`,
    };
  }

  // Causa de operación: no consume intento
  return {
    label: 'Por reagendar',
    variant: 'neutral',
    accessibleText: 'La visita no se hizo por una novedad de la operación.',
  };
}

/** ADR-077 — indica si se alcanzó el límite de intentos (solo causas de cliente). */
export function hasExhaustedRetries(visitRequest: WfmVisitRequest): boolean {
  return (visitRequest.retryCount ?? 0) >= 3;
}

/**
 * ADR-077 D4 / E5 — chip «Requiere decisión»: status real REQUIRES_RESCHEDULE y 3 intentos.
 * La CTA de agendar debe ceder a la de decidir (no muro silencioso).
 */
export function requiresAttemptDecision(visitRequest: WfmVisitRequest): boolean {
  return (
    visitRequest.status === VisitRequestStatus.REQUIRES_RESCHEDULE &&
    hasExhaustedRetries(visitRequest)
  );
}

/** «Por agendar»: lo que cuenta `pendingInbox.totalOpen`; se pide como `scope=open`. */
export const OPEN_VISIT_REQUEST_FILTER = 'OPEN';

export interface PendingVisitFilters {
  status: '' | typeof OPEN_VISIT_REQUEST_FILTER | VisitRequestStatus;
  originContext: '' | WorkOrderSourceContext;
  priority: '' | WorkOrderPriority;
  municipality: string;
  sector: string;
  page: number;
  limit: number;
}

export function hydrateMissingVisitRequestContext(
  visitRequest: WfmVisitRequest,
  expediente: Pick<ExpedienteRecord, 'address' | 'municipality' | 'neighborhood'>,
): WfmVisitRequest {
  const normalize = (value: string | null | undefined): string | undefined => {
    const normalized = value?.trim();
    return normalized || undefined;
  };

  const address = normalize(visitRequest.address) ?? normalize(expediente.address) ?? null;
  const municipality =
    normalize(visitRequest.municipality) ??
    normalize(formatVisitRequestLocationLabel(expediente.municipality)) ??
    null;
  const sector =
    normalize(visitRequest.sector) ??
    normalize(formatVisitRequestLocationLabel(expediente.neighborhood)) ??
    null;

  // Misma referencia si nada cambia: quien la guarda en estado y la vigila en un efecto
  // (PendingVisitRequestsView) no puede volver a consultar el expediente en bucle.
  if (
    address === visitRequest.address &&
    municipality === visitRequest.municipality &&
    sector === visitRequest.sector
  ) {
    return visitRequest;
  }

  return { ...visitRequest, address, municipality, sector };
}

const visitRequestStatusMeta: Record<
  VisitRequestStatus,
  { label: string; variant: BadgeVariant; description: string }
> = {
  [VisitRequestStatus.PENDING]: {
    label: 'Pendiente',
    variant: 'warning',
    description: 'Requiere validación operativa antes de programar.',
  },
  [VisitRequestStatus.NEEDS_CONTEXT]: {
    label: 'Falta contexto',
    variant: 'error',
    description: 'Hace falta completar dirección o municipio para recomendar.',
  },
  [VisitRequestStatus.READY_TO_SCHEDULE]: {
    label: 'Lista para agendar',
    variant: 'success',
    description: 'Ya tiene datos suficientes para elegir técnico y franja.',
  },
  [VisitRequestStatus.SCHEDULED]: {
    label: 'Agendada',
    variant: 'primary',
    description: 'La solicitud ya generó visita y orden de trabajo.',
  },
  [VisitRequestStatus.IN_EXECUTION]: {
    label: 'En ejecución',
    variant: 'info',
    description: 'La visita está siendo ejecutada por el técnico asignado.',
  },
  [VisitRequestStatus.CLOSED]: {
    label: 'Cerrada',
    variant: 'success',
    description: 'La visita fue completada y cerrada operativamente.',
  },
  [VisitRequestStatus.REQUIRES_RESCHEDULE]: {
    label: 'Requiere reagendar',
    variant: 'warning',
    description: 'La visita necesita ser reagendada por novedad operativa.',
  },
  [VisitRequestStatus.CANCELLED]: {
    label: 'Cancelada',
    variant: 'neutral',
    description: 'Se cerró sin ejecutar programación.',
  },
  [VisitRequestStatus.REJECTED]: {
    label: 'Rechazada',
    variant: 'error',
    description: 'Se descartó por decisión operativa o inconsistencia.',
  },
  [VisitRequestStatus.EXPIRED]: {
    label: 'Expirada',
    variant: 'warning',
    description: 'La ventana comprometida venció sin agenda confirmada.',
  },
};

const visitRequestOriginLabels: Record<WorkOrderSourceContext, string> = {
  [WorkOrderSourceContext.CRM]: 'Oportunidades',
  [WorkOrderSourceContext.ASSURANCE]: 'Mesa de ayuda',
  [WorkOrderSourceContext.PROVISIONING]: 'Provisionamiento',
  [WorkOrderSourceContext.TASKS]: 'Tareas',
  [WorkOrderSourceContext.MANUAL]: 'Manual',
  [WorkOrderSourceContext.MIGRATION]: 'Importación',
};

const TERMINAL_VISIT_REQUEST_STATUSES = new Set<VisitRequestStatus>([
  VisitRequestStatus.SCHEDULED,
  VisitRequestStatus.CANCELLED,
  VisitRequestStatus.REJECTED,
  VisitRequestStatus.EXPIRED,
]);

/**
 * Estados programables del rail de pendientes (contrato `scope=actionable`
 * de visit-requests). La exclusión de terminales no basta: SCHEDULED e
 * IN_EXECUTION tienen trabajo activo y no deben volver a programarse.
 */
export const ACTIONABLE_VISIT_REQUEST_STATUSES = new Set<VisitRequestStatus>([
  VisitRequestStatus.PENDING,
  VisitRequestStatus.NEEDS_CONTEXT,
  VisitRequestStatus.READY_TO_SCHEDULE,
  VisitRequestStatus.REQUIRES_RESCHEDULE,
]);

/**
 * Evento de la cita vigente. Una solicitud devuelta a pendientes conserva `scheduleEventId`
 * con la cita retirada de la agenda (ADR-076 D7): no cuenta como agendada ni se enlaza.
 */
export function getScheduledEventId(request: {
  status: VisitRequestStatus;
  scheduleEventId?: string | null;
}): string | null {
  return ACTIONABLE_VISIT_REQUEST_STATUSES.has(request.status)
    ? null
    : (request.scheduleEventId ?? null);
}

export function isTerminalVisitRequestStatus(status: VisitRequestStatus): boolean {
  return TERMINAL_VISIT_REQUEST_STATUSES.has(status);
}

export function filterActionablePendingVisitRequests(
  visitRequests: WfmVisitRequest[] | null | undefined,
): WfmVisitRequest[] {
  return (visitRequests ?? []).filter((visitRequest) =>
    ACTIONABLE_VISIT_REQUEST_STATUSES.has(visitRequest.status),
  );
}

export function buildDefaultPendingVisitFilters(): PendingVisitFilters {
  return {
    status: '',
    originContext: '',
    priority: '',
    municipality: '',
    sector: '',
    page: 1,
    limit: 20,
  };
}

const VISIT_REQUEST_STATUSES = new Set<string>(Object.values(VisitRequestStatus));

export function parseVisitRequestStatusFromSearchParams(
  params: URLSearchParams,
): PendingVisitFilters['status'] {
  const raw = params.get('status');
  if (raw === OPEN_VISIT_REQUEST_FILTER) {
    return raw;
  }
  if (!raw || !VISIT_REQUEST_STATUSES.has(raw)) {
    return '';
  }
  return raw as VisitRequestStatus;
}

/** Hidrata filtros de bandeja desde la dirección (CA-V2-05 / I-2). */
export function hydratePendingVisitFiltersFromSearchParams(
  params: URLSearchParams,
): PendingVisitFilters {
  return {
    ...buildDefaultPendingVisitFilters(),
    status: parseVisitRequestStatusFromSearchParams(params),
  };
}

export function getVisitRequestStatusLabel(status: VisitRequestStatus): string {
  return visitRequestStatusMeta[status].label;
}

export function getVisitRequestStatusVariant(status: VisitRequestStatus): BadgeVariant {
  return visitRequestStatusMeta[status].variant;
}

export function getVisitRequestStatusDescription(status: VisitRequestStatus): string {
  return visitRequestStatusMeta[status].description;
}

export function getVisitRequestOriginLabel(originContext: WorkOrderSourceContext): string {
  return visitRequestOriginLabels[originContext];
}

/** Título visible; la API lo devuelve `null` sin identidad del suscriptor (ADR-120 D2): cae al tipo de trabajo. */
export function getVisitRequestTitle(
  visitRequest: Pick<WfmVisitRequest, 'title' | 'workType'>,
): string {
  return visitRequest.title?.trim() || getWfmWorkTypeLabel(visitRequest.workType);
}

export function getVisitRequestReferenceLabel(visitRequest: WfmVisitRequest): string {
  if (visitRequest.originLabel?.trim()) {
    return visitRequest.originLabel;
  }

  if (visitRequest.originContext === WorkOrderSourceContext.CRM && visitRequest.expedienteId) {
    return formatExpedienteDisplayRef(visitRequest.expedienteId);
  }

  if (visitRequest.ticketId?.trim()) {
    return `Ticket ${visitRequest.ticketId}`;
  }

  if (visitRequest.originRef?.trim()) {
    return visitRequest.originRef;
  }

  return 'Solicitud sin referencia visible';
}

export function formatVisitRequestLocationLabel(value: string | null | undefined): string {
  return formatLocationLabel(value);
}

export function formatVisitRequestTerritory(
  municipality: string | null | undefined,
  sector: string | null | undefined,
): string {
  const municipalityLabel = formatVisitRequestLocationLabel(municipality);
  const sectorLabel = formatVisitRequestLocationLabel(sector);

  if (municipalityLabel && sectorLabel) {
    return `${municipalityLabel} · ${sectorLabel}`;
  }

  return municipalityLabel || sectorLabel || 'Municipio no definido';
}

export function getVisitRequestMissingFields(
  visitRequest: WfmVisitRequest,
  options: { addressRestricted?: boolean } = {},
): string[] {
  const missing: string[] = [];

  // Una dirección restringida por permisos no «falta»: la API no la entregó.
  if (!options.addressRestricted && !visitRequest.address?.trim()) {
    missing.push('Dirección operativa');
  }

  if (!visitRequest.municipality?.trim()) {
    missing.push('Municipio');
  }

  return missing;
}

export function getVisitRequestPresentationStatus(
  visitRequest: WfmVisitRequest,
): VisitRequestStatus {
  return visitRequest.status;
}
