'use client';

// Fantasma de «Reagendar visita» por teclado (spec 2026-12-17 §5, CA-RG-19): Alt + flechas mueven
// un fantasma de 30 min sobre `DraftEventBlock variant="ghost"`, Alt + Mayús + flechas cambian su
// duración, Enter abre el diálogo con esos valores y Escape lo quita. Nada se guarda aquí: el bloque
// real no cambia hasta que el diálogo guarda. Día cambia hora y responsable; Semana, hora y día.
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { DraftEventBlock, formatClock, type CalendarEvent, type TimeGridDraft } from '@iwana/ui';
import type { WfmScheduleEvent } from '@/lib/api-client';
import { dayKeyOf, minutesOfDay } from '@/lib/agenda-time';
import { buildScheduleWindow, deriveDurationMinutes } from './schedule-event-time';
import { conflictMessage, findKnownConflict, getRescheduleBlock } from './reschedule-visit-ui';
import type { RescheduleProposal } from './RescheduleVisitDialog';

/** Paso del fantasma y duración mínima (§3.19). */
export const GHOST_STEP_MINUTES = 30;

export const GHOST_SHORTCUTS =
  'Alt+ArrowLeft Alt+ArrowRight Alt+ArrowUp Alt+ArrowDown Alt+Shift+ArrowLeft Alt+Shift+ArrowRight';

/** Límites que se dicen (§3.19, «Mover y cambiar la duración»); los comparte el borrador de visita nueva. */
export const keyLimit = {
  before: (minutes: number) => `No se puede mover antes de las ${formatClock(minutes)}.`,
  after: (minutes: number) => `No se puede mover después de las ${formatClock(minutes)}.`,
  extendAfter: (minutes: number) => `No se puede extender después de las ${formatClock(minutes)}.`,
  minDuration: (minutes: number) => `La duración mínima es de ${minutes} minutos.`,
  firstResponsible: 'Ya es el primer responsable de la lista.',
  lastResponsible: 'Ya es el último responsable de la lista.',
  unavailableResponsible: 'Ese responsable no está disponible para agendar.',
  firstDay: 'Ya es el primer día que se muestra.',
  lastDay: 'Ya es el último día que se muestra.',
} as const;

export interface Ghost {
  eventId: string;
  dayKey: string;
  assignedUserId: string;
  startMin: number;
  durationMin: number;
  /** Enter ya abrió el diálogo: el fantasma se queda hasta que se cierre. */
  submitted: boolean;
}

interface Range {
  startMin: number;
  endMin: number;
}
export interface GhostRow {
  id: string;
  dispatchable: boolean;
}
type Result = { ghost: Ghost; limit?: undefined } | { limit: string; ghost?: undefined };

export function moveGhost(ghost: Ghost, delta: number, range: Range): Result {
  const start = ghost.startMin + delta;
  if (start < range.startMin) return { limit: keyLimit.before(range.startMin) };
  if (start + ghost.durationMin > range.endMin) return { limit: keyLimit.after(range.endMin) };
  return { ghost: { ...ghost, startMin: start } };
}

export function resizeGhost(ghost: Ghost, delta: number, range: Range): Result {
  const duration = ghost.durationMin + delta;
  if (duration < GHOST_STEP_MINUTES) return { limit: keyLimit.minDuration(GHOST_STEP_MINUTES) };
  if (ghost.startMin + duration > range.endMin)
    return { limit: keyLimit.extendAfter(range.endMin) };
  return { ghost: { ...ghost, durationMin: duration } };
}

/** Día cambia de responsable (fila); Semana, de día. */
export function shiftGhost(
  ghost: Ghost,
  delta: -1 | 1,
  view: 'day' | 'week',
  rows: readonly GhostRow[],
  dayDates: readonly string[],
): Result {
  if (view === 'week') {
    const next = dayDates[dayDates.indexOf(ghost.dayKey) + delta];
    return next
      ? { ghost: { ...ghost, dayKey: next } }
      : { limit: delta < 0 ? keyLimit.firstDay : keyLimit.lastDay };
  }
  const next = rows[rows.findIndex((row) => row.id === ghost.assignedUserId) + delta];
  if (!next) {
    return { limit: delta < 0 ? keyLimit.firstResponsible : keyLimit.lastResponsible };
  }
  if (!next.dispatchable) return { limit: keyLimit.unavailableResponsible };
  return { ghost: { ...ghost, assignedUserId: next.id } };
}

