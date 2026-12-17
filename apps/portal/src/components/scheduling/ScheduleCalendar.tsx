'use client';

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { CalendarX2, Check, TriangleAlert, X } from 'lucide-react';
import {
  AgendaDayList,
  Badge,
  Button,
  DraftEventBlock,
  EmptyState,
  MonthGrid,
  TimeGrid,
  cn,
  formatClock,
  slicesOfDay,
  useMediaQuery,
  visibleRange,
  type CalendarEvent,
  type CalendarEventState,
  type CalendarGridPosition,
  type TimeGridSlotTarget,
} from '@iwana/ui';
import { ScheduleEventStatus } from '@iwana/shared';
import type {
  EligibleAssignee,
  WfmOperatingWindowResult,
  WfmScheduleEvent,
  WfmVisitRequest,
  WfmWorkOrder,
} from '@/lib/api-client';
import {
  civilWeekday,
  formatCivilDayLong,
  minutesOfDay,
  timeOfDay,
  todayKey,
} from '@/lib/agenda-time';
import { useAgendaTimeZone } from './agenda-zone';
import { filterActionablePendingVisitRequests } from './pending-visits-ui';
import type { SchedulingCalendarDay, SchedulingView } from './scheduling-ui';
import { getTechnicianDisplayName, getWfmWorkTypeLabel } from './scheduling-ui';
import { PendingVisitRailCard } from './PendingVisitRailCard';
import {
  DAILY_DRAFT_MIN_DURATION_MINUTES,
  DAILY_TIMELINE_SLOT_MINUTES,
  getDailyDraftValidationMessage,
  moveDailyDraftToTime,
  PENDING_VISIT_DRAG_MIME,
  buildDisplayWindowFromOperatingWindow,
  parsePendingVisitDragPayload,
  resizeDailyDraftEnd,
  resizeDailyDraftStart,
  type DailyDraftEvent,
  type DailyDisplayWindow,
  type PendingVisitDragPayload,
} from './daily-schedule-draft';
import { buildScheduleWindow, isScheduleDaySlotInPast } from './schedule-event-time';
import { keyLimit, useRescheduleGhost } from './RescheduleGhost';
import type { RescheduleProposal } from './RescheduleVisitDialog';

interface ScheduleCalendarProps {
  days: SchedulingCalendarDay[];
  technicians: EligibleAssignee[];
  techniciansById: Map<string, EligibleAssignee>;
  workOrdersById?: Map<string, WfmWorkOrder> | undefined;
  view: Exclude<SchedulingView, 'list'>;
  pendingVisitRequests?: WfmVisitRequest[] | undefined;
  selectedPendingVisitRequestId?: string | null | undefined;
  pendingAsideContent?: ReactNode;
  showPendingVisitsRail?: boolean | undefined;
  displayWindow?: DailyDisplayWindow | undefined;
  /** Ventana operativa por fecha (Día y Semana): solo el horario («fuera de horario»); los festivos vienen de `closures`. */
  operatingWindows?: Readonly<Record<string, WfmOperatingWindowResult>> | undefined;
  /** Cierres y festivos de la empresa por fecha (fecha → nombre): única fuente de Día, Semana, Mes y la lista del celular. */
  closures?: Readonly<Record<string, string>> | undefined;
  /** Persona de la sesión: su nombre se muestra aunque el directorio de responsables no se cargue. */
  currentUser?: { id: string; name: string } | null | undefined;
  /** Responsable del filtro (`null` = todos): su cambio se anuncia en la región viva. */
  selectedTechnicianName?: string | null | undefined;
  dailyDraft?: DailyDraftEvent | null | undefined;
  onSelectEvent: (event: WfmScheduleEvent) => void;
  onSelectPendingVisit?: ((visitRequestId: string) => void) | undefined;
  onOpenPendingVisitsInbox?: (() => void) | undefined;
  onCreateEventSlot?: ((selection: ScheduleCalendarSlotSelection) => void) | undefined;
  onPendingVisitDrop?: ((payload: PendingVisitDropPayload) => void) | undefined;
  onDailyDraftChange?: ((draft: DailyDraftEvent) => void) | undefined;
  onDailyDraftConfirm?: (() => void) | undefined;
  onDailyDraftDiscard?: (() => void) | undefined;
  onOpenDay?: ((dayKey: string) => void) | undefined;
  /** Acción del estado vacío del rango («Nueva visita»); sin ella el vacío no lleva acción. */
  onCreateRequest?: (() => void) | undefined;
  /** `wfm.dispatch.manage`: sin él los bloques no anuncian atajos ni se mueven con el teclado (R9). */
  canReschedule?: boolean | undefined;
  /** Enter sobre el fantasma de una visita guardada: abre «Reagendar visita» con sus valores. */
  onRescheduleEvent?: ((event: WfmScheduleEvent, proposal: RescheduleProposal) => void) | undefined;
  /** Visita con «Reagendar visita» abierto; al cerrarse, el fantasma se quita. */
  rescheduleOpenEventId?: string | null | undefined;
}

