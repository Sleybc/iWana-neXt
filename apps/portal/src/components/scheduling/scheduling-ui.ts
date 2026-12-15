import type { BadgeProps } from '@iwana/ui';
import {
  addCivilDays,
  formatFullName,
  PLATFORM_ONLY_ROLES,
  ScheduleEventStatus,
  TechnicianAvailabilityType,
  UserRole,
  WfmWorkType,
  WorkOrderPriority,
  WorkOrderSourceContext,
  WorkOrderStatus,
} from '@iwana/shared';
import type {
  EligibleAssignee,
  WfmDashboardSummary,
  WfmScheduleEvent,
  WfmTechnicianAvailability,
  WfmWorkOrder,
} from '@/lib/api-client';
import {
  addCivilMonths,
  dayKeyOf,
  dayRangeInstants,
  endOfCivilMonth,
  formatCivilDayLong,
  formatCivilDayMonthYear,
  formatCivilDayRange,
  formatCivilDayShort,
  formatInstantDateTime,
  formatInstantDayLong,
  formatInstantTime,
  isCivilDayKey,
  listCivilDays,
  startOfCivilMonth,
  todayKey,
  toZonedIso,
} from '@/lib/agenda-time';
import { formatExpedienteDisplayRef, formatExpedienteShortLabel } from '@/lib/expediente-labels';
import { getPortalUserRoleLabel } from '@/lib/user-labels';

export type SchedulingView = 'day' | 'week' | 'month' | 'list';

export const HIGH_DENSITY_DAY_THRESHOLD = 20;

type SchedulingViewMode = 'operational' | 'analytical';

type BadgeVariant = NonNullable<BadgeProps['variant']>;

type SelectOption<T extends string = string> = {
  value: T;
  label: string;
};

export interface SchedulingFilters {
  fromDate: string;
  toDate: string;
  technicianId: string;
  type: '' | WfmWorkType;
  status: '' | ScheduleEventStatus;
  view: SchedulingView;
}

export interface SchedulingCalendarDay {
  /** Día civil de la empresa, `YYYY-MM-DD`. */
  key: string;
  label: string;
  shortLabel: string;
  events: WfmScheduleEvent[];
}

export interface SchedulingTimelineGroup {
  technicianId: string;
  technicianName: string;
  events: WfmScheduleEvent[];
}

export function isHighDensityScheduleDay(taskCount: number): boolean {
  return taskCount >= HIGH_DENSITY_DAY_THRESHOLD;
}

export function getDefaultSchedulingView(): SchedulingView {
  return 'day';
}

export function isPrimarySchedulingView(view: SchedulingView): boolean {
  return view === 'day' || view === 'list';
}

export function getSchedulingViewHelperText(view: SchedulingView): string {
  switch (view) {
    case 'day':
      return '';
    case 'list':
      return 'Revisa todo el volumen del rango activo.';
    case 'week':
      return 'Lee capacidad, presión y huecos de la semana.';
    case 'month':
      return 'Lee carga y días críticos del mes.';
    default:
      return 'Opera la agenda del rango activo.';
  }
}

const schedulingViewMeta: Record<
  SchedulingView,
  { label: string; description: string; mode: SchedulingViewMode }
> = {
  day: {
    label: 'Día',
    description: '',
    mode: 'operational',
  },
  list: {
    label: 'Lista',
    description: 'Revisa todo el volumen del rango activo.',
    mode: 'operational',
  },
  week: {
    label: 'Semana',
    description: 'Lee capacidad, presión y huecos de la semana.',
    mode: 'analytical',
  },
  month: {
    label: 'Mes',
    description: 'Lee carga y días críticos del mes.',
    mode: 'analytical',
  },
};

const workTypeMeta: Record<
  WfmWorkType,
  { label: string; description: string; badgeVariant: BadgeVariant }