/** Efecto de una tecla de flecha con Alt; Día: ← → hora, ↑ ↓ responsable. Semana: ↑ ↓ hora, ← → día. */
export function applyGhostKey(
  ghost: Ghost,
  key: string,
  shift: boolean,
  ctx: {
    view: 'day' | 'week';
    range: Range;
    rows: readonly GhostRow[];
    dayDates: readonly string[];
  },
): Result | null {
  const vertical = key === 'ArrowUp' || key === 'ArrowDown';
  const horizontal = key === 'ArrowLeft' || key === 'ArrowRight';
  if (!vertical && !horizontal) return null;
  const sign = key === 'ArrowLeft' || key === 'ArrowUp' ? -1 : 1;
  const timeAxis = ctx.view === 'week' ? vertical : horizontal;
  if (!timeAxis) return shiftGhost(ghost, sign, ctx.view, ctx.rows, ctx.dayDates);
  return shift
    ? resizeGhost(ghost, sign * GHOST_STEP_MINUTES, ctx.range)
    : moveGhost(ghost, sign * GHOST_STEP_MINUTES, ctx.range);
}

interface UseRescheduleGhostInput {
  view: 'day' | 'week' | 'month';
  /** Permiso, vista y borrador de visita nueva ya combinados: sin él el teclado no hace nada. */
  enabled: boolean;
  eventsById: ReadonlyMap<string, WfmScheduleEvent>;
  events: readonly WfmScheduleEvent[];
  rows: readonly (GhostRow & { name: string })[];
  dayDates: readonly string[];
  range: Range;
  timeZone: string;
  rangeSignature: string;
  announce: (text: string) => void;
  /** Id de la visita con «Reagendar visita» abierto; al cerrarse, el fantasma se quita. */
  openEventId: string | null | undefined;
  onReschedule: ((event: WfmScheduleEvent, proposal: RescheduleProposal) => void) | undefined;
  sectionRef: RefObject<HTMLElement | null>;
}