export interface PendingVisitDropPayload extends PendingVisitDragPayload {
  assignedUserId: string;
  dayKey: string;
  scheduledStartAt: string;
  scheduledEndAt: string;
}

export interface ScheduleCalendarSlotSelection {
  /** Sin responsable cuando la celda es de Semana (no tiene fila por técnico). */
  assignedUserId?: string | undefined;
  dayKey: string;
  scheduledStartAt: string;
  scheduledEndAt: string;
}

const VIEW_LABEL = { day: 'Día', week: 'Semana', month: 'Mes' } as const;

const longDate = new Intl.DateTimeFormat('es', {
  timeZone: 'UTC',
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});
const monthYear = new Intl.DateTimeFormat('es', {
  timeZone: 'UTC',
  month: 'long',
  year: 'numeric',
});
const dayMonth = new Intl.DateTimeFormat('es', { timeZone: 'UTC', day: 'numeric', month: 'long' });
const civilDate = (key: string) => new Date(`${key}T12:00:00Z`);

/** Rango real de la vista para la región viva: «miércoles 16 de diciembre de 2026» o «16 al 22 de diciembre de 2026». */
function describeRange(keys: readonly string[], today: string): string {
  const first = keys[0];
  const last = keys[keys.length - 1];
  if (!first || !last) return '';
  if (first === last) {
    return `${first === today ? 'Mostrando hoy, ' : ''}${longDate.format(civilDate(first)).replace(',', '')}`;
  }
  const sameMonth = first.slice(0, 7) === last.slice(0, 7);
  const year = last.slice(0, 4);
  const start = sameMonth ? String(Number(first.slice(8, 10))) : dayMonth.format(civilDate(first));
  const end = `${dayMonth.format(civilDate(last))} de ${year}`;
  if (keys.length > 31) return monthYear.format(civilDate(first));
  return `${start} al ${end}`;
}

const NO_CLOSURES: Readonly<Record<string, string>> = {};
const DEFAULT_SLOT_DURATION_MINUTES = 60;
const MINUTES_PER_DAY = 24 * 60;

const EVENT_STATE: Record<ScheduleEventStatus, CalendarEventState> = {
  [ScheduleEventStatus.DRAFT]: 'draft',
  [ScheduleEventStatus.SCHEDULED]: 'scheduled',
  [ScheduleEventStatus.EN_ROUTE]: 'enRoute',
  [ScheduleEventStatus.IN_PROGRESS]: 'inProgress',
  [ScheduleEventStatus.COMPLETED]: 'completed',
  [ScheduleEventStatus.CANCELLED]: 'cancelled',
  [ScheduleEventStatus.RESCHEDULED]: 'rescheduled',
  [ScheduleEventStatus.NO_SHOW]: 'noShow',
  [ScheduleEventStatus.EXPIRED]: 'overdue',
};

const UNAVAILABLE_ASSIGNEE = 'Responsable no disponible';

const nameInitials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0])
    .join('')
    .toUpperCase();

/**
 * Responsables de los eventos que el directorio cargado no trae (sin `wfm.planning.read` no se carga):
 * la persona de la sesión sale con su nombre; otra, «Responsable no disponible», numerada si hay varias.
 * Día, Semana y Mes usan esta misma resolución.
 */
function describeUnlistedAssignees(
  events: readonly WfmScheduleEvent[],
  techniciansById: Map<string, EligibleAssignee>,
  currentUser: { id: string; name: string } | null | undefined,
): Map<string, { name: string; initials: string }> {
  const result = new Map<string, { name: string; initials: string }>();
  const others: string[] = [];
  for (const { assignedUserId: id } of events) {
    if (!id || techniciansById.has(id) || result.has(id) || others.includes(id)) continue;
    if (currentUser && id === currentUser.id && currentUser.name) {
      result.set(id, { name: currentUser.name, initials: nameInitials(currentUser.name) });
    } else {
      others.push(id);
    }
  }
  others.forEach((id, index) =>
    result.set(id, {
      name: others.length > 1 ? `Responsable ${index + 1} no disponible` : UNAVAILABLE_ASSIGNEE,
      initials: '?',
    }),
  );
  return result;
}

/** Fila de la mesa diaria; las de responsables fuera de la lista visible no admiten crear ni soltar visitas. */
interface AgendaRow {
  id: string;
  name: string;
  dispatchable: boolean;
}

function toCalendarEvent(
  event: WfmScheduleEvent,
  techniciansById: Map<string, EligibleAssignee>,
  unlisted: ReadonlyMap<string, { name: string; initials: string }>,
): CalendarEvent {
  const technician = techniciansById.get(event.assignedUserId);
  const fallback = unlisted.get(event.assignedUserId);
  const name = technician ? getTechnicianDisplayName(technician) : fallback?.name;
  const initials = technician
    ? `${technician.firstName?.[0] ?? ''}${technician.lastName?.[0] ?? ''}`.toUpperCase() ||
      (name?.[0] ?? '').toUpperCase()
    : (fallback?.initials ?? '');
  return {
    id: event.id,
    title: event.title,
    start: event.scheduledStartAt,
    end: event.scheduledEndAt,
    state: EVENT_STATE[event.status],
    resourceId: event.assignedUserId,
    technician: name ? { initials, name } : undefined,
    typeLabel: getWfmWorkTypeLabel(event.type),
  };
}