> = {
  [WfmWorkType.INSTALLATION]: {
    label: 'Instalación',
    description: 'Alta técnica y activación de servicio.',
    badgeVariant: 'primary',
  },
  [WfmWorkType.SUPPORT]: {
    label: 'Soporte',
    description: 'Atención correctiva o diagnóstico puntual.',
    badgeVariant: 'warning',
  },
  [WfmWorkType.TECHNICAL_VISIT]: {
    label: 'Visita técnica',
    description: 'Inspección, validación o visita operativa.',
    badgeVariant: 'info',
  },
  [WfmWorkType.RETIREMENT]: {
    label: 'Retiro',
    description: 'Desinstalación o recuperación de servicio.',
    badgeVariant: 'error',
  },
  [WfmWorkType.MAINTENANCE]: {
    label: 'Mantenimiento',
    description: 'Trabajo preventivo o programado.',
    badgeVariant: 'success',
  },
};

const eventStatusMeta: Record<
  ScheduleEventStatus,
  { label: string; description: string; badgeVariant: BadgeVariant }
> = {
  [ScheduleEventStatus.DRAFT]: {
    label: 'Borrador',
    description: 'Evento creado pendiente de confirmación operativa.',
    badgeVariant: 'neutral',
  },
  [ScheduleEventStatus.SCHEDULED]: {
    label: 'Programado',
    description: 'Evento confirmado y reservado en agenda.',
    badgeVariant: 'primary',
  },
  [ScheduleEventStatus.EN_ROUTE]: {
    label: 'En ruta',
    description: 'Técnico desplazándose al punto de servicio.',
    badgeVariant: 'info',
  },
  [ScheduleEventStatus.IN_PROGRESS]: {
    label: 'En progreso',
    description: 'Atención técnica en ejecución.',
    badgeVariant: 'warning',
  },
  [ScheduleEventStatus.COMPLETED]: {
    label: 'Completado',
    description: 'Trabajo finalizado correctamente.',
    badgeVariant: 'success',
  },
  [ScheduleEventStatus.CANCELLED]: {
    label: 'Cancelado',
    description: 'Evento retirado de la agenda operativa.',
    badgeVariant: 'error',
  },
  [ScheduleEventStatus.RESCHEDULED]: {
    label: 'Reagendado',
    description: 'Evento movido a una nueva franja horaria.',
    badgeVariant: 'success',
  },
  [ScheduleEventStatus.NO_SHOW]: {
    label: 'Sin atención',
    description: 'No se logró ejecutar la visita programada.',
    badgeVariant: 'error',
  },
  [ScheduleEventStatus.EXPIRED]: {
    label: 'Vencido',
    description: 'Evento que venció sin ser cerrado a tiempo.',
    badgeVariant: 'neutral',
  },
};

const workOrderStatusMeta: Record<
  WorkOrderStatus,
  { label: string; description: string; badgeVariant: BadgeVariant }
> = {
  [WorkOrderStatus.OPEN]: {
    label: 'Abierta',
    description: 'Orden operativa pendiente de toma.',
    badgeVariant: 'neutral',
  },
  [WorkOrderStatus.ASSIGNED]: {
    label: 'Asignada',
    description: 'Orden asignada al técnico responsable.',
    badgeVariant: 'primary',
  },
  [WorkOrderStatus.IN_PROGRESS]: {
    label: 'En progreso',
    description: 'Orden ejecutándose actualmente.',
    badgeVariant: 'warning',
  },
  [WorkOrderStatus.DONE]: {
    label: 'Cerrada',
    description: 'Orden completada.',
    badgeVariant: 'success',
  },
  [WorkOrderStatus.CANCELLED]: {
    label: 'Cancelada',
    description: 'Orden detenida o descartada.',
    badgeVariant: 'error',
  },
};

const workOrderPriorityMeta: Record<
  WorkOrderPriority,
  { label: string; badgeVariant: BadgeVariant }
> = {
  [WorkOrderPriority.LOW]: { label: 'Baja', badgeVariant: 'neutral' },
  [WorkOrderPriority.NORMAL]: { label: 'Normal', badgeVariant: 'info' },
  [WorkOrderPriority.HIGH]: { label: 'Alta', badgeVariant: 'warning' },
  [WorkOrderPriority.URGENT]: { label: 'Urgente', badgeVariant: 'error' },
};

