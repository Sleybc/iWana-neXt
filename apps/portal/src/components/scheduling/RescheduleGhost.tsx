'use client';

// Fantasma de «Reagendar visita» por teclado (spec 2026-12-17 §5, CA-RG-19): Alt + flechas mueven
// un fantasma de 30 min sobre `DraftEventBlock variant="ghost"`, Alt + Mayús + flechas cambian su
// duración, Enter abre el diálogo con esos valores y Escape lo quita. Nada se guarda aquí: el bloque
// real no cambia hasta que el diálogo guarda. Día cambia hora y responsable; Semana, hora y día.
// El arrastre con puntero fino (CA-RG-31 a 36) mueve el mismo fantasma: umbral de 5 px, pasos de
// 30 min, asa de duración, Escape o soltar fuera cancelan y soltar abre el mismo diálogo.
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { DraftEventBlock, formatClock, type CalendarEvent, type TimeGridDraft } from '@iwana/ui';
import type { WfmScheduleEvent } from '@/lib/api-client';
import { dayKeyOf, formatCivilDayLong, minutesOfDay } from '@/lib/agenda-time';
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

/** El fantasma vive dentro de un solo día: una visita que pasa de las 00:00 no cabe en él. */
const crossesMidnight = (event: WfmScheduleEvent, timeZone: string) =>
  minutesOfDay(event.scheduledStartAt, timeZone) +
    deriveDurationMinutes(event.scheduledStartAt, event.scheduledEndAt) >
  24 * 60;

export const CROSS_DAY_MESSAGE =
  'Esta visita pasa de un día a otro y no se puede mover sobre la agenda. Ábrela y usa «Reagendar visita».';

const DRAG_THRESHOLD_PX = 5;

export interface DragCell {
  row: number;
  col: number;
}

/** Celda de la rejilla bajo el puntero (sus cajas son las reales, aunque el fantasma las cubra). */
export function cellAtPoint(grid: Element, clientX: number, clientY: number): DragCell | null {
  for (const cell of grid.querySelectorAll<HTMLElement>('[role="gridcell"]')) {
    const box = cell.getBoundingClientRect();
    if (clientX < box.left || clientX >= box.right || clientY < box.top || clientY >= box.bottom) {
      continue;
    }
    return { row: Number(cell.dataset['row']), col: Number(cell.dataset['col']) };
  }
  return null;
}

/**
 * Fantasma del arrastre: `base` es la visita tal como está; `grab` la celda donde se agarró y
 * `cell` la actual. Mover conserva el punto de agarre (Día cambia hora y responsable; Semana, hora
 * y día); estirar fija el fin al de la franja bajo el puntero, con 30 min como mínimo. `null`: la
 * celda no vale (responsable no disponible o fuera de la lista) y el fantasma se queda donde está.
 */