/** Franja de una celda de la rejilla: la hora es la de la pared de la empresa. */
function buildSlotSelection(
  dayKey: string,
  assignedUserId: string | undefined,
  timeValue: string,
  timeZone: string,
  durationMinutes = DEFAULT_SLOT_DURATION_MINUTES,
): ScheduleCalendarSlotSelection | null {
  const window = buildScheduleWindow(dayKey, timeValue, durationMinutes, timeZone);
  if (!window) return null;

  return {
    assignedUserId,
    dayKey,
    scheduledStartAt: window.startAt.toISOString(),
    scheduledEndAt: window.endAt.toISOString(),
  };
}

function PendingVisitsRail({
  pendingVisitRequests,
  selectedPendingVisitRequestId,
  pendingAsideContent,
  onSelectPendingVisit,
  onOpenPendingVisitsInbox,
}: Pick<
  ScheduleCalendarProps,
  | 'pendingVisitRequests'
  | 'selectedPendingVisitRequestId'
  | 'pendingAsideContent'
  | 'onSelectPendingVisit'
  | 'onOpenPendingVisitsInbox'
>) {
  const shell =
    'flex h-full min-h-130 flex-col overflow-hidden rounded-2xl border border-line bg-iwana-surface-soft/45 dark:bg-dark-surface-3/50';

  if (pendingAsideContent) {
    return <aside className={shell}>{pendingAsideContent}</aside>;
  }

  const visibleVisits = filterActionablePendingVisitRequests(pendingVisitRequests).slice(0, 6);

  return (
    <aside className={shell}>
      <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
        <h3 className="text-base font-semibold text-iwana-primary dark:text-white">
          Pendientes por programar
        </h3>
        <Badge variant="neutral">{visibleVisits.length}</Badge>
      </div>

      {visibleVisits.length === 0 ? (
        <div className="grid flex-1 place-items-center">
          <EmptyState
            variant="block"
            icon={<CalendarX2 />}
            title="Sin pendientes inmediatos"
            message="Cuando entren nuevas solicitudes aparecerán aquí para despacharlas."
          />
        </div>
      ) : (
        <div className="flex-1 space-y-2 overflow-y-auto px-3 py-3">
          {visibleVisits.map((visitRequest) => (
            <PendingVisitRailCard
              key={visitRequest.id}
              visitRequest={visitRequest}
              isSelected={visitRequest.id === selectedPendingVisitRequestId}
              {...(onSelectPendingVisit
                ? { onClick: () => onSelectPendingVisit(visitRequest.id) }
                : {})}
            />
          ))}
        </div>
      )}

      <div className="border-t border-line px-4 py-4">
        <Button
          type="button"
          variant="secondary"
          className="w-full"
          onClick={onOpenPendingVisitsInbox}
        >
          Ver bandeja completa
        </Button>
      </div>
    </aside>
  );
}

interface DraftGestureHandle {
  cleanup: (() => void) | null;
  latest: {
    draft: DailyDraftEvent;
    rows: readonly AgendaRow[];
    range: { startMin: number; endMin: number };
    onChange: ((nextDraft: DailyDraftEvent) => void) | undefined;
    timeZone: string;
  };
}

type DraftGesture = 'move' | 'resize-start' | 'resize-end';

/**
 * Celda de la rejilla bajo el puntero: sus cajas son las reales, aunque el borrador las cubra.
 * `timeValue` es su inicio y `endTimeValue` su fin: estirar el final termina donde acaba la celda.
 */
function slotAtPoint(
  grid: Element,
  clientX: number,
  clientY: number,
  rangeStartMin: number,
  rows: readonly AgendaRow[],
): { technicianId: string; timeValue: string; endTimeValue: string } | null {
  for (const cell of grid.querySelectorAll<HTMLElement>('[role="gridcell"]')) {
    const box = cell.getBoundingClientRect();
    if (clientX < box.left || clientX >= box.right || clientY < box.top || clientY >= box.bottom) {
      continue;
    }
    const technician = rows[Number(cell.dataset['row'])];
    if (!technician?.dispatchable) return null;
    const slotStartMin = rangeStartMin + Number(cell.dataset['col']) * DAILY_TIMELINE_SLOT_MINUTES;
    return {
      technicianId: technician.id,
      timeValue: formatClock(slotStartMin),
      // La última celda del día termina a medianoche: `formatClock` la escribiría «00:00».
      endTimeValue:
        slotStartMin + DAILY_TIMELINE_SLOT_MINUTES >= MINUTES_PER_DAY
          ? '24:00'
          : formatClock(slotStartMin + DAILY_TIMELINE_SLOT_MINUTES),
    };
  }
  return null;
}

