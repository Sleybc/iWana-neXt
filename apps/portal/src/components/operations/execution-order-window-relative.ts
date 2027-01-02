// apps/portal/src/components/operations/execution-order-window-relative.ts
//
// Ventana planificada de la bandeja de OT como celda de hora (contrato DS §3.28): el día («Hoy»,
// «Mañana», «Ayer» o la fecha) y el intervalo `hh:mm–hh:mm`; si la ventana cruza de día, el fin
// lleva también el suyo. La ausencia de ventana no pasa por aquí: su texto vive en
// `execution-order-window-copy.ts` (E4). El día y la hora son los de la empresa (`timeZone`), no
// los del navegador, igual que el «Hoy» que el servidor resuelve para la cola. Sin zona no se
// pinta hora.
import { addCivilDays } from '@iwana/shared';
import { dayKeyOf, formatInstant, TIME_UNAVAILABLE_LABEL, todayKey } from '@/lib/agenda-time';
import { formatTaskDateTime } from './operations-labels';

const CLOCK_24H = { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' } as const;

export interface ExecutionOrderWindowText {
  /** Día de inicio. */
  day: string;
  /** Intervalo en 24 h; nulo si no se puede decir la hora. */
  time: string | null;
}

export function formatExecutionOrderWindow(
  window: { startAt: string; endAt?: string | null },
  timeZone: string | null,
  now: Date = new Date(),
): ExecutionOrderWindowText {
  if (!timeZone) return { day: TIME_UNAVAILABLE_LABEL, time: null };
  const start = new Date(window.startAt);
  if (Number.isNaN(start.getTime())) {
    return { day: formatTaskDateTime(window.startAt, timeZone), time: null };
  }

  const today = todayKey(timeZone, now);
  const dayLabel = (date: Date) => {
    const key = dayKeyOf(date, timeZone);
    if (key === today) return 'Hoy';
    if (key === addCivilDays(today, 1)) return 'Mañana';
    if (key === addCivilDays(today, -1)) return 'Ayer';
    return formatInstant(date, timeZone, { dateStyle: 'medium' });
  };
  const clock = (date: Date) => formatInstant(date, timeZone, CLOCK_24H);

  const end = window.endAt && window.endAt !== window.startAt ? new Date(window.endAt) : null;
  let time = clock(start);
  if (end && !Number.isNaN(end.getTime())) {
    const sameDay = dayKeyOf(end, timeZone) === dayKeyOf(start, timeZone);
    time += `–${sameDay ? '' : `${dayLabel(end)} `}${clock(end)}`;
  }
  return { day: dayLabel(start), time };
}
