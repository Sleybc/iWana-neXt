import { WfmWorkType } from '@iwana/shared';
import type { WfmOperatingWindowResult } from '@/lib/api-client';
import { buildZonedWindow, dayKeyOf, minutesOfDay, timeOfDay, toZonedIso } from '@/lib/agenda-time';

type QuickDurationOption = {
  label: string;
  minutes: number;
};

export type TimeOption = {
  value: string;
  label: string;
};

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

const LOCAL_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const HOUR_MS = 3_600_000;

export const QUICK_DURATION_OPTIONS: QuickDurationOption[] = [
  { label: '45 min', minutes: 45 },
  { label: '1 h', minutes: 60 },
  { label: '1 h 30 min', minutes: 90 },
  { label: '2 h', minutes: 120 },
  { label: '2 h 30 min', minutes: 150 },
  { label: '3 h', minutes: 180 },
];

export const SCHEDULE_TIME_OPTIONS: TimeOption[] = Array.from({ length: 24 * 4 }, (_, index) => {
  const totalMinutes = index * 15;
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  const value = `${pad(hours)}:${pad(minutes)}`;

  return { value, label: value };
});

function toMinutes(value: string | null | undefined): number | null {
  if (!value) {
    return null;
  }

  const [hoursPart, minutesPart] = value.split(':');
  const hours = Number(hoursPart);
  const minutes = Number(minutesPart);

  if (!Number.isFinite(hours) || !Number.isFinite(minutes)) {
    return null;
  }

  return hours * 60 + minutes;
}

export function getScheduleTimeOptionsForWorkType(
  type?: WfmWorkType | null,
  operatingWindow?: WfmOperatingWindowResult | null,
  durationMinutes = 0,
): TimeOption[] {
  if (type !== WfmWorkType.INSTALLATION) {
    return SCHEDULE_TIME_OPTIONS;
  }

  if (!operatingWindow) {
    return SCHEDULE_TIME_OPTIONS;
  }

  if (operatingWindow.status !== 'OPEN' || !operatingWindow.startTime || !operatingWindow.endTime) {
    return [];
  }

  const startMinutes = toMinutes(operatingWindow.startTime);
  const endMinutes = toMinutes(operatingWindow.endTime);

  if (startMinutes === null || endMinutes === null) {
    return [];
  }

  return SCHEDULE_TIME_OPTIONS.filter((option) => {
    const optionMinutes = toMinutes(option.value);

    if (optionMinutes === null) {
      return false;
    }

    const effectiveDuration =
      Number.isFinite(durationMinutes) && durationMinutes > 0 ? durationMinutes : 0;

    return optionMinutes >= startMinutes && optionMinutes + effectiveDuration <= endMinutes;
  });
}

export function isScheduleWindowAllowedForWorkType(
  type: WfmWorkType,
  scheduleWindow: {
    startAt: Date;
    endAt: Date;
  } | null,
  operatingWindow: WfmOperatingWindowResult | null | undefined,
  timeZone: string,
): boolean {
  if (!scheduleWindow) {
    return true;
  }

  if (type !== WfmWorkType.INSTALLATION) {
    return true;
  }

  if (
    !operatingWindow ||
    operatingWindow.status !== 'OPEN' ||
    !operatingWindow.startTime ||
    !operatingWindow.endTime
  ) {
    return false;
  }

  const allowedStartMinutes = toMinutes(operatingWindow.startTime);
  const allowedEndMinutes = toMinutes(operatingWindow.endTime);
  const startMinutes = minutesOfDay(scheduleWindow.startAt, timeZone);
  const endMinutes = minutesOfDay(scheduleWindow.endAt, timeZone);

  if (allowedStartMinutes === null || allowedEndMinutes === null) {
    return false;
  }

  return (
    dayKeyOf(scheduleWindow.startAt, timeZone) === dayKeyOf(scheduleWindow.endAt, timeZone) &&
    startMinutes >= allowedStartMinutes &&
    endMinutes <= allowedEndMinutes
  );
}

export function getDefaultDurationForWorkType(type: WfmWorkType): number {
  switch (type) {
    case WfmWorkType.INSTALLATION:
      return 120;
    case WfmWorkType.MAINTENANCE:
      return 90;
    case WfmWorkType.SUPPORT:
      return 60;
    default:
      return 60;
  }
}