export function dragGhost(
  base: Ghost,
  mode: 'move' | 'resize',
  cell: DragCell,
  grab: DragCell,
  ctx: {
    view: 'day' | 'week';
    range: Range;
    rows: readonly GhostRow[];
    dayDates: readonly string[];
  },
): Ghost | null {
  const minutesOf = (at: DragCell) =>
    ctx.range.startMin + (ctx.view === 'day' ? at.col : at.row) * GHOST_STEP_MINUTES;
  if (mode === 'resize') {
    const end = Math.min(minutesOf(cell) + GHOST_STEP_MINUTES, ctx.range.endMin);
    return {
      ...base,
      durationMin: Math.max(GHOST_STEP_MINUTES, end - base.startMin),
    };
  }
  const start = Math.min(
    Math.max(base.startMin + minutesOf(cell) - minutesOf(grab), ctx.range.startMin),
    ctx.range.endMin - base.durationMin,
  );
  if (ctx.view === 'day') {
    const row = ctx.rows[cell.row];
    return row?.dispatchable ? { ...base, startMin: start, assignedUserId: row.id } : null;
  }
  const dayKey = ctx.dayDates[cell.col];
  return dayKey ? { ...base, startMin: start, dayKey } : null;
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
      // En Semana se cambia de día: la fecha se dice cuando deja de ser la original.
      const source = eventsById.get(current.eventId);
      const day =
        source && dayKeyOf(source.scheduledStartAt, timeZone) !== current.dayKey
          ? `${formatCivilDayLong(current.dayKey)}, `
          : '';
      return {
        window,
        clash,
        text: `Moviendo ${title}: ${day}${formatClock(current.startMin)} a ${end} con ${owner}. ${
          clash
            ? `${conflictMessage(owner, { start: clash.scheduledStartAt, end: clash.scheduledEndAt }, timeZone)} `
            : ''
        }Enter para reagendar, Escape para cancelar.`,
      };
    },
    [events, eventsById, nameOf, timeZone],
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
      if (crossesMidnight(source, timeZone)) {
        announce(CROSS_DAY_MESSAGE);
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

  // Enter y soltar tras arrastrar abren el mismo diálogo con los valores del fantasma.
  const submitGhost = useCallback(
    (source: WfmScheduleEvent) => {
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
    },
    [announce, onReschedule, setGhost, timeZone],
  );
  const cancelGhost = useCallback(
    (source: WfmScheduleEvent) => {
      setGhost(null);
      announce(`Cambio cancelado. ${source.title} sigue en su lugar.`);
      focusEventBlock(source.id);
    },
    [announce, focusEventBlock, setGhost],
  );

  // ── Arrastre con puntero fino (CA-RG-31 a 36) ─────────────────────────────────────────────────
  const [dragging, setDragging] = useState(false);
  const dragCleanup = useRef<(() => void) | null>(null);
  // Lo último que ve el gesto en curso, aunque la pantalla se vuelva a pintar.
  const latest = useRef({ ctxFor, describe, submitGhost, cancelGhost, announce });
  latest.current = { ctxFor, describe, submitGhost, cancelGhost, announce };
  useEffect(() => () => dragCleanup.current?.(), []);
  // Cambiar de vista o de rango, o perder el permiso, cancela un arrastre a medias.
  useEffect(() => {
    if (!enabled || view === 'month' || openEventId) dragCleanup.current?.();
  }, [enabled, view, rangeSignature, openEventId]);

  const beginDrag = useCallback(
    (
      calendarEvent: CalendarEvent,
      pointer: React.PointerEvent<HTMLElement>,
      mode: 'move' | 'resize',
    ) => {
      // Una sola regla para arrastre y asa: la media query de puntero fino (el asa se pinta con
      // `pointer-fine:block`). Con tacto o puntero grueso no se arrastra y el desplazamiento sigue.
      if (!enabled || pointer.button !== 0) return;
      if (
        typeof window.matchMedia === 'function' &&
        !window.matchMedia('(pointer: fine)').matches
      ) {
        return;
      }
      const source = eventsById.get(calendarEvent.id);
      const grid = pointer.currentTarget.closest('[role="grid"]');
      if (!source || !grid || getRescheduleBlock(source) || ghostRef.current?.submitted) return;
      if (crossesMidnight(source, timeZone)) return;
      dragCleanup.current?.();
      if (mode === 'resize') {
        // El asa no es el bloque: no abre el detalle ni enfoca nada.
        pointer.preventDefault();
        pointer.stopPropagation();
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
      const origin = { x: pointer.clientX, y: pointer.clientY };
      const grab = cellAtPoint(grid, origin.x, origin.y);
      const blockNode = pointer.currentTarget.closest<HTMLElement>('[data-event-id]');
      const dragClasses = ['shadow-iwana-active', 'opacity-[.92]'];
      // El cursor lo fija la rejilla (atributo + clase con más especificidad que `cursor-pointer` de
      // las celdas y `cursor-grab` de los bloques), sin `!important` ni estilos en `body`.
      const cursorClasses = [
        '[&[data-reschedule-drag=move]_*]:cursor-grabbing',
        '[&[data-reschedule-drag=ew]_*]:cursor-ew-resize',
        '[&[data-reschedule-drag=ns]_*]:cursor-ns-resize',
      ];
      let started = false;
      let lastCell: DragCell | null = grab;

      const finish = () => {
        document.removeEventListener('pointermove', onMove);
        document.removeEventListener('pointerup', onUp);
        document.removeEventListener('pointercancel', onCancel);
        document.removeEventListener('keydown', onKey, true);
        blockNode?.classList.remove(...dragClasses);
        grid.classList.remove(...cursorClasses);
        delete (grid as HTMLElement).dataset['rescheduleDrag'];
        document.body.style.removeProperty('user-select');
        dragCleanup.current = null;
        setDragging(false);
      };
      const abort = () => {
        const wasStarted = started;
        finish();
        if (wasStarted) latest.current.cancelGhost(source);
      };
      const onMove = (moveEvent: globalThis.PointerEvent) => {
        if (!started) {
          if (
            Math.hypot(moveEvent.clientX - origin.x, moveEvent.clientY - origin.y) <
            DRAG_THRESHOLD_PX
          ) {
            return;
          }
          started = true;
          blockNode?.classList.add(...dragClasses);
          grid.classList.add(...cursorClasses);
          (grid as HTMLElement).dataset['rescheduleDrag'] =
            mode === 'move' ? 'move' : gridView === 'day' ? 'ew' : 'ns';
          document.body.style.userSelect = 'none';
          setDragging(true);
          setGhost(base);
        }
        lastCell = cellAtPoint(grid, moveEvent.clientX, moveEvent.clientY);
        const current = ghostRef.current;
        if (!lastCell || !grab || !current) return;
        const ctx = latest.current.ctxFor();
        const next = dragGhost(base, mode, lastCell, grab, ctx);
        if (
          !next ||
          (next.startMin === current.startMin &&
            next.dayKey === current.dayKey &&
            next.assignedUserId === current.assignedUserId &&
            next.durationMin === current.durationMin)
        ) {
          return;
        }
        setGhost(next);
        const { clash, text } = latest.current.describe(next, source.title);
        // Solo el choque se dice durante el arrastre; el resto se anuncia al soltar o cancelar.
        if (clash) latest.current.announce(text);
      };
      const onUp = (upEvent: globalThis.PointerEvent) => {
        const wasStarted = started;
        const over = cellAtPoint(grid, upEvent.clientX, upEvent.clientY);
        finish();
        if (!wasStarted) return;
        // El clic que sigue a un arrastre no abre el detalle.
        const swallow = (clickEvent: MouseEvent) => {
          clickEvent.stopPropagation();
          clickEvent.preventDefault();
        };
        document.addEventListener('click', swallow, { capture: true, once: true });
        window.setTimeout(() => document.removeEventListener('click', swallow, true), 0);
        const current = ghostRef.current;
        const unchanged =
          !current ||
          (current.startMin === base.startMin &&
            current.dayKey === base.dayKey &&
            current.assignedUserId === base.assignedUserId &&
            current.durationMin === base.durationMin);
        // Soltar fuera de la rejilla o sin cambio cancela; nada se guarda sin confirmar.
        if (!over || unchanged) latest.current.cancelGhost(source);
        else latest.current.submitGhost(source);
      };
      const onCancel = () => abort();
      const onKey = (keyEvent: KeyboardEvent) => {
        if (keyEvent.key !== 'Escape') return;
        keyEvent.preventDefault();
        keyEvent.stopPropagation();
        abort();
      };
      document.addEventListener('pointermove', onMove);
      document.addEventListener('pointerup', onUp);
      document.addEventListener('pointercancel', onCancel);
      document.addEventListener('keydown', onKey, true);
      dragCleanup.current = finish;
    },
    [enabled, eventsById, gridView, setGhost, timeZone],
  );

  const onEventPointerDown = useCallback(
    (calendarEvent: CalendarEvent, pointer: React.PointerEvent<HTMLButtonElement>) =>
      beginDrag(calendarEvent, pointer, 'move'),
    [beginDrag],
  );
  const onEventResizePointerDown = useCallback(
    (calendarEvent: CalendarEvent, pointer: React.PointerEvent<HTMLDivElement>) =>
      beginDrag(calendarEvent, pointer, 'resize'),
    [beginDrag],
  );
  const eventDraggable = useCallback(
    (calendarEvent: CalendarEvent) => {
      const source = eventsById.get(calendarEvent.id);
      return (
        enabled &&
        Boolean(source) &&
        !getRescheduleBlock(source as WfmScheduleEvent) &&
        !crossesMidnight(source as WfmScheduleEvent, timeZone)
      );
    },
    [enabled, eventsById, timeZone],
  );

  const shortcutsFor = useCallback(
    (calendarEvent: CalendarEvent) => {
      const source = eventsById.get(calendarEvent.id);
      return enabled && source && !getRescheduleBlock(source) && !crossesMidnight(source, timeZone)
        ? GHOST_SHORTCUTS
        : undefined;
    },
    [enabled, eventsById, timeZone],
  );

  const draft = ((): TimeGridDraft | undefined => {
    if (!ghost || view === 'month') return undefined;
    const source = eventsById.get(ghost.eventId);
    if (!source) return undefined;
    const { clash, text } = describe(ghost, source.title);
    const end = ghost.startMin + ghost.durationMin;
    const owner = nameOf(ghost.assignedUserId);

    const submit = () => submitGhost(source);
    const cancel = () => cancelGhost(source);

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
            dragging={dragging}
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

  return {
    shortcutsFor,
    onEventKeyDown,
    onEventPointerDown,
    onEventResizePointerDown,
    eventDraggable,
    draft,
  };
}