const sourceContextLabels: Record<WorkOrderSourceContext, string> = {
  [WorkOrderSourceContext.CRM]: 'Oportunidades',
  [WorkOrderSourceContext.ASSURANCE]: 'Mesa de ayuda',
  [WorkOrderSourceContext.PROVISIONING]: 'Provisionamiento',
  [WorkOrderSourceContext.TASKS]: 'Tareas',
  [WorkOrderSourceContext.MANUAL]: 'Manual',
  [WorkOrderSourceContext.MIGRATION]: 'Importación',
};

const availabilityMeta: Record<
  TechnicianAvailabilityType,
  { label: string; badgeVariant: BadgeVariant }
> = {
  [TechnicianAvailabilityType.AVAILABLE]: { label: 'Disponible', badgeVariant: 'success' },
  [TechnicianAvailabilityType.BLOCKED]: { label: 'Bloqueado', badgeVariant: 'warning' },
  [TechnicianAvailabilityType.TIME_OFF]: { label: 'Fuera de turno', badgeVariant: 'error' },
};

export const SCHEDULE_EVENT_STATUS_OPTIONS: SelectOption<ScheduleEventStatus>[] = Object.entries(
  eventStatusMeta,
).map(([value, meta]) => ({ value: value as ScheduleEventStatus, label: meta.label }));

export const WFM_WORK_TYPE_OPTIONS: SelectOption<WfmWorkType>[] = Object.entries(workTypeMeta).map(
  ([value, meta]) => ({ value: value as WfmWorkType, label: meta.label }),
);

export const WORK_ORDER_STATUS_OPTIONS: SelectOption<WorkOrderStatus>[] = Object.entries(
  workOrderStatusMeta,
).map(([value, meta]) => ({ value: value as WorkOrderStatus, label: meta.label }));

export const WORK_ORDER_PRIORITY_OPTIONS: SelectOption<WorkOrderPriority>[] = Object.entries(
  workOrderPriorityMeta,
).map(([value, meta]) => ({ value: value as WorkOrderPriority, label: meta.label }));

/**
 * Orígenes que se pueden elegir al crear. `MIGRATION` solo lo asigna la importación de UISP: no es
 * una opción de entrada (su etiqueta sigue en `sourceContextLabels` para mostrar OT importadas).
 */
export const WORK_ORDER_SOURCE_CONTEXT_OPTIONS: SelectOption<WorkOrderSourceContext>[] =
  Object.entries(sourceContextLabels)
    .filter(([value]) => value !== WorkOrderSourceContext.MIGRATION)
    .map(([value, label]) => ({
      value: value as WorkOrderSourceContext,
      label,
    }));

export const TECHNICIAN_AVAILABILITY_OPTIONS: SelectOption<TechnicianAvailabilityType>[] =
  Object.entries(availabilityMeta).map(([value, meta]) => ({
    value: value as TechnicianAvailabilityType,
    label: meta.label,
  }));

export function formatWfmDateTime(
  value: string | Date | null | undefined,
  timeZone: string,
): string {
  if (!value) {
    return 'No disponible';
  }

  return formatInstantDateTime(value, timeZone);
}

export function formatWfmTime(value: string | Date | null | undefined, timeZone: string): string {
  if (!value) {
    return 'No disponible';
  }

  return formatInstantTime(value, timeZone);
}

export function formatWfmDateRange(
  start: string | Date,
  end: string | Date,
  timeZone: string,
): string {
  return `${formatWfmDateTime(start, timeZone)} · ${formatWfmTime(end, timeZone)}`;
}

/** Fecha y hora de la empresa, o «Hora no disponible» si la zona aún no llegó o falló. */
export function formatWfmDateTimeOrUnavailable(
  value: string | Date | null | undefined,
  timeZone: string | null,
): string {
  return timeZone ? formatWfmDateTime(value, timeZone) : 'Hora no disponible';
}

/** Día de la empresa en que cae el instante, p. ej. «martes, 15 de diciembre». */
export function formatWfmDayLabel(value: string | Date, timeZone: string): string {
  return formatInstantDayLong(value, timeZone);
}

