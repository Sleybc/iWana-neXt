// Fechas del Historial: el día es el del navegador, el mismo con el que la tabla pinta las fechas.

/** `YYYY-MM-DD` del día local. */
export function toLocalDay(date: Date | undefined): string {
  if (!date) return '';
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function fromLocalDay(value: string): Date | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return undefined;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  // «2026-02-31» no es un día.
  return toLocalDay(date) === value ? date : undefined;
}

export function localDayStartIso(value: string): string | undefined {
  return fromLocalDay(value)?.toISOString();
}

export function localDayEndIso(value: string): string | undefined {
  const date = fromLocalDay(value);
  date?.setHours(23, 59, 59, 999);
  return date?.toISOString();
}

/** Enlace al Historial que incluye el cambio más antiguo de la lista desde la que se llega. */
export function auditHistoryHref(dateTimes: readonly string[]): string {
  const times = dateTimes.map((value) => Date.parse(value)).filter((time) => !Number.isNaN(time));
  if (times.length === 0) return '/audit-logs';
  return `/audit-logs?from=${toLocalDay(new Date(Math.min(...times)))}`;
}