export function useRescheduleGhost({
  view,
  enabled,
  eventsById,
  events,
  rows,
  dayDates,
  range,
  timeZone,
  rangeSignature,
  announce,
  openEventId,
  onReschedule,
  sectionRef,
}: UseRescheduleGhostInput) {
  const [ghost, setGhostState] = useState<Ghost | null>(null);
  const ghostRef = useRef<Ghost | null>(null);
  const focusGhostPending = useRef(false);
  const setGhost = useCallback((next: Ghost | null) => {
    ghostRef.current = next;
    setGhostState(next);
  }, []);
  const gridView = view === 'week' ? 'week' : 'day';

  const nameOf = useCallback(
    (userId: string) => rows.find((row) => row.id === userId)?.name ?? 'Responsable no disponible',
    [rows],
  );

  const focusEventBlock = useCallback(
    (eventId: string) => {
      window.requestAnimationFrame(() =>
        sectionRef.current
          ?.querySelector<HTMLElement>(`[data-event-id="${eventId}"]`)
          ?.focus({ preventScroll: true }),
      );
    },
    [sectionRef],
  );

  const describe = useCallback(
    (current: Ghost, title: string) => {
      const window = buildScheduleWindow(
        current.dayKey,
        formatClock(current.startMin),
        current.durationMin,
        timeZone,
      );
      const end = formatClock(current.startMin + current.durationMin);
      const clash = window
        ? findKnownConflict(events, {
            eventId: current.eventId,
            assignedUserId: current.assignedUserId,
            startAt: window.startAt,
            endAt: window.endAt,
          })
        : null;
      const owner = nameOf(current.assignedUserId);
      return {
        window,
        clash,
        text: `Moviendo ${title}: ${formatClock(current.startMin)} a ${end} con ${owner}. ${
          clash
            ? `${conflictMessage(owner, { start: clash.scheduledStartAt, end: clash.scheduledEndAt }, timeZone)} `
            : ''
        }Enter para reagendar, Escape para cancelar.`,
      };
    },
    [events, nameOf, timeZone],
  );

  const ctxFor = useCallback(
    () => ({ view: gridView, range, rows, dayDates }) as const,
    [gridView, range, rows, dayDates],
  );

  // El rango, la vista o un borrador de visita nueva dejan sin sentido un fantasma sin diálogo.
  useEffect(() => {
    if (ghostRef.current && !ghostRef.current.submitted) setGhost(null);
  }, [view, rangeSignature, enabled, setGhost]);

  // El diálogo se cerró (guardó o canceló): el fantasma sobra y el foco vuelve a la visita.
  useEffect(() => {
    const current = ghostRef.current;
    if (!current?.submitted || openEventId) return;
    setGhost(null);
    focusEventBlock(current.eventId);
  }, [openEventId, focusEventBlock, setGhost]);

  // El fantasma recién creado toma el foco (se vuelve a montar al cambiar de celda; la rejilla lo restituye).
  useEffect(() => {
    if (!ghost || !focusGhostPending.current) return;
    const node = sectionRef.current?.querySelector<HTMLElement>('[data-est="ghost"]');
    if (!node) return;
    focusGhostPending.current = false;
    node.focus({ preventScroll: true });
  });

  const commit = useCallback(
    (result: Result): string | void => {
      if (!result.ghost) return result.limit;
      const title = eventsById.get(result.ghost.eventId)?.title ?? '';
      setGhost(result.ghost);
      announce(describe(result.ghost, title).text);
    },
    [announce, describe, eventsById, setGhost],
  );
  const moveBy = (delta: number) =>
    ghostRef.current ? commit(moveGhost(ghostRef.current, delta, range)) : undefined;
  const resizeBy = (delta: number) =>
    ghostRef.current ? commit(resizeGhost(ghostRef.current, delta, range)) : undefined;
  const shiftBy = (delta: -1 | 1) =>
    ghostRef.current
      ? commit(shiftGhost(ghostRef.current, delta, gridView, rows, dayDates))
      : undefined;

  const onEventKeyDown = useCallback(
    (calendarEvent: CalendarEvent, keyEvent: React.KeyboardEvent<HTMLButtonElement>) => {
      if (!enabled || !keyEvent.altKey || keyEvent.target !== keyEvent.currentTarget) return;
      if (!applyGhostKey({} as Ghost, keyEvent.key, keyEvent.shiftKey, ctxFor())) return;
      // Alt + ← → es «atrás» y «adelante» del navegador: aquí se consume siempre.
      keyEvent.preventDefault();
      keyEvent.stopPropagation();
      const source = eventsById.get(calendarEvent.id);
      if (!source) return;
      const block = getRescheduleBlock(source);
      if (block) {
        announce(block.keyboardMessage);
        return;
      }
      const start = new Date(source.scheduledStartAt);
      const base: Ghost = {
        eventId: source.id,
        dayKey: dayKeyOf(start, timeZone),
        assignedUserId: source.assignedUserId,
        startMin: minutesOfDay(start, timeZone),
        durationMin: deriveDurationMinutes(source.scheduledStartAt, source.scheduledEndAt),
        submitted: false,
      };
      const result = applyGhostKey(base, keyEvent.key, keyEvent.shiftKey, ctxFor());
      if (!result) return;
      if (!result.ghost) {
        announce(result.limit);
        return;
      }
      focusGhostPending.current = true;
      setGhost(result.ghost);
      announce(describe(result.ghost, source.title).text);
    },
    [announce, ctxFor, describe, enabled, eventsById, setGhost, timeZone],
  );

  const shortcutsFor = useCallback(
    (calendarEvent: CalendarEvent) => {
      const source = eventsById.get(calendarEvent.id);
      return enabled && source && !getRescheduleBlock(source) ? GHOST_SHORTCUTS : undefined;
    },
    [enabled, eventsById],
  );

  const draft = ((): TimeGridDraft | undefined => {
    if (!ghost || view === 'month') return undefined;
    const source = eventsById.get(ghost.eventId);
    if (!source) return undefined;
    const { clash, text } = describe(ghost, source.title);
    const end = ghost.startMin + ghost.durationMin;
    const owner = nameOf(ghost.assignedUserId);

    const submit = () => {
      const current = ghostRef.current;
      if (!current || !onReschedule) return;
      const window = buildScheduleWindow(
        current.dayKey,
        formatClock(current.startMin),
        current.durationMin,
        timeZone,
      );
      if (!window) {
        announce('Esa hora no existe en la zona de la empresa. Elige otra.');
        return;
      }
      setGhost({ ...current, submitted: true });
      onReschedule(source, {
        assignedUserId: current.assignedUserId,
        scheduledStartAt: window.startAt.toISOString(),
        scheduledEndAt: window.endAt.toISOString(),
      });
    };
    const cancel = () => {
      setGhost(null);
      announce(`Cambio cancelado. ${source.title} sigue en su lugar.`);
      focusEventBlock(source.id);
    };

    return {
      title: source.title,
      date: ghost.dayKey,
      resourceId: view === 'day' ? ghost.assignedUserId : undefined,
      startMin: ghost.startMin,
      endMin: end,
      announcement: text,
      node: (
        <div
          className="h-full"
          onKeyDown={(keyEvent) => {
            // Solo el fantasma: Enter o Escape en otro control interno no se interpretan aquí.
            if (keyEvent.target !== keyEvent.currentTarget.firstElementChild) return;
            if (ghostRef.current?.submitted) return;
            if (keyEvent.key === 'Enter') {
              keyEvent.preventDefault();
              keyEvent.stopPropagation();
              submit();
            } else if (keyEvent.key === 'Escape') {
              keyEvent.preventDefault();
              keyEvent.stopPropagation();
              cancel();
            }
          }}
        >
          <DraftEventBlock
            variant="ghost"
            handles={false}
            layout={view === 'week' ? 'week' : 'day'}
            conflict={Boolean(clash)}
            className="h-full"
            title={source.title}
            time={{
              start: formatClock(ghost.startMin),
              end: formatClock(end),
            }}
            aria-keyshortcuts={`${GHOST_SHORTCUTS} Enter Escape`}
            aria-label={`${source.title}, ${formatClock(ghost.startMin)} a ${formatClock(end)}, ${owner}`}
            onMove={moveBy}
            onChangeResource={shiftBy}
            onResize={resizeBy}
            onAnnounce={announce}
          />
        </div>
      ),
    };
  })();

  return { shortcutsFor, onEventKeyDown, draft };
}
