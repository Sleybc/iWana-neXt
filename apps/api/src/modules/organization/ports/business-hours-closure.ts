import { WFM_CALENDAR_CLOSURES_MAX_DAYS, type WfmCalendarClosure } from '@iwana/shared';

/** Fila mínima de `OrganizationBusinessHoursException` que la regla de cierre necesita. */
export interface BusinessHoursClosureRow {
  id?: string;
  organizationSiteId: string | null;
  /** `date` puede llegar como cadena o como Date según el driver (ver `sanitizeException`). */
  exceptionDate: string | Date;
  isRecurring: boolean;
  isOpen: boolean;
  name: string;
}

/** Fecha civil `AAAA-MM-DD` de una excepción, sea cadena o Date. */
export function exceptionDateKey(value: string | Date): string {
  return typeof value === 'string' ? value.slice(0, 10) : value.toISOString().slice(0, 10);
}

const compareText = (left: string, right: string): number =>
  left < right ? -1 : left > right ? 1 : 0;

/**
 * Orden único de los cierres que coinciden en una fecha: primero el de la sede pedida, luego el
 * de fecha exacta antes que el recurrente, y al final nombre e id para que el empate nunca dependa
 * del orden en que la base devuelve las filas.
 */
function compareClosures(
  left: BusinessHoursClosureRow,
  right: BusinessHoursClosureRow,
  siteId: string | null,
): number {
  const leftSite = left.organizationSiteId !== null && left.organizationSiteId === siteId ? 1 : 0;
  const rightSite =
    right.organizationSiteId !== null && right.organizationSiteId === siteId ? 1 : 0;
  return (
    rightSite - leftSite ||
    Number(left.isRecurring) - Number(right.isRecurring) ||
    compareText(left.name, right.name) ||
    compareText(left.id ?? '', right.id ?? '')
  );
}

/**
 * Regla única del cierre de una fecha civil (resolvedor de ventana operativa y lectura de cierres):
 * solo `isOpen = false`; sin sede pedida cuentan los de toda la empresa, con sede también los suyos;
 * el recurrente coincide por mes y día sin importar el año guardado.
 */
export function findClosureForDate<T extends BusinessHoursClosureRow>(
  rows: readonly T[],
  dateLocal: string,
  organizationSiteId: string | null,
): T | null {
  const monthDay = dateLocal.slice(5);
  const applicable = rows
    .filter((row) => row.isOpen === false)
    .filter(
      (row) => row.organizationSiteId === null || row.organizationSiteId === organizationSiteId,
    )
    .filter((row) => {
      const key = exceptionDateKey(row.exceptionDate);
      return row.isRecurring ? key.slice(5) === monthDay : key === dateLocal;
    })
    .sort((left, right) => compareClosures(left, right, organizationSiteId));
  return applicable[0] ?? null;
}

const DAY_MS = 86_400_000;

/**
 * Una fila por fecha con cierre, en orden, entre `from` y `to` (ambos incluidos). Recorre por número
 * de días, calculado y acotado a `WFM_CALENDAR_CLOSURES_MAX_DAYS`, nunca comparando texto de fechas.
 */
export function listClosuresInRange(
  rows: readonly BusinessHoursClosureRow[],
  from: string,
  to: string,
  organizationSiteId: string | null,
): WfmCalendarClosure[] {
  const start = Date.parse(`${from}T00:00:00.000Z`);
  const end = Date.parse(`${to}T00:00:00.000Z`);
  if (Number.isNaN(start) || Number.isNaN(end) || end < start) return [];
  const days = Math.min(Math.round((end - start) / DAY_MS) + 1, WFM_CALENDAR_CLOSURES_MAX_DAYS);

  const closures: WfmCalendarClosure[] = [];
  for (let offset = 0; offset < days; offset += 1) {
    const date = new Date(start + offset * DAY_MS).toISOString().slice(0, 10);
    const closure = findClosureForDate(rows, date, organizationSiteId);
    if (closure) closures.push({ date, name: closure.name });
  }
  return closures;
}
