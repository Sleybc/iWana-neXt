/**
 * Hora de la EMPRESA para los mocks de la Agenda (riesgo 39, BZ3).
 *
 * Los mocks de `GET /wfm/agenda-settings` dicen Bogotá. Las fechas y horas que arman las specs
 * (eventos de mañana a las 08:00, ventana pedida a las 13:00…) son las de esa pared: ni la zona de
 * la máquina que corre Playwright (Bogotá en un equipo local, UTC en CI) ni la del navegador
 * entran. Con `new Date().setHours(8)` el mismo mock caía a las 03:00 de la empresa en CI.
 *
 * Sin dependencias del producto (`@iwana/shared`): la prueba no usa el código que verifica.
 */
import type { Page } from '@playwright/test';

export const COMPANY_TIME_ZONE = 'America/Bogota';

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    formatters.set(timeZone, formatter);
  }
  return formatter;
}

/** Pared de la zona en `instantMs`, como milisegundos UTC. */
function wallMsAt(instantMs: number, timeZone: string): number {
  const values: Record<string, number> = {};
  for (const part of formatterFor(timeZone).formatToParts(instantMs)) {
    if (part.type !== 'literal') values[part.type] = Number(part.value);
  }
  return Date.UTC(
    values['year']!,
    values['month']! - 1,
    values['day']!,
    values['hour']!,
    values['minute']!,
    values['second']!,
  );
}

const pad = (value: number) => String(value).padStart(2, '0');

function dayKeyOfUtcMs(ms: number): string {
  const date = new Date(ms);
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

/** Día `YYYY-MM-DD` de la empresa, `dayOffset` días después del de `now`. */
export function companyDay(
  dayOffset = 0,
  timeZone: string = COMPANY_TIME_ZONE,
  now: Date = new Date(),
): string {
  const today = new Date(wallMsAt(now.getTime(), timeZone));
  return dayKeyOfUtcMs(
    Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + dayOffset),
  );
}

/** Instante ISO en que la pared de la empresa marca `hour:minute` del día `dayKey` (`YYYY-MM-DD`). */
export function companyInstant(
  dayKey: string,
  hour: number,
  minute = 0,
  timeZone: string = COMPANY_TIME_ZONE,
): string {
  const [year, month, day] = dayKey.split('-').map(Number) as [number, number, number];
  const wallMs = Date.UTC(year, month - 1, day, hour, minute);
  // Dos pasadas bastan para las zonas de la empresa; ninguna cae en un hueco de cambio de hora.
  let instantMs = wallMs - (wallMsAt(wallMs, timeZone) - wallMs);
  instantMs = wallMs - (wallMsAt(instantMs, timeZone) - instantMs);
  return new Date(instantMs).toISOString();
}

/** Instante ISO de `hour:minute` de la empresa, `dayOffset` días después de su «hoy». */
export function companyInstantAt(
  dayOffset: number,
  hour: number,
  minute = 0,
  timeZone: string = COMPANY_TIME_ZONE,
  now: Date = new Date(),
): string {
  return companyInstant(companyDay(dayOffset, timeZone, now), hour, minute, timeZone);
}

/** Hora `HH:mm` que la pared de la empresa marca en el instante. */
export function companyClock(instant: string | Date, timeZone: string = COMPANY_TIME_ZONE): string {
  const wall = new Date(wallMsAt(new Date(instant).getTime(), timeZone));
  return `${pad(wall.getUTCHours())}:${pad(wall.getUTCMinutes())}`;
}

/**
 * Responde `GET /wfm/agenda-settings` con la zona de la empresa. Pantallas de Tareas, OT, Comercial,
 * Inventario y Ajustes no pintan ni guardan horas sin ella. Se registra DESPUÉS del enrutador
 * general `**\/api/v1/**` de la spec: Playwright atiende primero la ruta registrada al final.
 */
export async function mockCompanyZone(
  page: Page,
  timeZone: string = COMPANY_TIME_ZONE,
): Promise<void> {
  await page.route('**/api/v1/wfm/agenda-settings', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ timezone: timeZone }),
    });
  });
}