export function getWfmWorkTypeLabel(type: WfmWorkType): string {
  return workTypeMeta[type].label;
}

export function getWfmWorkTypeVariant(type: WfmWorkType): BadgeVariant {
  return workTypeMeta[type].badgeVariant;
}

export function getScheduleEventStatusLabel(status: ScheduleEventStatus): string {
  return eventStatusMeta[status].label;
}

export function getScheduleEventStatusVariant(status: ScheduleEventStatus): BadgeVariant {
  return eventStatusMeta[status].badgeVariant;
}

export function getWorkOrderStatusLabel(status: WorkOrderStatus): string {
  return workOrderStatusMeta[status].label;
}

export function getWorkOrderStatusVariant(status: WorkOrderStatus): BadgeVariant {
  return workOrderStatusMeta[status].badgeVariant;
}

export function getWorkOrderPriorityLabel(priority: WorkOrderPriority): string {
  return workOrderPriorityMeta[priority].label;
}

export function getWorkOrderPriorityVariant(priority: WorkOrderPriority): BadgeVariant {
  return workOrderPriorityMeta[priority].badgeVariant;
}

export function getWorkOrderSourceContextLabel(sourceContext: WorkOrderSourceContext): string {
  return sourceContextLabels[sourceContext];
}

export function formatSchedulingExpedienteLabel(expedienteId: string | null | undefined): string {
  return formatExpedienteShortLabel(expedienteId);
}

export function getWorkOrderSourceReferenceLabel(workOrder: {
  sourceContext: WorkOrderSourceContext;
  sourceRef: string | null;
}): string {
  if (!workOrder.sourceRef) {
    return 'No disponible';
  }

  if (workOrder.sourceContext === WorkOrderSourceContext.CRM) {
    return formatSchedulingExpedienteLabel(workOrder.sourceRef);
  }

  return workOrder.sourceRef;
}

export function getSchedulingVisibleDescription(description: string | null | undefined): string {
  if (!description) {
    return 'Sin descripción operativa.';
  }

  return description
    .replace(
      /el expediente ([0-9a-f]{8}-[0-9a-f-]{27,})/gi,
      (_match, expedienteId: string) =>
        `la oportunidad ${formatSchedulingExpedienteLabel(expedienteId)}`,
    )
    .replace(/al expediente /gi, 'a la oportunidad ')
    .replace(/del expediente /gi, 'de la oportunidad ')
    .replace(/desde CRM para /gi, 'para ')
    .replace(/originado desde CRM /gi, 'originado ');
}

export function getTechnicianAvailabilityLabel(type: TechnicianAvailabilityType): string {
  return availabilityMeta[type].label;
}

export function getTechnicianAvailabilityVariant(type: TechnicianAvailabilityType): BadgeVariant {
  return availabilityMeta[type].badgeVariant;
}

export function isScheduleEventTerminalStatus(status: ScheduleEventStatus): boolean {
  return [
    ScheduleEventStatus.COMPLETED,
    ScheduleEventStatus.CANCELLED,
    ScheduleEventStatus.NO_SHOW,
    ScheduleEventStatus.EXPIRED,
  ].includes(status);
}

export function isWorkOrderTerminalStatus(status: WorkOrderStatus): boolean {
  return [WorkOrderStatus.DONE, WorkOrderStatus.CANCELLED].includes(status);
}

export function filterSchedulableUsers(users: EligibleAssignee[]): EligibleAssignee[] {
  return users
    .filter((user) => !PLATFORM_ONLY_ROLES.has(user.role ?? ''))
    .filter((user) => user.status === 'ACTIVE')
    .filter((user) => !user.deletedAt)
    .sort((left, right) =>
      getTechnicianDisplayName(left).localeCompare(getTechnicianDisplayName(right), 'es'),
    );
}

export function filterOperationalTechnicians(users: EligibleAssignee[]): EligibleAssignee[] {
  return users
    .filter(
      (user) =>
        user.isOperationalResource ||
        user.role === UserRole.TECHNICIAN ||
        user.role === UserRole.CONTRACTOR,
    )
    .filter((user) => user.status === 'ACTIVE')
    .filter((user) => !user.deletedAt)
    .sort((left, right) =>
      getTechnicianDisplayName(left).localeCompare(getTechnicianDisplayName(right), 'es'),
    );
}

