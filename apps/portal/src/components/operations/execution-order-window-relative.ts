// apps/portal/src/components/operations/execution-order-window-relative.ts
//
// Ventana planificada de la bandeja de OT en forma relativa (spec 2026-11-19
// bandeja con colas §3 E): «Hoy 14:00», «Mañana 9:00» o la fecha de inicio si
// está más lejos. El intervalo exacto se muestra en el aviso de la ventana. La ausencia de ventana
// no pasa por aquí: su texto vive en `execution-order-window-copy.ts` (E4).
// El día y la hora son los de la empresa (`timeZone`), no los del navegador, igual que el
// «Hoy» que el servidor resuelve para la cola. Sin zona no se pinta hora.
import { addCivilDays } from '@iwana/shared';
import { dayKeyOf, formatInstant, TIME_UNAVAILABLE_LABEL, todayKey } from '@/lib/agenda-time';
import { formatTaskDateTime } from './operations-labels';

const CLOCK_24H = { hour: 'numeric', minute: '2-digit', hourCycle: 'h23' } as const;

export interface ExecutionOrderWindowText {
  /** Texto visible de la celda. */
  label: string;
  /** Intervalo exacto para el aviso de la ventana. */
  title: string;
  /** P-1: fin visible en la tarjeta móvil («hasta 16:00» o la fecha si cambia
   * de día); nulo si no hay fin distinto del inicio. */
  endLabel: string | null;
}

export function formatExecutionOrderWindow(
  window: { startAt: string; endAt?: string | null },
  timeZone: string | null,
  now: Date = new Date(),
): ExecutionOrderWindowText {
  if (!timeZone) {
    return { label: TIME_UNAVAILABLE_LABEL, title: TIME_UNAVAILABLE_LABEL, endLabel: null };
  }
  const start = new Date(window.startAt);
  const exactStart = formatTaskDateTime(window.startAt, timeZone);
  const title =
    window.endAt && window.endAt !== window.startAt
      ? `${exactStart} – ${formatTaskDateTime(window.endAt, timeZone)}`
      : exactStart;

  const end = window.endAt && window.endAt !== window.startAt ? new Date(window.endAt) : null;
  const endLabel =
    end && !Number.isNaN(end.getTime())
      ? `hasta ${
          !Number.isNaN(start.getTime()) && dayKeyOf(end, timeZone) === dayKeyOf(start, timeZone)
            ? formatInstant(end, timeZone, CLOCK_24H)
            : formatTaskDateTime(window.endAt as string, timeZone)
        }`
      : null;

  if (Number.isNaN(start.getTime())) {
    return { label: exactStart, title, endLabel };
  }

  const today = todayKey(timeZone, now);
  const startDay = dayKeyOf(start, timeZone);
  const time = formatInstant(start, timeZone, CLOCK_24H);
  const label =
    startDay === today
      ? `Hoy ${time}`
      : startDay === addCivilDays(today, 1)
        ? `Mañana ${time}`
        : exactStart;
  return { label, title, endLabel };
}
