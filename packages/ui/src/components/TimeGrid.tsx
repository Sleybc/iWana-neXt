'use client';

import * as React from 'react';
import { zonedParts } from '@iwana/shared';
import {
  CAPACITY_HOURS,
  SLOT_MINUTES,
  assignLanes,
  civilDayLabel,
  civilDayNumber,
  civilWeekdayShort,
  eventCountLabel,
  formatClock,
  formatHours,
  hiddenEventsLabel,
  laneTotal,
  loadHours,
  sliceTime,
  slicesOfDay,
  todayKey,
  visibleLane,
  visibleRange,
  type CalendarEvent,
  type ShownSlice,
} from '../lib/calendar-time';
import { cn } from '../lib/utils';
import {
  CalendarGrid,
  type CalendarGridCellContent,
  type CalendarGridColumn,
  type CalendarGridPosition,
  type CalendarGridRow,
  type CalendarGridStatus,
} from './CalendarGrid';
import { DragHandle } from './DragHandle';
import { EventBlock } from './EventBlock';
import { ProgressMeter } from './ProgressMeter';

/**
 * TimeGrid — Día (técnicos en filas, horas en columnas) y Semana (días en columnas, horas en
 * filas) de la Agenda (contrato DS 2026-12-08 §3.19 y §3.41.14, v2.43). Recibe `timeZone` por
 * prop y no conoce la empresa: «hoy», la línea de hora actual y la posición de cada visita salen
 * de `zonedParts` (nunca de la hora del navegador).
 *
 * Horas: de 07:00 a 19:00, ampliadas a las horas completas que contengan todo evento (ninguno
 * desaparece). Semana: 7 columnas de mínimo 9 rem, cabecera `min-h-16` con el total del día y,
 * con visitas que se solapan, una visible y «+N» (carril visible). La unidad enfocable de Semana
 * es el bloque o «+N»: ↑ ↓ los recorren por hora de inicio, ← → van a la misma hora de la columna
 * vecina y ↑ desde el primero llega a «Abrir día». Día conserva sus carriles. Solo el borrador
 * (`draft`) se arrastra.
 */
export type TimeGridView = 'week' | 'day';

export interface TimeGridResource {
  id: string;
  name: string;
}

export interface TimeGridSlotTarget {
  date: string;
  minutes: number;
  resourceId?: string | undefined;
}

export interface TimeGridDraft {
  /** Nombre del borrador («Nueva visita»); se anuncia al moverlo. */
  title: string;
  date: string;
  resourceId?: string | undefined;
  startMin: number;
  endMin: number;
  /** Un `DraftEventBlock` con `className="h-full"`. */
  node: React.ReactNode;
  /** Texto de la región viva al moverlo; sin él, «{título}, {inicio} a {fin}, {responsable}». */
  announcement?: string | undefined;
}