export function filterRecommendationCandidateUsers(users: EligibleAssignee[]): EligibleAssignee[] {
  const operationalUsers = filterOperationalTechnicians(users);
  if (operationalUsers.length > 0) {
    return operationalUsers;
  }

  return filterSchedulableUsers(users);
}

export function getTechnicianDisplayName(
  user: Pick<EligibleAssignee, 'firstName' | 'lastName' | 'email'>,
): string {
  const fullName = formatFullName(user.firstName, user.lastName).trim();
  return fullName || user.email || 'Responsable sin nombre';
}

export function getTechnicianSubtitle(user: Pick<EligibleAssignee, 'role' | 'email'>): string {
  const role = user.role ? getPortalUserRoleLabel(user.role) : '';
  return [role, user.email].filter(Boolean).join(' · ');
}

export function buildTechnicianOptions(users: EligibleAssignee[]): SelectOption[] {
  return filterSchedulableUsers(users).map((user) => ({
    value: user.id,
    label: getTechnicianDisplayName(user),
  }));
}

export function getSchedulingViewDescription(view: SchedulingView): string {
  return schedulingViewMeta[view].description;
}

export function getSchedulingViewMode(view: SchedulingView): SchedulingViewMode {
  return schedulingViewMeta[view].mode;
}

export function isOperationalSchedulingView(view: SchedulingView): boolean {
  return getSchedulingViewMode(view) === 'operational';
}

function buildMonthRange(anchorKey: string): { fromDate: string; toDate: string } {
  return { fromDate: startOfCivilMonth(anchorKey), toDate: endOfCivilMonth(anchorKey) };
}

/** Día base del rango: `fromDate` o, sin él, «hoy» de la empresa. */
export function getSchedulingAnchorKey(
  filters: Pick<SchedulingFilters, 'fromDate'>,
  timeZone: string,
): string {
  return filters.fromDate || todayKey(timeZone);
}

export function buildSchedulingRangeForView(
  view: SchedulingView,
  anchorKey: string,
): Pick<SchedulingFilters, 'fromDate' | 'toDate'> {
  if (view === 'day' || view === 'list') {
    return { fromDate: anchorKey, toDate: anchorKey };
  }

  if (view === 'month') {
    return buildMonthRange(anchorKey);
  }

  return { fromDate: anchorKey, toDate: addCivilDays(anchorKey, 6) };
}

export function buildDefaultSchedulingFilters(
  timeZone: string,
  view: SchedulingView = 'day',
): SchedulingFilters {
  return {
    ...buildSchedulingRangeForView(view, todayKey(timeZone)),
    technicianId: '',
    type: '',
    status: '',
    view,
  };
}

const SCHEDULING_VIEWS = new Set<SchedulingView>(['day', 'week', 'month', 'list']);

export function parseSchedulingView(raw: string | null | undefined): SchedulingView | null {
  if (!raw) {
    return null;
  }
  return SCHEDULING_VIEWS.has(raw as SchedulingView) ? (raw as SchedulingView) : null;
}

/** Valida `YYYY-MM-DD` local real (rechaza 2026-02-31 y basura). */
export function parseLocalDayKey(raw: string | null | undefined): string | null {
  return isCivilDayKey(raw) ? raw : null;
}

/**
 * Hidrata filtros de agenda desde la dirección (CA-V2-05 / I-1).
 * Lee `view`, `fromDate` y `technicianId`; ignora valores inválidos.
 */
