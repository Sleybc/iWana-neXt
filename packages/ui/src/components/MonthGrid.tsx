'use client';

import * as React from 'react';
import {
  civilDayLabel,
  civilDayNumber,
  civilWeekdayShort,
  eventCountLabel,
  sliceTime,
  monthMatrix,
  slicesOfDay,
  todayKey,
  type CalendarEvent,
} from '../lib/calendar-time';
import { cn } from '../lib/utils';
import {
  CalendarGrid,
  type CalendarGridCellContent,
  type CalendarGridPosition,
  type CalendarGridStatus,
} from './CalendarGrid';
import { EventBlock } from './EventBlock';

/**
 * MonthGrid — vista Mes de la Agenda (contrato DS 2026-12-08 §3.19 y §3.41.14): 6 × 7, celda de
 * `min-h-28` con hasta 3 chips y «+n más» que abre el día en Día. Sin arrastre. Los días de otro
 * mes van sobre `iwana-surface-soft` (oscuro `dark-surface-3`). Recibe `timeZone` por prop.
 */
export const MONTH_MAX_CHIPS = 3;
const WEEKDAYS = [
  '2026-12-14',
  '2026-12-15',
  '2026-12-16',
  '2026-12-17',
  '2026-12-18',
  '2026-12-19',
  '2026-12-20',
];

export interface MonthGridProps {
  /** Cualquier fecha civil del mes que se muestra. */
  anchor: string;
  timeZone: string;
  events: readonly CalendarEvent[];
  now?: Date | undefined;
  holidays?: Readonly<Record<string, string>> | undefined;
  activeCell: CalendarGridPosition;
  onActiveCellChange: (position: CalendarGridPosition) => void;
  /** Visita con el detalle abierto. */
  selectedEventId?: string | undefined;
  onEventOpen?: ((event: CalendarEvent) => void) | undefined;
  /** El día, «+n más» y Enter en la celda abren el día en vista Día. */
  onDayOpen?: ((date: string) => void) | undefined;
  onRangeStep?: ((direction: -1 | 1) => void) | undefined;
  status?: CalendarGridStatus | undefined;
  empty?: React.ReactNode;
  error?: React.ReactNode;
  announcement?: string | undefined;
  'aria-label'?: string | undefined;
  'aria-describedby'?: string | undefined;
  className?: string | undefined;
}