/**
 * Borrador de una visita nueva sobre `DraftEventBlock`: teclado (Alt + flechas) y arrastre con
 * puntero fino. El tacto no arrastra (§3.41.14): la alternativa es el panel de la solicitud.
 */
function DailyDraft({
  draft,
  rows,
  range,
  onChange,
  onConfirm,
  onDiscard,
  onAnnounce,
  gestureRef,
  gesture,
  setGesture,
}: {
  /** El gesto vive en el padre: al moverse, el borrador se remonta en otra celda y perdería sus oyentes. */
  gestureRef: MutableRefObject<DraftGestureHandle>;
  gesture: DraftGesture | null;
  setGesture: (gesture: DraftGesture | null) => void;
  draft: DailyDraftEvent;
  rows: readonly AgendaRow[];
  range: { startMin: number; endMin: number };
  onChange?: ((nextDraft: DailyDraftEvent) => void) | undefined;
  onConfirm?: (() => void) | undefined;
  onDiscard?: (() => void) | undefined;
  onAnnounce: (text: string) => void;
}) {
  const timeZone = useAgendaTimeZone();
  const messageId = useId();
  // Lo último que ve el gesto en curso, aunque este componente se haya remontado.
  gestureRef.current.latest = { draft, rows, range, onChange, timeZone };

  const startMin = minutesOfDay(draft.scheduledStartAt, timeZone);
  const endMin = minutesOfDay(draft.scheduledEndAt, timeZone);
  const isInvalid = draft.validationState !== 'valid';

  const move = (deltaMinutes: number) => {
    const nextStart = startMin + deltaMinutes;
    if (nextStart < range.startMin) return keyLimit.before(range.startMin);
    if (endMin + deltaMinutes > range.endMin) return keyLimit.after(range.endMin);
    onChange?.(
      moveDailyDraftToTime(
        draft,
        draft.dayKey,
        draft.assignedUserId,
        formatClock(nextStart),
        timeZone,
      ),
    );
    return undefined;
  };

  const changeResource = (delta: -1 | 1) => {
    const index = rows.findIndex((row) => row.id === draft.assignedUserId);
    const next = rows[index + delta];
    if (!next) {
      return delta < 0 ? keyLimit.firstResponsible : keyLimit.lastResponsible;
    }
    if (!next.dispatchable) return keyLimit.unavailableResponsible;
    onChange?.(moveDailyDraftToTime(draft, draft.dayKey, next.id, formatClock(startMin), timeZone));
    return undefined;
  };

  const resize = (deltaMinutes: number) => {
    const nextEnd = endMin + deltaMinutes;
    if (nextEnd - startMin < DAILY_DRAFT_MIN_DURATION_MINUTES) {
      return keyLimit.minDuration(DAILY_DRAFT_MIN_DURATION_MINUTES);
    }
    if (nextEnd > range.endMin) return keyLimit.extendAfter(range.endMin);
    onChange?.(resizeDailyDraftEnd(draft, formatClock(nextEnd), timeZone));
    return undefined;
  };

  const begin = (mode: DraftGesture, event: ReactPointerEvent<HTMLElement>) => {
    // El tacto no arrastra el borrador: deja el desplazamiento de la página.
    if (event.pointerType === 'touch' || !onChange) return;
    event.preventDefault();
    event.stopPropagation();
    gestureRef.current.cleanup?.();
    // La rejilla se fija al empezar: el borrador se remonta en otra celda al moverse y su ancla se desmonta.
    const grid = event.currentTarget.closest('[role="grid"]');
    if (!grid) return;

    const onMove = (moveEvent: globalThis.PointerEvent) => {
      const { draft: current, rows, range, onChange, timeZone } = gestureRef.current.latest;
      const slot = slotAtPoint(grid, moveEvent.clientX, moveEvent.clientY, range.startMin, rows);
      if (!slot) return;
      onChange?.(
        mode === 'move'
          ? moveDailyDraftToTime(
              current,
              current.dayKey,
              slot.technicianId,
              slot.timeValue,
              timeZone,
            )
          : mode === 'resize-start'
            ? resizeDailyDraftStart(current, slot.timeValue, timeZone)
            : resizeDailyDraftEnd(current, slot.endTimeValue, timeZone),
      );
    };
    const stop = () => {
      gestureRef.current.cleanup?.();
      gestureRef.current.cleanup = null;
      setGesture(null);
    };

    document.addEventListener('pointermove', onMove);
    document.addEventListener('pointerup', stop);
    document.addEventListener('pointercancel', stop);
    gestureRef.current.cleanup = () => {
      document.removeEventListener('pointermove', onMove);
      document.removeEventListener('pointerup', stop);
      document.removeEventListener('pointercancel', stop);
    };
    setGesture(mode);
  };

  const stopDraftAction = (event: { stopPropagation: () => void }) => event.stopPropagation();

  return (
    <DraftEventBlock
      title={draft.title}
      time={{
        start: timeOfDay(draft.scheduledStartAt, timeZone),
        end: timeOfDay(draft.scheduledEndAt, timeZone),
      }}
      dragging={gesture !== null}
      onMove={move}
      onChangeResource={changeResource}
      onResize={resize}
      onAnnounce={onAnnounce}
      onHandlePointerDown={(edge, event) =>
        begin(edge === 'start' ? 'resize-start' : 'resize-end', event)
      }
      onPointerDown={(event) => begin('move', event)}
      aria-describedby={isInvalid ? messageId : undefined}
      actions={
        <>
          <Button
            type="button"
            variant="primary"
            size="icon-sm"
            aria-label="Confirmar agenda"
            disabled={isInvalid || !onConfirm}
            onPointerDown={stopDraftAction}
            onClick={(event) => {
              event.stopPropagation();
              onConfirm?.();
            }}
          >
            <Check aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="icon-sm"
            aria-label="Quitar borrador"
            disabled={!onDiscard}
            onPointerDown={stopDraftAction}
            onClick={(event) => {
              event.stopPropagation();
              onDiscard?.();
            }}
          >
            <X aria-hidden="true" />
          </Button>
        </>
      }
      className={cn('pointer-fine:cursor-grab', gesture === 'move' && 'cursor-grabbing')}
    >
      {isInvalid ? (
        <span
          id={messageId}
          className="flex items-center gap-1 text-xs font-semibold text-error-700 dark:text-error-400"
        >
          <TriangleAlert aria-hidden="true" className="size-3 shrink-0" />
          <span className="truncate">{getDailyDraftValidationMessage(draft.validationState)}</span>
        </span>
      ) : null}
    </DraftEventBlock>
  );
}

