import { zonedParts, type ZonedParts } from '@iwana/shared';

const INSTALLATION_START_MINUTES = 7 * 60;
const INSTALLATION_END_MINUTES = 18 * 60;

export interface OperatingTimeWindow {
  startTime: string;
  endTime: string;
}

// Invalida => null; zona invalida sigue lanzando RangeError. Formateador cacheado por zona en @iwana/shared.
function toLocalDateTimeParts(date: Date, timeZone: string): ZonedParts | null {
  return Number.isNaN(date.getTime()) ? null : zonedParts(date, timeZone);
}

export function getLocalDateString(date: Date, timeZone: string): string | null {
  const localDate = toLocalDateTimeParts(date, timeZone);

  if (!localDate) {
    return null;
  }

  return localDate.date;
}

export function isScheduleRangeWithinOperatingWindow(
  startAt: Date,
  endAt: Date,
  timeZone: string,
  window: OperatingTimeWindow,
): boolean {
  const localStart = toLocalDateTimeParts(startAt, timeZone);
  const localEnd = toLocalDateTimeParts(endAt, timeZone);

  if (!localStart || !localEnd) {
    return false;
  }

  const startMinutes = localStart.minutes;
  const endMinutes = localEnd.minutes;
  const windowStartMinutes = toClockMinutes(window.startTime);
  const windowEndMinutes = toClockMinutes(window.endTime);
  const isSameLocalDay = localStart.date === localEnd.date;

  return (
    isSameLocalDay &&
    windowStartMinutes !== null &&
    windowEndMinutes !== null &&
    startMinutes >= windowStartMinutes &&
    endMinutes <= windowEndMinutes
  );
}

export function isInstallationScheduleWithinBusinessHours(
  startAt: Date,
  endAt: Date,
  timeZone: string,
): boolean {
  return isScheduleRangeWithinOperatingWindow(startAt, endAt, timeZone, {
    startTime: toClockString(INSTALLATION_START_MINUTES),
    endTime: toClockString(INSTALLATION_END_MINUTES),
  });
}

function toClockMinutes(value: string): number | null {
  const [hours, minutes] = value.split(':');
  const parsedHours = Number(hours);
  const parsedMinutes = Number(minutes);

  if (!Number.isInteger(parsedHours) || !Number.isInteger(parsedMinutes)) {
    return null;
  }

  return parsedHours * 60 + parsedMinutes;
}

function toClockString(totalMinutes: number): string {
  const hours = Math.floor(totalMinutes / 60)
    .toString()
    .padStart(2, '0');
  const minutes = (totalMinutes % 60).toString().padStart(2, '0');
  return `${hours}:${minutes}`;
}