export interface TimeGridProps {
  view: TimeGridView;
  /** Zona IANA de la empresa; obligatoria, sin valor por defecto. */
  timeZone: string;
  /** Semana: los 7 días (lunes primero). Día: un solo día. Fechas civiles `YYYY-MM-DD`. */
  dates: readonly string[];
  events: readonly CalendarEvent[];
  /** Día: filas de técnicos. */
  resources?: readonly TimeGridResource[] | undefined;
  /** Instante de referencia; por defecto `new Date()` (se inyecta en pruebas). */
  now?: Date | undefined;
  /** Horario laboral en minutos del día; fuera de él la celda lleva trama. */
  workHours?: { startMin: number; endMin: number } | undefined;
  /** Horario por día (la ventana de la empresa cambia con la fecha); manda sobre `workHours` en su fecha. */
  workHoursByDate?: Readonly<Record<string, { startMin: number; endMin: number }>> | undefined;
  /** Festivos por fecha civil → nombre. */
  holidays?: Readonly<Record<string, string>> | undefined;
  draft?: TimeGridDraft | undefined;
  /** Visita con el detalle abierto. */
  selectedEventId?: string | undefined;
  activeCell: CalendarGridPosition;
  onActiveCellChange: (position: CalendarGridPosition) => void;
  onEventOpen?: ((event: CalendarEvent) => void) | undefined;
  /**
   * Teclado de una visita guardada (Alt + flechas para el fantasma de «Reagendar»): la rejilla no
   * lo interpreta, lo entrega a la pantalla.
   */
  onEventKeyDown?:
    | ((event: CalendarEvent, keyboardEvent: React.KeyboardEvent<HTMLButtonElement>) => void)
    | undefined;
  /** `aria-keyshortcuts` de cada bloque (vacío o `undefined`: no lo anuncia). */
  eventKeyShortcuts?: ((event: CalendarEvent) => string | undefined) | undefined;
  /**
   * Arrastre de una visita guardada con puntero fino (v2.49, C2): `true` pinta el cursor de agarre
   * y el asa de duración del borde (derecho en Día, inferior en Semana). El gesto lo lleva la pantalla.
   */
  eventDraggable?: ((event: CalendarEvent) => boolean) | undefined;
  onEventPointerDown?:
    | ((event: CalendarEvent, pointerEvent: React.PointerEvent<HTMLButtonElement>) => void)
    | undefined;
  onEventResizePointerDown?:
    | ((event: CalendarEvent, pointerEvent: React.PointerEvent<HTMLDivElement>) => void)
    | undefined;
  /** «+N» y el número del día abren el día en vista Día. */
  onDayOpen?: ((date: string) => void) | undefined;
  /** Enter o clic en una celda libre: abre «Nueva visita» con técnico, día y hora. */
  onSlotActivate?: ((target: TimeGridSlotTarget) => void) | undefined;
  /** Soltar una solicitud arrastrada desde fuera sobre una franja no deshabilitada. */
  onSlotDrop?: ((target: TimeGridSlotTarget, dataTransfer: DataTransfer) => void) | undefined;
  /**
   * Franjas que no se activan ni reciben soltar. Devuelve el motivo que se lee en el nombre de la
   * celda (p. ej. «ya pasó»); `true` dice «no disponible».
   */
  isSlotDisabled?: ((target: TimeGridSlotTarget) => boolean | string) | undefined;
  onRangeStep?: ((direction: -1 | 1) => void) | undefined;
  status?: CalendarGridStatus | undefined;
  empty?: React.ReactNode;
  error?: React.ReactNode;
  announcement?: string | undefined;
  'aria-label'?: string | undefined;
  'aria-describedby'?: string | undefined;
  className?: string | undefined;
}

const WEEK_SLOT_PX = 32; // `h-8` a 16 px de raíz; las medidas de Semana se escriben en rem y siguen al texto
const rem = (px: number) => `${px / 16}rem`;
const DAY_SLOT_PX = 80;
const INITIAL_SCROLL_MINUTES = 8 * 60;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}
const DAY_LANE_PX = 56;
/** Tinte de «hoy» en oscuro: primary-300 al 6 % como imagen, sobre el fondo opaco de la celda fija. */
const DARK_TODAY_TINT =
  'dark:bg-[linear-gradient(color-mix(in_oklab,var(--color-iwana-primary-300)_6%,transparent),color-mix(in_oklab,var(--color-iwana-primary-300)_6%,transparent))]';
const NOW_LABEL_HALF_PX = 8;
/** Alto del rótulo de hora (`text-xs`, interlineado 1 rem), que cuelga bajo su línea. */
const HOUR_LABEL_PX = 16;
const DAY_BLOCK_PX = 52;
const HOURS_COLUMN_PX = 56;
const RESOURCE_COLUMN_PX = 136;
const STRIP_PX = 44;
const STRIP_GAP_PX = 4;
const TOUCH_PX = 44;
const DEFAULT_WORK_HOURS = { startMin: 8 * 60, endMin: 18 * 60 };

const HATCH =
  'bg-[repeating-linear-gradient(135deg,transparent_0_6px,color-mix(in_oklab,var(--color-iwana-neutral-500)_24%,transparent)_6px_8px)] dark:bg-[repeating-linear-gradient(135deg,transparent_0_6px,color-mix(in_oklab,var(--color-iwana-neutral-400)_20%,transparent)_6px_8px)]';

/** Elemento enfocable de una columna de Semana: un bloque o su «+N». */
interface WeekItem {
  row: number;
  /** Índice entre los `data-grid-item` de su celda. */
  index: number;
  startMin: number;
  endMin: number;
}