const KEYBOARD_HELP =
  'Flechas para moverte entre celdas; Enter abre el evento o el día; Re Pág y Av Pág cambian el rango.';

export function ScheduleCalendar({
  days,
  technicians,
  techniciansById,
  view,
  pendingVisitRequests,
  selectedPendingVisitRequestId,
  pendingAsideContent,
  showPendingVisitsRail = true,
  displayWindow,
  operatingWindows,
  closures,
  currentUser,
  selectedTechnicianName,
  dailyDraft,
  onSelectEvent,
  onSelectPendingVisit,
  onOpenPendingVisitsInbox,
  onCreateEventSlot,
  onPendingVisitDrop,
  onDailyDraftChange,
  onDailyDraftConfirm,
  onDailyDraftDiscard,
  onOpenDay,
  onCreateRequest,
  canReschedule = false,
  onRescheduleEvent,
  rescheduleOpenEventId,
}: ScheduleCalendarProps) {
  const timeZone = useAgendaTimeZone();
  const helpId = useId();
  // Bajo `md` solo se monta la lista por día; desde `md`, solo la rejilla.
  const isDesktop = useMediaQuery('(min-width: 768px)', true);
  // El mismo criterio que habilita el arrastre y pinta el asa: puntero fino.
  const hasFinePointer = useMediaQuery('(pointer: fine)', false);
  const [activeCell, setActiveCell] = useState<CalendarGridPosition>({ row: 0, col: 0 });
  const [announcement, setAnnouncement] = useState('');
  const [gesture, setGesture] = useState<DraftGesture | null>(null);
  // Al abrir un día desde «+N» o desde un encabezado el botón se desmonta: el foco pasa a la rejilla del día.
  const sectionRef = useRef<HTMLElement>(null);
  const focusGridPending = useRef(false);
  const openDay = onOpenDay
    ? (key: string) => {
        focusGridPending.current = true;
        onOpenDay(key);
      }
    : undefined;
  useEffect(() => {
    if (view !== 'day' || !focusGridPending.current) return;
    const stop = sectionRef.current?.querySelector<HTMLElement>('[role="grid"] [tabindex="0"]');
    if (!stop) return;
    focusGridPending.current = false;
    stop.focus({ preventScroll: true });
  });
  const gestureRef = useRef<DraftGestureHandle>({ cleanup: null } as DraftGestureHandle);
  useEffect(() => () => gestureRef.current.cleanup?.(), []);

  const title =
    view === 'day' ? 'Despacho diario' : view === 'week' ? 'Capacidad semanal' : 'Mapa mensual';

  const rawEvents = useMemo(() => days.flatMap((day) => day.events), [days]);
  const eventsById = useMemo(
    () => new Map(rawEvents.map((event) => [event.id, event])),
    [rawEvents],
  );
  const unlistedAssignees = useMemo(
    () => describeUnlistedAssignees(rawEvents, techniciansById, currentUser),
    [rawEvents, techniciansById, currentUser],
  );
  const events = useMemo(
    () => rawEvents.map((event) => toCalendarEvent(event, techniciansById, unlistedAssignees)),
    [rawEvents, techniciansById, unlistedAssignees],
  );
  const openEvent = useCallback(
    (event: CalendarEvent) => {
      const source = eventsById.get(event.id);
      if (source) onSelectEvent(source);
    },
    [eventsById, onSelectEvent],
  );

  // Un mismo límite dicho dos veces seguidas debe volver a anunciarse.
  const announce = useCallback((text: string) => {
    setAnnouncement((previous) => (previous === text ? `${text}⁠` : text));
  }, []);

  // Cambio de vista, de rango o de responsable: se dice una vez, no al abrir la pantalla.
  const lastContext = useRef<{ view: string; range: string; technician: string | null } | null>(
    null,
  );
  const rangeKeys = days.map((day) => day.key);
  const rangeSignature = `${rangeKeys[0] ?? ''}|${rangeKeys[rangeKeys.length - 1] ?? ''}`;
  // Otra vista o rango cambia la forma de la rejilla: una celda activa vieja dejaría la rejilla sin parada de Tab.
  useEffect(() => {
    setActiveCell({ row: 0, col: 0 });
  }, [view, rangeSignature]);
  useEffect(() => {
    const technician = selectedTechnicianName ?? null;
    const previous = lastContext.current;
    lastContext.current = { view, range: rangeSignature, technician };
    if (!previous || days.length === 0) return;
    const range = describeRange(
      days.map((day) => day.key),
      todayKey(timeZone),
    );
    const parts: string[] = [];
    if (previous.view !== view) parts.push(`Vista ${VIEW_LABEL[view]}. ${range}.`);
    else if (previous.range !== rangeSignature) parts.push(`${range}.`);
    if (previous.technician !== technician) {
      parts.push(technician ? `Responsable: ${technician}.` : 'Todos los responsables.');
    }
    if (parts.length > 0) announce(parts.join(' '));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- solo cuando cambia el contexto, no `days`
  }, [view, rangeSignature, selectedTechnicianName, timeZone, announce]);

  const holidays = closures ?? NO_CLOSURES;
  const workHoursByDate = useMemo(() => {
    if (view !== 'week' || !operatingWindows) return undefined;
    return Object.fromEntries(
      Object.entries(operatingWindows).map(([date, window]) => {
        const resolved = buildDisplayWindowFromOperatingWindow(window);
        if (resolved.isClosedDay) return [date, { startMin: 0, endMin: 0 }];
        if (resolved.operatingStartMinutes === null || resolved.operatingEndMinutes === null) {
          return [date, { startMin: 0, endMin: MINUTES_PER_DAY }];
        }
        return [
          date,
          { startMin: resolved.operatingStartMinutes, endMin: resolved.operatingEndMinutes },
        ];
      }),
    );
  }, [view, operatingWindows]);

  const dayKey = days[0]?.key ?? '';
  const dayRange = useMemo(
    () => visibleRange(slicesOfDay(events, dayKey, timeZone)),
    [events, dayKey, timeZone],
  );
  // Filas: los responsables visibles más los asignados de los eventos, aunque el directorio no los traiga.
  const rows = useMemo<AgendaRow[]>(() => {
    const listed = technicians.map((technician) => ({
      id: technician.id,
      name: getTechnicianDisplayName(technician),
      dispatchable: true,
    }));
    const shown = new Set(listed.map((row) => row.id));
    const extra: AgendaRow[] = [];
    for (const { assignedUserId: id } of rawEvents) {
      if (!id || shown.has(id)) continue;
      shown.add(id);
      const inDirectory = techniciansById.get(id);
      extra.push({
        id,
        name: inDirectory
          ? getTechnicianDisplayName(inDirectory)
          : (unlistedAssignees.get(id)?.name ?? UNAVAILABLE_ASSIGNEE),
        dispatchable: false,
      });
    }
    return [...listed, ...extra];
  }, [technicians, rawEvents, techniciansById, unlistedAssignees]);
  const resources = useMemo(() => rows.map(({ id, name }) => ({ id, name })), [rows]);
  const undispatchableRows = useMemo(
    () => new Set(rows.filter((row) => !row.dispatchable).map((row) => row.id)),
    [rows],
  );

  const weekRange = useMemo(
    () => visibleRange(days.flatMap((day) => slicesOfDay(events, day.key, timeZone))),
    [days, events, timeZone],
  );
  // Fantasma de una visita guardada (Reagendar): solo Día y Semana, con rejilla y sin borrador nuevo.
  const ghostView = view === 'month' || !isDesktop ? 'month' : view;
  const ghostRows = useMemo(
    () => rows.map((row) => ({ id: row.id, name: row.name, dispatchable: row.dispatchable })),
    [rows],
  );
  const reschedule = useRescheduleGhost({
    view: ghostView,
    enabled: Boolean(canReschedule && onRescheduleEvent) && ghostView !== 'month' && !dailyDraft,
    eventsById,
    events: rawEvents,
    rows: ghostRows,
    dayDates: days.map((day) => day.key),
    range: view === 'week' ? weekRange : dayRange,
    timeZone,
    rangeSignature,
    announce,
    openEventId: rescheduleOpenEventId,
    onReschedule: onRescheduleEvent,
    sectionRef,
  });

  const canDispatch = Boolean(onCreateEventSlot || onPendingVisitDrop);
  const emptyRange = rawEvents.length === 0;
  // Cuando solo se pinta el vacío (sin rejilla) el cierre no se vería: se nombra en el mensaje. Solo
  // las fechas visibles: Mes pide 42 celdas, pero el celular muestra los días del mes.
  const visibleClosures = days.filter((day) => holidays[day.key]);
  const closuresNote =
    visibleClosures.length === 0
      ? ''
      : days.length === 1
        ? `Festivo o cierre: ${holidays[days[0]?.key ?? '']}. `
        : `${visibleClosures.length === 1 ? 'Festivo o cierre' : 'Festivos o cierres'}: ${visibleClosures
            .map((day) => `${formatCivilDayLong(day.key)}, ${holidays[day.key]}`)
            .join('; ')}. `;
  const buildEmpty = (note = '') => (
    <div className="rounded-2xl border border-line bg-white dark:bg-dark-surface-2">
      <EmptyState
        variant="block"
        size="compact"
        icon={<CalendarX2 />}
        title="Sin eventos en el rango"
        message={`${note}Cambia la fecha base o los filtros para ver otros eventos.`}
        action={
          onCreateRequest ? (
            <Button type="button" variant="secondary" onClick={onCreateRequest}>
              Nueva visita
            </Button>
          ) : undefined
        }
      />
    </div>
  );
  const empty = emptyRange ? buildEmpty() : undefined;

  const isSlotDisabled = useCallback(
    (target: TimeGridSlotTarget) => {
      if (isScheduleDaySlotInPast(target.date, formatClock(target.minutes), timeZone)) {
        return 'ya pasó';
      }
      if (target.resourceId && undispatchableRows.has(target.resourceId)) {
        return 'responsable no disponible';
      }
      // Sin permiso de creación ni de despacho la franja no hace nada: se dice en vez de callarlo.
      return !canDispatch;
    },
    [canDispatch, timeZone, undispatchableRows],
  );

  const workHours = useMemo(() => {
    if (view !== 'day' || !displayWindow) return { startMin: 0, endMin: MINUTES_PER_DAY };
    if (displayWindow.isClosedDay) return { startMin: 0, endMin: 0 };
    if (
      displayWindow.operatingStartMinutes === null ||
      displayWindow.operatingEndMinutes === null
    ) {
      return { startMin: 0, endMin: MINUTES_PER_DAY };
    }
    return {
      startMin: displayWindow.operatingStartMinutes,
      endMin: displayWindow.operatingEndMinutes,
    };
  }, [view, displayWindow]);

  const handleSlotActivate = (target: TimeGridSlotTarget) => {
    const selection = buildSlotSelection(
      target.date,
      target.resourceId,
      formatClock(target.minutes),
      timeZone,
    );
    if (selection) onCreateEventSlot?.(selection);
  };

  const handleSlotDrop = (target: TimeGridSlotTarget, dataTransfer: DataTransfer) => {
    const assignedUserId = target.resourceId;
    if (!assignedUserId || undispatchableRows.has(assignedUserId)) return;
    const payload = parsePendingVisitDragPayload(dataTransfer.getData(PENDING_VISIT_DRAG_MIME));
    if (!payload) return;
    const selection = buildSlotSelection(
      target.date,
      assignedUserId,
      formatClock(target.minutes),
      timeZone,
      payload.durationMinutes,
    );
    if (selection) onPendingVisitDrop?.({ ...payload, ...selection, assignedUserId });
  };

  const newVisitDraftForGrid =
    view === 'day' && dailyDraft && dailyDraft.dayKey === dayKey
      ? {
          title: dailyDraft.title,
          date: dailyDraft.dayKey,
          resourceId: dailyDraft.assignedUserId,
          startMin: minutesOfDay(dailyDraft.scheduledStartAt, timeZone),
          endMin: minutesOfDay(dailyDraft.scheduledEndAt, timeZone),
          node: (
            <DailyDraft
              gestureRef={gestureRef}
              gesture={gesture}
              setGesture={setGesture}
              draft={dailyDraft}
              rows={rows}
              range={dayRange}
              onChange={onDailyDraftChange}
              onConfirm={onDailyDraftConfirm}
              onDiscard={onDailyDraftDiscard}
              onAnnounce={announce}
            />
          ),
        }
      : undefined;
  const draftForGrid = newVisitDraftForGrid ?? reschedule.draft;

  const dayDates = useMemo(() => days.map((day) => day.key), [days]);
  // Celular: la semana omite sábado y domingo sin eventos (§3.19).
  const listDates = useMemo(
    () =>
      dayDates.length > 1
        ? days
            .filter((day) => day.events.length > 0 || ![0, 6].includes(civilWeekday(day.key)))
            .map((day) => day.key)
        : dayDates,
    [days, dayDates],
  );

  // Sin los textos de la rejilla, la ayuda de teclado va solo al lector (la de arrastre es visible).
  const help = (
    <p
      id={helpId}
      className={cn(
        'text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400',
        !(view === 'day' && canDispatch) && 'sr-only',
      )}
    >
      {view === 'day' && canDispatch
        ? 'Arrastra un pendiente a una franja o haz clic en una franja libre; estira el borrador por sus bordes o cambia la duración al confirmar. '
        : ''}
      {KEYBOARD_HELP}
      {view === 'day'
        ? ' Con el borrador enfocado, Alt y flechas lo mueven; con Mayús, cambian su duración.'
        : ''}
      {canReschedule && onRescheduleEvent && view !== 'month'
        ? hasFinePointer
          ? ' Arrastra una visita para reagendarla o, con ella enfocada, muévela con Alt y flechas; Enter abre el diálogo y Escape cancela.'
          : ' Con una visita enfocada, muévela con Alt y flechas para reagendarla; Enter abre el diálogo y Escape cancela.'
        : ''}
    </p>
  );

  let body: ReactNode;
  if (days.length === 0) {
    body = (
      <EmptyState
        variant="block"
        icon={<CalendarX2 />}
        title="No hay días visibles"
        message="Ajusta la fecha base para revisar horarios disponibles en esta vista."
      />
    );
  } else if (!isDesktop) {
    body = (
      <>
        <p role="status" aria-live="polite" aria-atomic="true" className="sr-only">
          {announcement}
        </p>
        {emptyRange ? (
          buildEmpty(closuresNote)
        ) : (
          <AgendaDayList
            dates={listDates}
            timeZone={timeZone}
            events={events}
            holidays={holidays}
            onEventOpen={openEvent}
            aria-label="Agenda por día"
          />
        )}
      </>
    );
  } else if (view === 'month') {
    body = (
      <MonthGrid
        anchor={dayKey}
        timeZone={timeZone}
        events={events}
        activeCell={activeCell}
        onActiveCellChange={setActiveCell}
        onEventOpen={openEvent}
        onDayOpen={openDay}
        holidays={holidays}
        announcement={announcement}
        status={emptyRange ? 'empty' : 'ready'}
        empty={empty}
        aria-describedby={helpId}
      />
    );
  } else if (view === 'week') {
    body = (
      <TimeGrid
        view="week"
        timeZone={timeZone}
        dates={dayDates}
        events={events}
        workHours={workHours}
        workHoursByDate={workHoursByDate}
        holidays={holidays}
        activeCell={activeCell}
        onActiveCellChange={setActiveCell}
        onEventOpen={openEvent}
        onEventKeyDown={reschedule.onEventKeyDown}
        eventKeyShortcuts={reschedule.shortcutsFor}
        eventDraggable={reschedule.eventDraggable}
        onEventPointerDown={reschedule.onEventPointerDown}
        onEventResizePointerDown={reschedule.onEventResizePointerDown}
        draft={draftForGrid}
        onDayOpen={openDay}
        onSlotActivate={onCreateEventSlot ? handleSlotActivate : undefined}
        isSlotDisabled={isSlotDisabled}
        announcement={announcement}
        status={emptyRange ? 'empty' : 'ready'}
        empty={empty}
        aria-describedby={helpId}
      />
    );
  } else if (resources.length === 0) {
    // Sin filas no hay eventos (todo evento aporta la suya): solo queda el vacío, y ahí el festivo se nombra.
    body = buildEmpty(closuresNote);
  } else {
    body = (
      <TimeGrid
        view="day"
        timeZone={timeZone}
        dates={[dayKey]}
        events={events}
        resources={resources}
        workHours={workHours}
        holidays={holidays}
        draft={draftForGrid}
        activeCell={activeCell}
        onActiveCellChange={setActiveCell}
        onEventOpen={openEvent}
        onEventKeyDown={reschedule.onEventKeyDown}
        eventKeyShortcuts={reschedule.shortcutsFor}
        eventDraggable={reschedule.eventDraggable}
        onEventPointerDown={reschedule.onEventPointerDown}
        onEventResizePointerDown={reschedule.onEventResizePointerDown}
        onSlotActivate={onCreateEventSlot ? handleSlotActivate : undefined}
        onSlotDrop={onPendingVisitDrop ? handleSlotDrop : undefined}
        isSlotDisabled={isSlotDisabled}
        announcement={announcement}
        status={emptyRange ? 'empty' : 'ready'}
        empty={empty}
        aria-describedby={helpId}
      />
    );
  }

  // Sin encabezado visible (spec MOD09 agenda §3 A): fecha y total viven en el de la página.
  return (
    <section ref={sectionRef}>
      <h2 className="sr-only">{title}</h2>
      {view === 'day' && showPendingVisitsRail && days.length > 0 ? (
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_300px]">
          <div className="min-w-0 space-y-2">
            {body}
            {isDesktop ? help : null}
          </div>
          <PendingVisitsRail
            pendingVisitRequests={pendingVisitRequests}
            selectedPendingVisitRequestId={selectedPendingVisitRequestId}
            pendingAsideContent={pendingAsideContent}
            onSelectPendingVisit={onSelectPendingVisit}
            onOpenPendingVisitsInbox={onOpenPendingVisitsInbox}
          />
        </div>
      ) : (
        <div className="space-y-2">
          {body}
          {isDesktop ? help : null}
        </div>
      )}
    </section>
  );
}