export function hydrateSchedulingFiltersFromSearchParams(
  params: URLSearchParams,
  base: SchedulingFilters,
): SchedulingFilters {
  const view = parseSchedulingView(params.get('view'));
  const fromDate = parseLocalDayKey(params.get('fromDate'));
  const technicianId = params.get('technicianId')?.trim() ?? '';
  // `type` pertenece al enlace entrante de CRM (`?open=create&type=…`); el filtro usa `workType`.
  const type = WFM_WORK_TYPE_OPTIONS.find((option) => option.value === params.get('workType'));
  const status = SCHEDULE_EVENT_STATUS_OPTIONS.find(
    (option) => option.value === params.get('status'),
  );

  let next: SchedulingFilters = { ...base };
  if (technicianId) {
    next = { ...next, technicianId };
  }
  if (type) {
    next = { ...next, type: type.value };
  }
  if (status) {
    next = { ...next, status: status.value };
  }
  if (view) {
    next = {
      ...next,
      ...buildSchedulingRangeForView(view, fromDate ?? next.fromDate),
      view,
    };
  } else if (fromDate) {
    next = {
      ...next,
      ...buildSchedulingRangeForView(next.view, fromDate),
    };
  }
  return next;
}

/** Filtro → parámetro de la dirección. `type` queda libre para el enlace entrante de CRM. */
const SCHEDULING_URL_OPTIONAL_KEYS = [
  ['technicianId', 'technicianId'],
  ['type', 'workType'],
  ['status', 'status'],
] as const;

/**
 * Escribe vista, fecha base y filtros en la dirección (spec MOD09 agenda §3 E),
 * conservando los demás parámetros (enlaces entrantes, pendientes, crear).
 */
export function buildSchedulingSearchParams(
  current: URLSearchParams,
  filters: SchedulingFilters,
): URLSearchParams {
  const next = new URLSearchParams(current);
  next.set('view', filters.view);
  next.set('fromDate', filters.fromDate);
  SCHEDULING_URL_OPTIONAL_KEYS.forEach(([field, param]) => {
    if (filters[field]) {
      next.set(param, filters[field]);
    } else {
      next.delete(param);
    }
  });
  return next;
}

/** Clave de la dirección sin el estado de la agenda: escribirlo no re-dispara enlaces entrantes. */
export function getSchedulingQueryKeyWithoutViewState(params: URLSearchParams): string {
  const next = new URLSearchParams(params);
  ['view', 'fromDate', ...SCHEDULING_URL_OPTIONAL_KEYS.map(([, param]) => param)].forEach((key) =>
    next.delete(key),
  );
  return next.toString();
}

export function buildSchedulingFiltersForViewSwitch(
  filters: SchedulingFilters,
  nextView: SchedulingView,
  timeZone: string,
): SchedulingFilters {
  if (filters.view === nextView) {
    return filters;
  }

  if (nextView === 'list') {
    if (filters.fromDate !== filters.toDate) {
      return {
        ...filters,
        ...buildSchedulingRangeForView(nextView, getSchedulingAnchorKey(filters, timeZone)),
        view: nextView,
      };
    }

    return {
      ...filters,
      view: nextView,
    };
  }

  return {
    ...filters,
    ...buildSchedulingRangeForView(nextView, getSchedulingAnchorKey(filters, timeZone)),
    view: nextView,
  };
}

export function getRecommendedSchedulingViewForDensity(
  filters: Pick<SchedulingFilters, 'fromDate' | 'toDate'>,
  taskCount: number,
): SchedulingView | null {
  if (filters.fromDate !== filters.toDate) {
    return null;
  }

  return isHighDensityScheduleDay(taskCount) ? 'list' : null;
}

export function shiftSchedulingAnchorDate(
  view: SchedulingView,
  anchorKey: string,
  direction: -1 | 1,
): string {
  if (view === 'day' || view === 'list') {
    return addCivilDays(anchorKey, direction);
  }

  if (view === 'month') {
    return addCivilMonths(anchorKey, direction);
  }

  return addCivilDays(anchorKey, direction * 7);
}

export function formatSchedulingRangeLabel(
  filters: Pick<SchedulingFilters, 'fromDate' | 'toDate' | 'view'>,
  timeZone: string,
): string {
  const fromKey = filters.fromDate || todayKey(timeZone);
  const toKey = filters.toDate || fromKey;

  if (filters.view === 'month') {
    return formatCivilDayMonthYear(fromKey);
  }

  if (filters.view === 'day' || filters.view === 'list') {
    return formatCivilDayLong(fromKey);
  }

  return `${formatCivilDayRange(fromKey)} - ${formatCivilDayRange(toKey)}`;
}

