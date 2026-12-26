import * as React from 'react';
import { addCivilDays } from '@iwana/shared';
import {
  civilDayLabel,
  eventCountLabel,
  sliceTime,
  slicesOfDay,
  todayKey,
  type CalendarEvent,
  type DaySlice,
} from '../lib/calendar-time';
import { Badge } from './Badge';
import { EventBlock, eventBlockLabel } from './EventBlock';

/**
 * AgendaDayList — lista por día de la Agenda en celular (contrato DS 2026-12-08 §3.19 y §3.41.14:
 * bajo `md` no hay rejilla ni selector de vista). Un encabezado por día con su total y una
 * tarjeta por visita (`EventBlock view="list"`). Recibe `timeZone` por prop. El contrato la
 * asigna a B11 en la tabla de §3.41.14; se construye aquí por encargo.
 */
export interface AgendaDayListProps {
  /** Fechas civiles del rango, en orden. */
  dates: readonly string[];
  timeZone: string;
  events: readonly CalendarEvent[];
  now?: Date | undefined;
  /** Festivos por fecha civil → nombre. */
  holidays?: Readonly<Record<string, string>> | undefined;
  onEventOpen?: ((event: CalendarEvent) => void) | undefined;
  'aria-label'?: string | undefined;
}

/** Qué le falta a la hora para entenderse en una visita que toca más de un día. */
function spanNote({ date, span }: DaySlice, today: string): string | null {
  if (!span) return null;
  const notes = [
    span.continued
      ? date === today && span.from === addCivilDays(date, -1)
        ? 'Desde ayer'
        : `Desde el ${civilDayLabel(span.from)}`
      : null,
    span.to > date
      ? date === today && span.to === addCivilDays(date, 1)
        ? 'Hasta mañana'
        : `Hasta el ${civilDayLabel(span.to)}`
      : null,
  ];
  return notes.filter(Boolean).join('. ');
}

export function AgendaDayList({
  dates,
  timeZone,
  events,
  now,
  holidays,
  onEventOpen,
  'aria-label': ariaLabel = 'Agenda por día',
}: AgendaDayListProps) {
  const today = todayKey(now ?? new Date(), timeZone);
  return (
    <ul aria-label={ariaLabel} className="space-y-4">
      {dates.map((date) => {
        const slices = slicesOfDay(events, date, timeZone);
        const holiday = holidays?.[date];
        return (
          <li key={date} className="space-y-2">
            <h3 className="flex items-baseline justify-between gap-2 text-sm font-semibold text-iwana-primary dark:text-white/90">
              <span className="flex flex-wrap items-center gap-2">
                {civilDayLabel(date)}
                {date === today ? <Badge variant="primary">Hoy</Badge> : null}
                {holiday ? <Badge variant="warning">{holiday}</Badge> : null}
              </span>
              <span className="text-xs font-semibold tabular-nums text-iwana-neutral-700 dark:text-iwana-neutral-300">
                {eventCountLabel(slices.length)}
              </span>
            </h3>
            {slices.length > 0 ? (
              <ul className="space-y-2">
                {slices.map((slice) => {
                  const { event } = slice;
                  const time = sliceTime(slice);
                  const note = spanNote(slice, today);
                  return (
                    <li key={event.id} className="flex items-start gap-2">
                      {/* Hora de inicio y fin a la izquierda (mono, 48 px = 3 rem); el nombre de la tarjeta ya la dice. */}
                      <span
                        aria-hidden
                        className="flex w-12 shrink-0 flex-col pt-2 font-mono text-xs font-medium tabular-nums text-iwana-neutral-700 dark:text-iwana-neutral-400"
                      >
                        <span>{time.start}</span>
                        <span>{time.end}</span>
                      </span>
                      <div className="min-w-0 flex-1">
                        <EventBlock
                          view="list"
                          state={event.state}
                          title={event.title}
                          time={time}
                          technician={event.technician}
                          typeLabel={event.typeLabel}
                          {...(note
                            ? {
                                'aria-label': `${eventBlockLabel({ ...event, time })}, ${note.toLowerCase()}`,
                              }
                            : {})}
                          className="w-full pointer-coarse:min-h-11"
                          data-event-id={event.id}
                          onClick={() => onEventOpen?.(event)}
                        />
                        {note ? (
                          <p
                            aria-hidden
                            className="mt-1 text-xs font-medium text-iwana-neutral-700 dark:text-iwana-neutral-400"
                          >
                            {note}
                          </p>
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-300">
                Sin visitas.
              </p>
            )}
          </li>
        );
      })}
    </ul>
  );
}