export function TimeGrid({
  view,
  timeZone,
  dates,
  events,
  resources = [],
  now,
  workHours = DEFAULT_WORK_HOURS,
  workHoursByDate,
  holidays,
  draft,
  selectedEventId,
  activeCell,
  onActiveCellChange,
  onEventOpen,
  onEventKeyDown,
  eventKeyShortcuts,
  eventDraggable,
  onEventPointerDown,
  onEventResizePointerDown,
  onDayOpen,
  onSlotActivate,
  onSlotDrop,
  isSlotDisabled,
  onRangeStep,
  status = 'ready',
  empty,
  error,
  announcement,
  'aria-label': ariaLabel,
  'aria-describedby': ariaDescribedBy,
  className,
}: TimeGridProps) {
  const isDay = view === 'day';
  // Al mover el borrador con Alt + ↑ ↓ cambia de celda y React lo vuelve a montar: el foco se restituye.
  const draftWrapper = React.useRef<HTMLDivElement | null>(null);
  const draftHadFocus = React.useRef(false);
  // La región viva es la de `CalendarGrid`, que no se remonta cuando el borrador cambia de celda.
  const [live, setLive] = React.useState(announcement ?? '');
  React.useEffect(() => {
    if (announcement) setLive(announcement);
  }, [announcement]);

  // Un minuto de resolución: la línea de hora actual avanza con el reloj, no con cada render.
  const [tick, setTick] = React.useState(0);
  React.useEffect(() => {
    if (now) return undefined;
    const id = window.setInterval(() => setTick((value) => value + 1), 60_000);
    return () => window.clearInterval(id);
  }, [now]);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `tick` fuerza la relectura del reloj
  const reference = React.useMemo(() => now ?? new Date(), [now, tick]);
  const today = todayKey(reference, timeZone);
  const nowMinutes = zonedParts(reference, timeZone).minutes;

  const slicesByDate = React.useMemo(
    () => new Map(dates.map((date) => [date, slicesOfDay(events, date, timeZone)] as const)),
    [dates, events, timeZone],
  );
  const { startMin: rangeStart, endMin: rangeEnd } = React.useMemo(
    () => visibleRange([...slicesByDate.values()].flat()),
    [slicesByDate],
  );
  const slotCount = (rangeEnd - rangeStart) / SLOT_MINUTES;
  const slotMinutes = (slot: number) => rangeStart + slot * SLOT_MINUTES;
  const slotOf = (minutes: number) => Math.floor((minutes - rangeStart) / SLOT_MINUTES);

  const weekLanes = React.useMemo(
    () =>
      new Map(
        isDay
          ? []
          : dates.map((date) => [date, visibleLane(slicesByDate.get(date) ?? [])] as const),
      ),
    [isDay, dates, slicesByDate],
  );

  // Semana: elementos enfocables por columna, en el orden en que se pintan (bloque y luego su «+N»).
  const weekItems = React.useMemo(
    () =>
      dates.map((date) => {
        const perRow = new Map<number, number>();
        const list: WeekItem[] = [];
        for (const entry of weekLanes.get(date) ?? []) {
          const row = slotOf(entry.slice.startMin);
          const push = (endMin: number) => {
            const index = perRow.get(row) ?? 0;
            perRow.set(row, index + 1);
            list.push({ row, index, startMin: entry.slice.startMin, endMin });
          };
          push(entry.slice.endMin);
          if (entry.hidden.length > 0) push(entry.stripEndMin);
        }
        return list;
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `slotOf` depende solo de `rangeStart`
    [dates, weekLanes, rangeStart],
  );

  // Día: carriles por técnico y carga.
  const dayRows = React.useMemo(() => {
    if (!isDay) return [];
    const all = slicesByDate.get(dates[0] as string) ?? [];
    return resources.map((resource) => {
      const own = all.filter((slice) => slice.event.resourceId === resource.id);
      return { resource, ...assignLanes(own), load: loadHours(own), count: own.length };
    });
  }, [isDay, dates, slicesByDate, resources]);

  React.useLayoutEffect(() => {
    if (!draftHadFocus.current || !draftWrapper.current) return;
    const active = document.activeElement;
    if (active && active !== document.body && draftWrapper.current.contains(active)) return;
    if (active && active !== document.body) return;
    draftWrapper.current.querySelector<HTMLElement>('[role="group"]')?.focus();
  }, [draft?.date, draft?.resourceId, draft?.startMin, draft?.endMin]);

  // Nuevo horario y técnico del borrador movido con el teclado.
  React.useEffect(() => {
    if (!draft || !draftHadFocus.current) return;
    const owner = resources.find((resource) => resource.id === draft.resourceId)?.name;
    setLive(
      draft.announcement ??
        `${draft.title}, ${formatClock(draft.startMin)} a ${formatClock(draft.endMin)}${owner ? `, ${owner}` : ''}`,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- solo cuando cambia el borrador
  }, [draft?.date, draft?.resourceId, draft?.startMin, draft?.endMin]);

  // §3.19: Día abre en la hora actual (hoy) o a las 08:00; Semana, a las 08:00.
  const scrollTarget =
    isDay && dates[0] === today ? Math.floor(nowMinutes / 60) * 60 : INITIAL_SCROLL_MINUTES;
  const scrollSlot = clamp(slotOf(scrollTarget), 0, Math.max(slotCount - 1, 0));
  const initialScroll = {
    key: `${view}|${dates.join(',')}`,
    row: isDay ? 0 : scrollSlot,
    col: isDay ? scrollSlot : 0,
  };

  const hourLabel = (minutes: number, className: string) =>
    minutes % 60 === 0 ? (
      <span
        aria-hidden
        className={cn(
          'font-mono text-xs tabular-nums text-iwana-neutral-700 dark:text-iwana-neutral-400',
          className,
        )}
      >
        {formatClock(minutes)}
      </span>
    ) : null;

  const columns: CalendarGridColumn[] = isDay
    ? Array.from({ length: slotCount }, (_, slot) => {
        const minutes = slotMinutes(slot);
        return {
          key: `slot-${slot}`,
          label: formatClock(minutes),
          header: hourLabel(minutes, ''),
          className: cn(
            'flex h-12 items-center border-b border-l border-line px-1.5',
            minutes % 60 !== 0 && 'border-dashed',
          ),
        };
      })
    : dates.map((date, colIndex) => {
        const total = laneTotal(weekLanes.get(date) ?? []);
        const isToday = date === today;
        const holiday = holidays?.[date];
        const dayLabel = civilDayLabel(date);
        const numberClass = cn(
          'grid size-8 place-items-center rounded-full text-base font-semibold tabular-nums',
          isToday ? 'bg-iwana-primary text-white' : 'text-iwana-primary dark:text-white/90',
        );
        return {
          key: date,
          label: `${dayLabel}, ${isToday ? 'hoy, ' : ''}${total === 0 ? 'sin visitas' : eventCountLabel(total)}${holiday ? `, festivo ${holiday}` : ''}`,
          className: cn(
            'min-h-16 border-b border-l border-line-subtle',
            // Fila fija: el tinte oscuro va como imagen sobre la base opaca `dark-surface-2` (sin translucidez).
            isToday && `bg-iwana-primary-50 ${DARK_TODAY_TINT}`,
          ),
          header: (
            <div className="flex min-h-16 flex-col items-center justify-center px-1 text-center">
              <span
                aria-hidden
                className="text-xs font-medium text-iwana-neutral-700 uppercase dark:text-iwana-neutral-400"
              >
                {civilWeekdayShort(date)}
              </span>
              {onDayOpen ? (
                <button
                  type="button"
                  data-header-focus=""
                  data-col={colIndex}
                  tabIndex={activeCell.row === -1 && activeCell.col === colIndex ? 0 : -1}
                  aria-label={`Abrir día ${dayLabel}`}
                  onClick={() => onDayOpen(date)}
                  className={cn(
                    numberClass,
                    'focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none',
                  )}
                >
                  <span aria-hidden>{civilDayNumber(date)}</span>
                </button>
              ) : (
                <span aria-hidden className={numberClass}>
                  {civilDayNumber(date)}
                </span>
              )}
              <span
                aria-hidden
                className="text-xs font-semibold tabular-nums text-iwana-neutral-700 dark:text-iwana-neutral-300"
              >
                {eventCountLabel(total)}
              </span>
              {holiday ? (
                <span
                  aria-hidden
                  title={holiday}
                  className="max-w-full truncate rounded bg-warning-50 px-1 text-xs text-warning-700 dark:bg-warning-500/15 dark:text-warning-400"
                >
                  {holiday}
                </span>
              ) : null}
            </div>
          ),
        };
      });

  const rows: CalendarGridRow[] = isDay
    ? dayRows.map(({ resource, laneCount, load, count }) => {
        const over = load > CAPACITY_HOURS;
        const text = `${formatHours(load)} h de ${formatHours(CAPACITY_HOURS)} h`;
        const rowLabel = `${resource.name}, ${eventCountLabel(count).toLowerCase()}, ${text}${over ? ', sobre la capacidad' : ''}`;
        return {
          key: resource.id,
          // «N eventos» va en el nombre accesible y el `title` de la fila; la línea visible solo trae las horas (dueño).
          label: rowLabel,
          title: rowLabel,
          minHeight: Math.max(64, laneCount * DAY_LANE_PX + 8),
          className: 'border-b border-line',
          header: (
            <div className="flex h-full flex-col justify-center gap-1 px-2 py-1.5">
              <span
                title={resource.name}
                className="truncate text-sm font-semibold text-iwana-primary dark:text-white/90"
              >
                {resource.name}
              </span>
              <ProgressMeter
                compact
                value={(load / CAPACITY_HOURS) * 100}
                ariaLabel={`Carga de ${resource.name}`}
                tone={over ? 'error' : 'default'}
                valueText={over ? 'sobre la capacidad' : text}
              />
              <span
                className={cn(
                  'text-xs tabular-nums',
                  over
                    ? 'font-semibold text-error-700 dark:text-error-400'
                    : 'text-iwana-neutral-700 dark:text-iwana-neutral-300',
                )}
              >
                {text}
                {over ? ' · sobrecarga' : ''}
              </span>
            </div>
          ),
        };
      })
    : Array.from({ length: slotCount }, (_, slot) => {
        const minutes = slotMinutes(slot);
        // CA 17: la etiqueta de la hora actual vive en la columna fija de horas, no sobre los bloques.
        const nowHere =
          dates.includes(today) && nowMinutes >= minutes && nowMinutes < minutes + SLOT_MINUTES;
        // El rótulo de la hora ocupa [0, 16 px] bajo su línea y la etiqueta [-8, +8 px] sobre la suya: se
        // cruzan cuando (ahora - hora) cae entre -8 y 24 px (todo en rem, vale también con texto al 150 %).
        const nowFromHourPx = ((nowMinutes - minutes) * WEEK_SLOT_PX) / SLOT_MINUTES;
        const nearHour =
          dates.includes(today) &&
          nowFromHourPx > -NOW_LABEL_HALF_PX &&
          nowFromHourPx < HOUR_LABEL_PX + NOW_LABEL_HALF_PX;
        return {
          key: `slot-${slot}`,
          label: formatClock(minutes),
          // La fila de la etiqueta pasa sobre las vecinas (z-12) pero bajo la esquina (z-20).
          className: cn('h-8', nowHere && 'z-[12]'),
          minHeight: '2rem',
          header: (
            <>
              {nearHour && minutes % 60 === 0 ? null : hourLabel(minutes, 'block pr-2 text-right')}
              {nowHere ? (
                <span
                  aria-hidden
                  data-now-label=""
                  className="pointer-events-none absolute right-1 rounded-full bg-error-600 px-1.5 font-mono text-xs leading-4 text-white tabular-nums dark:bg-error-400 dark:text-dark-surface"
                  style={{
                    top: `calc(${rem(((nowMinutes - minutes) * WEEK_SLOT_PX) / SLOT_MINUTES)} - ${rem(NOW_LABEL_HALF_PX)})`,
                  }}
                >
                  {formatClock(nowMinutes)}
                </span>
              ) : null}
            </>
          ),
        };
      });

  const positionFor = (position: CalendarGridPosition) => {
    const slot = isDay ? position.col : position.row;
    return {
      slot,
      date: isDay ? (dates[0] as string) : (dates[position.col] as string),
      resourceId: isDay ? resources[position.row]?.id : undefined,
      minutes: slotMinutes(slot),
    };
  };

  /** Semana: lo enfocable de la columna a esa hora: el bloque o «+N» que la cubre, o la celda libre. */
  const weekTarget = (col: number, row: number): CalendarGridPosition => {
    const start = slotMinutes(row);
    const hit = (weekItems[col] ?? []).find(
      (item) => item.startMin < start + SLOT_MINUTES && item.endMin > start,
    );
    return hit ? { row: hit.row, col, item: hit.index } : { row, col };
  };

  const navigate: React.ComponentProps<typeof CalendarGrid>['navigate'] = isDay
    ? undefined
    : ({ key, ctrl, from }) => {
        const lastCol = dates.length - 1;
        const lastRow = slotCount - 1;
        const column = weekItems[from.col] ?? [];
        const k =
          from.row >= 0 && from.item !== undefined
            ? column.findIndex((item) => item.row === from.row && item.index === from.item)
            : -1;
        const header: CalendarGridPosition | undefined = onDayOpen
          ? { row: -1, col: from.col }
          : undefined;
        const at = (item: WeekItem | undefined, col = from.col) =>
          item ? { row: item.row, col, item: item.index } : undefined;
        const sideways = (col: number) =>
          from.row < 0 ? (onDayOpen ? { row: -1, col } : from) : weekTarget(col, from.row);
        switch (key) {
          case 'ArrowDown':
            if (from.row < 0) return at(column[0]) ?? { row: 0, col: from.col };
            if (k >= 0) return at(column[k + 1]) ?? from;
            return from.row >= lastRow ? from : weekTarget(from.col, from.row + 1);
          case 'ArrowUp':
            if (from.row < 0) return from;
            if (k > 0) return at(column[k - 1]);
            if (k === 0 || from.row === 0) return header ?? from;
            return weekTarget(from.col, from.row - 1);
          case 'ArrowLeft':
            return sideways(Math.max(0, from.col - 1));
          case 'ArrowRight':
            return sideways(Math.min(lastCol, from.col + 1));
          case 'Home':
            return ctrl ? weekTarget(0, 0) : sideways(0);
          default:
            return ctrl ? weekTarget(lastCol, lastRow) : sideways(lastCol);
        }
      };

  const renderCell = (
    position: CalendarGridPosition,
    { active, item: activeItem }: { active: boolean; item: number | undefined },
  ): CalendarGridCellContent => {
    const { slot, date, resourceId, minutes } = positionFor(position);
    const slotEnd = minutes + SLOT_MINUTES;
    const holiday = holidays?.[date];
    const hours = workHoursByDate?.[date] ?? workHours;
    const outside = minutes < hours.startMin || minutes >= hours.endMin;
    const disabledReason = isSlotDisabled?.({ date, minutes, resourceId }) || false;
    const disabled = disabledReason !== false;
    const isToday = date === today;
    const owner = isDay ? (resources[position.row]?.name ?? '') : civilDayLabel(date);
    const label = [
      `${owner}, ${formatClock(minutes)}`,
      outside ? 'fuera de horario' : null,
      holiday ? `festivo ${holiday}` : null,
      disabled ? (typeof disabledReason === 'string' ? disabledReason : 'no disponible') : null,
    ]
      .filter(Boolean)
      .join(', ');

    const nodes: React.ReactNode[] = [];
    let items = 0;
    // Día: la celda con bloques entrega el foco al primero; Semana: solo el elemento activo.
    const tabIndexFor = (index: number) =>
      active && (isDay ? (activeItem ?? 0) === index : activeItem === index) ? 0 : -1;
    const selected = (event: CalendarEvent) => event.id === selectedEventId;

    if (isDay) {
      for (const { slice, lane } of dayRows[position.row]?.items ?? []) {
        const start = slice.startMin;
        const end = Math.min(slice.endMin, rangeEnd);
        if (slotOf(start) !== slot) continue;
        nodes.push(
          <div
            key={slice.event.id}
            className="absolute z-[1]"
            style={{
              left: ((start - minutes) * DAY_SLOT_PX) / SLOT_MINUTES,
              top: 4 + lane * DAY_LANE_PX,
              width: ((end - start) * DAY_SLOT_PX) / SLOT_MINUTES - 2,
              height: DAY_BLOCK_PX,
            }}
          >
            <EventBlock
              data-grid-item=""
              tabIndex={tabIndexFor(items++)}
              view="day"
              state={slice.event.state}
              title={slice.event.title}
              time={sliceTime(slice)}
              technician={slice.event.technician}
              typeLabel={slice.event.typeLabel}
              typeIcon={slice.event.typeIcon}
              durationMinutes={slice.endMin - slice.startMin}
              selected={selected(slice.event)}
              className={cn(
                'h-full',
                !slice.span?.continued &&
                  eventDraggable?.(slice.event) &&
                  'pointer-fine:cursor-grab',
              )}
              data-event-id={slice.event.id}
              aria-keyshortcuts={eventKeyShortcuts?.(slice.event)}
              onKeyDown={
                onEventKeyDown ? (keyEvent) => onEventKeyDown(slice.event, keyEvent) : undefined
              }
              // Se arrastra desde el tramo de inicio: el de otro día está recortado.
              onPointerDown={
                !slice.span?.continued && eventDraggable?.(slice.event) && onEventPointerDown
                  ? (pointerEvent) => onEventPointerDown(slice.event, pointerEvent)
                  : undefined
              }
              onClick={() => onEventOpen?.(slice.event)}
            />
            {!slice.span && eventDraggable?.(slice.event) ? (
              <DragHandle
                edge="end"
                orientation="horizontal"
                data-event-resize={slice.event.id}
                onPointerDown={(pointerEvent) =>
                  onEventResizePointerDown?.(slice.event, pointerEvent)
                }
              />
            ) : null}
          </div>,
        );
      }
    } else {
      const lane: readonly ShownSlice[] = weekLanes.get(date) ?? [];
      const pxPerMin = WEEK_SLOT_PX / SLOT_MINUTES;
      lane.forEach((entry, i) => {
        const { slice } = entry;
        if (slotOf(slice.startMin) !== slot) return;
        const top = (slice.startMin - minutes) * pxPerMin;
        // Zona táctil de 44 px: mitad arriba y mitad abajo, recortada a la mitad del hueco con la vecina.
        const zone = (startMin: number, endMin: number) => {
          const need = Math.max(0, TOUCH_PX - (endMin - startMin) * pxPerMin);
          const gapBefore =
            i === 0 ? Infinity : (startMin - (lane[i - 1] as ShownSlice).slice.endMin) * pxPerMin;
          const next = lane[i + 1];
          const gapAfter = next ? (next.slice.startMin - endMin) * pxPerMin : Infinity;
          return {
            top: Math.min(need / 2, gapBefore / 2),
            bottom: Math.min(need / 2, gapAfter / 2),
          };
        };
        const hasHidden = entry.hidden.length > 0;
        nodes.push(
          <div
            key={slice.event.id}
            className="absolute left-0 z-[1]"
            style={{
              top: rem(top),
              height: rem(Math.max(16, (slice.endMin - slice.startMin) * pxPerMin - 2)),
              width: hasHidden ? `calc(100% - ${STRIP_PX + STRIP_GAP_PX}px)` : '100%',
            }}
          >
            <EventBlock
              data-grid-item=""
              tabIndex={tabIndexFor(items++)}
              view="week"
              state={slice.event.state}
              title={slice.event.title}
              time={sliceTime(slice)}
              technician={slice.event.technician}
              typeLabel={slice.event.typeLabel}
              durationMinutes={slice.endMin - slice.startMin}
              selected={selected(slice.event)}
              touchZone={zone(slice.startMin, slice.endMin)}
              className={cn(
                'h-full',
                !slice.span?.continued &&
                  eventDraggable?.(slice.event) &&
                  'pointer-fine:cursor-grab',
              )}
              data-event-id={slice.event.id}
              aria-keyshortcuts={eventKeyShortcuts?.(slice.event)}
              onKeyDown={
                onEventKeyDown ? (keyEvent) => onEventKeyDown(slice.event, keyEvent) : undefined
              }
              // Se arrastra desde el tramo de inicio: el de otro día está recortado.
              onPointerDown={
                !slice.span?.continued && eventDraggable?.(slice.event) && onEventPointerDown
                  ? (pointerEvent) => onEventPointerDown(slice.event, pointerEvent)
                  : undefined
              }
              onClick={() => onEventOpen?.(slice.event)}
            />
            {!slice.span && eventDraggable?.(slice.event) ? (
              <DragHandle
                edge="end"
                orientation="vertical"
                data-event-resize={slice.event.id}
                onPointerDown={(pointerEvent) =>
                  onEventResizePointerDown?.(slice.event, pointerEvent)
                }
              />
            ) : null}
          </div>,
        );
        if (hasHidden) {
          const zoneStrip = zone(slice.startMin, entry.stripEndMin);
          nodes.push(
            <button
              key={`${slice.event.id}-more`}
              type="button"
              data-grid-item=""
              tabIndex={tabIndexFor(items++)}
              aria-label={hiddenEventsLabel(entry, date)}
              title={hiddenEventsLabel(entry, date)}
              onClick={() => onDayOpen?.(date)}
              className="absolute right-0 z-[1] rounded-lg border border-line-control bg-iwana-surface-soft text-xs font-semibold text-iwana-neutral-800 tabular-nums focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none dark:bg-dark-surface-3 dark:text-iwana-neutral-300"
              style={{
                top: rem(top),
                width: STRIP_PX,
                height: rem(Math.max(16, (entry.stripEndMin - slice.startMin) * pxPerMin - 2)),
              }}
            >
              <span
                aria-hidden
                className="absolute inset-x-0 hidden pointer-coarse:block"
                style={{ top: rem(-zoneStrip.top), bottom: rem(-zoneStrip.bottom) }}
              />
              <span aria-hidden>+{entry.hidden.length}</span>
            </button>,
          );
        }
      });
    }

    if (draft && draft.date === date && draft.resourceId === resourceId) {
      const start = Math.max(draft.startMin, rangeStart);
      const end = Math.min(draft.endMin, rangeEnd);
      if (end > start && slotOf(start) === slot) {
        const px = isDay ? DAY_SLOT_PX : WEEK_SLOT_PX;
        nodes.push(
          <div
            key="draft"
            ref={draftWrapper}
            onFocus={() => {
              draftHadFocus.current = true;
            }}
            onBlur={(event) => {
              if (event.relatedTarget) draftHadFocus.current = false;
            }}
            className="absolute z-[2]"
            style={
              isDay
                ? {
                    left: ((start - minutes) * px) / SLOT_MINUTES,
                    top: 4,
                    width: ((end - start) * px) / SLOT_MINUTES - 2,
                    height: DAY_BLOCK_PX,
                  }
                : {
                    left: 0,
                    right: 0,
                    top: rem(((start - minutes) * px) / SLOT_MINUTES),
                    height: rem(((end - start) * px) / SLOT_MINUTES - 2),
                  }
            }
          >
            {draft.node}
          </div>,
        );
      }
    }

    // Línea de hora actual: solo hoy y solo en su franja (aria-hidden).
    if (isToday && nowMinutes >= minutes && nowMinutes < slotEnd) {
      const px = isDay ? DAY_SLOT_PX : WEEK_SLOT_PX;
      const offset = ((nowMinutes - minutes) * px) / SLOT_MINUTES;
      nodes.push(
        isDay ? (
          <span
            key="now"
            aria-hidden
            className="pointer-events-none absolute inset-y-0 z-[3] w-0.5 bg-error-600 dark:bg-error-400"
            style={{ left: offset }}
          >
            {position.row === 0 ? (
              <span className="absolute -top-0.5 -left-1 size-2.5 rounded-full bg-error-600 dark:bg-error-400" />
            ) : null}
          </span>
        ) : (
          <span
            key="now"
            aria-hidden
            className="pointer-events-none absolute inset-x-0 z-[3] h-0.5 bg-error-600 dark:bg-error-400"
            style={{ top: rem(offset) }}
          >
            <span className="absolute -top-1 -left-1 size-2.5 rounded-full bg-error-600 dark:bg-error-400" />
          </span>
        ),
      );
    }

    return {
      label,
      disabled,
      ariaDisabled: disabled && items === 0,
      hasBlock: isDay && items > 0,
      content: nodes,
      className: cn(
        'border-b border-l',
        minutes % 60 === 0 ? 'border-line-subtle' : 'border-dashed border-line-subtle',
        isToday && !isDay && 'bg-iwana-primary-50/70 dark:bg-iwana-primary-300/6',
        outside && HATCH,
        holiday && !outside && 'bg-warning-50/50 dark:bg-warning-500/10',
        disabled
          ? 'bg-iwana-neutral-100/60 dark:bg-dark-surface-3/40'
          : 'hover:bg-iwana-primary-100/60 dark:hover:bg-iwana-primary-300/10',
      ),
    };
  };

  const dayHoliday = isDay ? holidays?.[dates[0] ?? ''] : undefined;

  return (
    <CalendarGrid
      view={view}
      aria-label={
        ariaLabel ?? (isDay ? 'Agenda del día por técnico' : 'Agenda de la semana por hora')
      }
      aria-describedby={ariaDescribedBy}
      columns={columns}
      rows={rows}
      rowHeaders
      cornerLabel={isDay ? 'Técnico' : 'Hora'}
      cornerClassName={cn(
        isDay ? 'h-12 border-b border-line' : 'min-h-16 border-b border-line-subtle',
        dayHoliday && 'flex items-center px-2',
      )}
      cornerContent={
        dayHoliday ? (
          <span
            aria-hidden
            title={dayHoliday}
            className="min-w-0 truncate rounded bg-warning-50 px-1 text-xs text-warning-700 dark:bg-warning-500/15 dark:text-warning-400"
          >
            {dayHoliday}
          </span>
        ) : undefined
      }
      template={
        isDay
          ? `${rem(RESOURCE_COLUMN_PX)} repeat(${slotCount}, ${DAY_SLOT_PX}px)`
          : `${rem(HOURS_COLUMN_PX)} repeat(${dates.length}, minmax(9rem, 1fr))`
      }
      minWidth={
        isDay
          ? `calc(${rem(RESOURCE_COLUMN_PX)} + ${slotCount * DAY_SLOT_PX}px)`
          : `calc(${rem(HOURS_COLUMN_PX)} + ${dates.length * 9}rem)`
      }
      activeCell={activeCell}
      onActiveCellChange={onActiveCellChange}
      onRangeStep={onRangeStep}
      navigate={navigate}
      initialScroll={initialScroll}
      onCellActivate={(position) => {
        const { date, resourceId, minutes } = positionFor(position);
        // Con un bloque la celda no declara `aria-disabled`: el bloqueo se aplica aquí.
        if (isSlotDisabled?.({ date, minutes, resourceId })) return;
        onSlotActivate?.({ date, minutes, resourceId });
      }}
      onCellDrop={
        onSlotDrop
          ? (position, event) => {
              const { date, resourceId, minutes } = positionFor(position);
              onSlotDrop({ date, minutes, resourceId }, event.dataTransfer);
            }
          : undefined
      }
      renderCell={renderCell}
      status={status}
      empty={empty}
      error={error}
      announcement={live}
      className={cn(
        'max-h-[70vh] rounded-2xl border border-line bg-white dark:bg-dark-surface-2',
        className,
      )}
    />
  );
}