export function MonthGrid({
  anchor,
  timeZone,
  events,
  now,
  holidays,
  activeCell,
  onActiveCellChange,
  selectedEventId,
  onEventOpen,
  onDayOpen,
  onRangeStep,
  status = 'ready',
  empty,
  error,
  announcement,
  'aria-label': ariaLabel = 'Agenda del mes',
  'aria-describedby': ariaDescribedBy,
  className,
}: MonthGridProps) {
  const weeks = React.useMemo(() => monthMatrix(anchor), [anchor]);
  const today = todayKey(now ?? new Date(), timeZone);
  const month = anchor.slice(0, 7);
  const byDate = React.useMemo(() => {
    const map = new Map<string, ReturnType<typeof slicesOfDay>>();
    for (const date of weeks.flat()) map.set(date, slicesOfDay(events, date, timeZone));
    return map;
  }, [weeks, events, timeZone]);

  const columns = WEEKDAYS.map((date) => ({
    key: date,
    label: civilDayLabel(date).split(' ')[0] as string,
    className: 'px-2 py-2 text-left',
    header: (
      <span
        aria-hidden
        className="text-xs font-medium text-iwana-neutral-700 uppercase dark:text-iwana-neutral-400"
      >
        {civilWeekdayShort(date)}
      </span>
    ),
  }));
  const rows = weeks.map((week) => ({
    key: week[0] as string,
    label: `Semana del ${week[0]}`,
  }));

  const renderCell = ({ row, col }: CalendarGridPosition): CalendarGridCellContent => {
    const date = weeks[row]?.[col] as string;
    const slices = byDate.get(date) ?? [];
    const inMonth = date.startsWith(month);
    const isToday = date === today;
    const holiday = holidays?.[date];
    const extra = slices.length - MONTH_MAX_CHIPS;
    const dayLabel = civilDayLabel(date);
    return {
      label: [
        dayLabel,
        isToday ? 'hoy' : null,
        slices.length === 0 ? 'sin eventos' : eventCountLabel(slices.length),
        holiday ? `festivo ${holiday}` : null,
        inMonth ? null : 'fuera del mes',
      ]
        .filter(Boolean)
        .join(', '),
      hasBlock: false,
      className: cn(
        'min-h-28 border-b border-l border-line-subtle p-1',
        !inMonth && 'bg-iwana-surface-soft dark:bg-dark-surface-3',
        isToday && 'bg-iwana-primary-50/70 dark:bg-iwana-primary-300/6',
        'hover:bg-iwana-primary-100/60 dark:hover:bg-iwana-primary-300/10',
      ),
      content: (
        <div className="flex flex-col gap-0.5">
          <div className="flex items-center gap-1">
            <button
              type="button"
              tabIndex={-1}
              aria-label={`Abrir día ${dayLabel}`}
              onClick={() => onDayOpen?.(date)}
              className={cn(
                'grid size-6 place-items-center rounded-full text-xs font-semibold tabular-nums',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus',
                isToday
                  ? 'bg-iwana-primary text-white'
                  : inMonth
                    ? 'text-iwana-primary dark:text-white/90'
                    : 'text-iwana-neutral-700 dark:text-iwana-neutral-400',
              )}
            >
              <span aria-hidden>{civilDayNumber(date)}</span>
            </button>
            {holiday ? (
              <span
                aria-hidden
                title={holiday}
                className="min-w-0 truncate rounded bg-warning-50 px-1 text-xs text-warning-700 dark:bg-warning-500/15 dark:text-warning-400"
              >
                {holiday}
              </span>
            ) : null}
            {extra > 0 ? (
              <button
                type="button"
                tabIndex={-1}
                aria-label={`${extra} ${extra === 1 ? 'evento más' : 'eventos más'} el ${dayLabel}. Abre el día`}
                title={`${extra} ${extra === 1 ? 'evento más' : 'eventos más'} el ${dayLabel}. Abre el día`}
                onClick={() => onDayOpen?.(date)}
                className="ml-auto h-6 shrink-0 rounded-lg px-1.5 text-left text-xs font-semibold text-iwana-primary underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus dark:text-iwana-primary-200"
              >
                <span aria-hidden>+{extra} más</span>
              </button>
            ) : null}
          </div>
          {slices.slice(0, MONTH_MAX_CHIPS).map((slice) => (
            <EventBlock
              key={slice.event.id}
              compact
              selected={slice.event.id === selectedEventId}
              tabIndex={-1}
              state={slice.event.state}
              title={slice.event.title}
              time={sliceTime(slice)}
              technician={slice.event.technician}
              typeLabel={slice.event.typeLabel}
              onClick={() => onEventOpen?.(slice.event)}
            />
          ))}
        </div>
      ),
    };
  };

  return (
    <CalendarGrid
      view="month"
      aria-label={ariaLabel}
      aria-describedby={ariaDescribedBy}
      columns={columns}
      rows={rows}
      template="repeat(7, minmax(0, 1fr))"
      linear
      activeCell={activeCell}
      onActiveCellChange={onActiveCellChange}
      onCellActivate={({ row, col }) => onDayOpen?.(weeks[row]?.[col] as string)}
      onRangeStep={onRangeStep}
      renderCell={renderCell}
      status={status}
      empty={empty}
      error={error}
      announcement={announcement}
      className={cn('rounded-2xl border border-line bg-white dark:bg-dark-surface-2', className)}
    />
  );
}