/** Instantes que la API recibe para el rango de días de la empresa. */
export function toApiDateRange(
  filters: Pick<SchedulingFilters, 'fromDate' | 'toDate'>,
  timeZone: string,
): {
  from: string;
  to: string;
} {
  const fromKey = filters.fromDate || todayKey(timeZone);
  const toSource = filters.toDate || addCivilDays(fromKey, 6);
  const range = dayRangeInstants(fromKey, toSource < fromKey ? fromKey : toSource, timeZone);

  return { from: range.from.toISOString(), to: range.to.toISOString() };
}

export function buildCalendarDays(
  events: WfmScheduleEvent[],
  filters: Pick<SchedulingFilters, 'fromDate' | 'toDate'>,
  timeZone: string,
): SchedulingCalendarDay[] {
  const fromKey = filters.fromDate || todayKey(timeZone);
  const toSource = filters.toDate || addCivilDays(fromKey, 6);
  const toKey = toSource < fromKey ? fromKey : toSource;

  const grouped = new Map<string, WfmScheduleEvent[]>();
  events
    .slice()
    .sort(
      (left, right) =>
        new Date(left.scheduledStartAt).getTime() - new Date(right.scheduledStartAt).getTime(),
    )
    .forEach((event) => {
      const key = dayKeyOf(event.scheduledStartAt, timeZone);
      const bucket = grouped.get(key) ?? [];
      bucket.push(event);
      grouped.set(key, bucket);
    });

  return listCivilDays(fromKey, toKey).map((key) => ({
    key,
    label: formatCivilDayLong(key),
    shortLabel: formatCivilDayShort(key),
    events: grouped.get(key) ?? [],
  }));
}

export function getEventsForLocalDay(
  events: WfmScheduleEvent[],
  dayKey: string,
  timeZone: string,
): WfmScheduleEvent[] {
  return events
    .filter((event) => dayKeyOf(event.scheduledStartAt, timeZone) === dayKey)
    .sort(
      (left, right) =>
        new Date(left.scheduledStartAt).getTime() - new Date(right.scheduledStartAt).getTime(),
    );
}

export function buildTimelineGroups(
  events: WfmScheduleEvent[],
  techniciansById: Map<string, EligibleAssignee>,
  dayKey: string,
  timeZone: string,
): SchedulingTimelineGroup[] {
  const grouped = new Map<string, WfmScheduleEvent[]>();

  getEventsForLocalDay(events, dayKey, timeZone).forEach((event) => {
    const bucket = grouped.get(event.assignedUserId) ?? [];
    bucket.push(event);
    grouped.set(event.assignedUserId, bucket);
  });

  return Array.from(grouped.entries())
    .map(([technicianId, technicianEvents]) => {
      const technician = techniciansById.get(technicianId);
      return {
        technicianId,
        technicianName: technician
          ? getTechnicianDisplayName(technician)
          : 'Responsable no disponible',
        events: technicianEvents,
      };
    })
    .sort((left, right) => left.technicianName.localeCompare(right.technicianName, 'es'));
}

/** `YYYY-MM-DDTHH:mm` de la pared de la empresa → instante ISO. */
export function toIsoFromDatetimeLocal(value: string, timeZone: string): string {
  const [date = '', time = ''] = value.split('T');
  const iso = toZonedIso(date, time, timeZone);
  if (!iso) throw new RangeError('La fecha y hora no son válidas.');
  return iso;
}

export function getTechnicianLoadCount(
  summary: WfmDashboardSummary | null,
  userId: string,
): number | null {
  if (!summary) {
    return null;
  }

  return summary.technicianLoad.find((item) => item.assignedUserId === userId)?.todayCount ?? 0;
}

export function getTechnicianLoadRiskLabel(
  riskLevel: WfmDashboardSummary['technicianLoad'][number]['riskLevel'],
): string {
  if (riskLevel === 'HIGH') return 'Alta';
  if (riskLevel === 'MEDIUM') return 'Media';
  return 'Baja';
}