/** Inicio por defecto: la hora en punto de la empresa, `offsetHours` horas después de `now`. */
export function buildDefaultScheduleStart(
  offsetHours: number,
  timeZone: string,
  now: Date = new Date(),
): {
  scheduledDateLocal: string;
  scheduledStartTimeLocal: string;
} {
  const sinceHourStartMs = (minutesOfDay(now, timeZone) % 60) * 60_000 + (now.getTime() % 60_000);
  const start = new Date(now.getTime() - sinceHourStartMs + offsetHours * HOUR_MS);

  return {
    scheduledDateLocal: dayKeyOf(start, timeZone),
    scheduledStartTimeLocal: timeOfDay(start, timeZone),
  };
}

/** Día de la empresa del instante; una fecha `YYYY-MM-DD` se devuelve tal cual. */
export function toLocalDateValue(value: string | Date, timeZone: string): string {
  if (typeof value === 'string' && LOCAL_DATE_PATTERN.test(value)) {
    return value;
  }

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return '';
  }

  return dayKeyOf(date, timeZone);
}

export function toLocalDateTimeParts(
  value: string | Date | null | undefined,
  timeZone: string,
): {
  dateLocal: string;
  timeLocal: string;
} {
  if (!value) {
    return { dateLocal: '', timeLocal: '' };
  }

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return { dateLocal: '', timeLocal: '' };
  }

  return {
    dateLocal: dayKeyOf(date, timeZone),
    timeLocal: timeOfDay(date, timeZone),
  };
}

/** Hora `HH:mm` de la empresa del instante. */
export function toLocalTimeValue(value: string | Date, timeZone: string): string {
  return timeOfDay(new Date(value), timeZone);
}

export function deriveDurationMinutes(start: string | Date, end: string | Date): number {
  const startAt = new Date(start).getTime();
  const endAt = new Date(end).getTime();

  if (Number.isNaN(startAt) || Number.isNaN(endAt) || endAt <= startAt) {
    return 0;
  }

  return Math.round((endAt - startAt) / 60000);
}

export const SCHEDULE_PAST_NOT_ALLOWED_MESSAGE =
  'No se pueden agendar tareas en una fecha u hora anterior al momento actual';

export function isScheduleStartInPast(
  scheduledStartAt: Date | string,
  referenceDate: Date = new Date(),
): boolean {
  const startMs = new Date(scheduledStartAt).getTime();

  if (!Number.isFinite(startMs)) {
    return true;
  }

  return startMs < referenceDate.getTime();
}

export function isScheduleDaySlotInPast(
  dayKey: string,
  timeValue: string,
  timeZone: string,
  referenceDate: Date = new Date(),
): boolean {
  const window = buildScheduleWindow(dayKey, timeValue, 15, timeZone);

  if (!window) {
    return true;
  }

  return isScheduleStartInPast(window.startAt, referenceDate);
}

/** Ventana de la visita desde la pared de la empresa; el fin es inicio + duración en milisegundos. */
export function buildScheduleWindow(
  scheduledDateLocal: string,
  scheduledStartTimeLocal: string,
  durationMinutes: number,
  timeZone: string,
): {
  startAt: Date;
  endAt: Date;
} | null {
  return buildZonedWindow(scheduledDateLocal, scheduledStartTimeLocal, durationMinutes, timeZone);
}

export function toIsoFromLocalDateAndTime(
  dateLocal: string | undefined,
  timeLocal: string | undefined,
  timeZone: string,
): string | undefined {
  return toZonedIso(dateLocal, timeLocal, timeZone);
}

/** Franja de una agenda manual desde la pared de la empresa; `null` si falta hora o dura menos de 15 min. */
export function toManualSchedulePayload(
  draft: { date: string; startTime: string; duration: string } | null | undefined,
  timeZone: string,
): { scheduledStartAt: string; scheduledEndAt: string } | null {
  const durationMinutes = Number(draft?.duration);
  if (!draft?.startTime || !Number.isFinite(durationMinutes) || durationMinutes < 15) {
    return null;
  }
  const window = buildScheduleWindow(draft.date, draft.startTime, durationMinutes, timeZone);
  return window
    ? {
        scheduledStartAt: window.startAt.toISOString(),
        scheduledEndAt: window.endAt.toISOString(),
      }
    : null;
}