export function getTechnicianLoadRiskVariant(
  riskLevel: WfmDashboardSummary['technicianLoad'][number]['riskLevel'],
): BadgeVariant {
  if (riskLevel === 'HIGH') return 'error';
  if (riskLevel === 'MEDIUM') return 'warning';
  return 'success';
}

export function getTechnicianLoadRiskTitle(
  riskLevel: WfmDashboardSummary['technicianLoad'][number]['riskLevel'],
): string {
  return `Saturación ${getTechnicianLoadRiskLabel(riskLevel).toLowerCase()}`;
}

export function getDashboardAlertVariant(
  severity: WfmDashboardSummary['alerts'][number]['severity'],
): BadgeVariant {
  if (severity === 'critical') return 'error';
  if (severity === 'warning') return 'warning';
  return 'info';
}

export function getDashboardAlertSeverityLabel(
  severity: WfmDashboardSummary['alerts'][number]['severity'],
): string {
  if (severity === 'critical') return 'Crítica';
  if (severity === 'warning') return 'Advertencia';
  return 'Informativa';
}

export function getActiveWorkOrdersForTechnician(
  workOrders: WfmWorkOrder[],
  userId: string,
): WfmWorkOrder[] {
  return workOrders
    .filter(
      (workOrder) =>
        workOrder.assignedUserId === userId && !isWorkOrderTerminalStatus(workOrder.status),
    )
    .sort(
      (left, right) => new Date(left.createdAt).getTime() - new Date(right.createdAt).getTime(),
    );
}

export function getAvailabilityForTechnician(
  availability: WfmTechnicianAvailability[],
  userId: string,
): WfmTechnicianAvailability[] {
  return availability
    .filter((item) => item.userId === userId)
    .sort((left, right) => new Date(left.startsAt).getTime() - new Date(right.startsAt).getTime());
}

export function parseOptionalCoordinate(
  value: number | string | null | undefined,
): number | undefined {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : undefined;
  }

  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value.trim().replace(',', '.'));
    return Number.isFinite(parsed) ? parsed : undefined;
  }

  return undefined;
}

export function hasScheduleEventCoordinates(
  event: Pick<WfmScheduleEvent, 'latitude' | 'longitude'>,
): boolean {
  const latitude = parseOptionalCoordinate(event.latitude);
  const longitude = parseOptionalCoordinate(event.longitude);
  return latitude !== undefined && longitude !== undefined;
}

export function formatScheduleEventCoordinates(
  event: Pick<WfmScheduleEvent, 'latitude' | 'longitude'>,
): string | null {
  const latitude = parseOptionalCoordinate(event.latitude);
  const longitude = parseOptionalCoordinate(event.longitude);

  if (latitude === undefined || longitude === undefined) {
    return null;
  }

  return `${latitude}, ${longitude}`;
}

export function getEventReferenceLabel(
  event: WfmScheduleEvent,
  workOrder?: WfmWorkOrder | null,
): string {
  if (event.ticketId) return `Ticket ${event.ticketId}`;
  if (event.contractId) return 'Contrato vinculado';
  if (event.subscriberId) return 'Suscriptor vinculado';
  if (event.expedienteId) return formatExpedienteDisplayRef(event.expedienteId);

  const crmExpedienteId = resolveCrmExpedienteIdFromWorkOrder(workOrder);
  if (crmExpedienteId) {
    return formatExpedienteDisplayRef(crmExpedienteId);
  }

  if (workOrder?.sourceRef?.trim()) {
    return workOrder.sourceRef;
  }

  return 'Sin referencia externa';
}

const CRM_EXPEDIENTE_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function resolveCrmExpedienteIdFromWorkOrder(workOrder?: WfmWorkOrder | null): string | null {
  if (!workOrder || workOrder.sourceContext !== WorkOrderSourceContext.CRM) {
    return null;
  }

  const sourceRef = workOrder.sourceRef?.trim();
  if (!sourceRef || !CRM_EXPEDIENTE_ID_PATTERN.test(sourceRef)) {
    return null;
  }

  return sourceRef;
}
