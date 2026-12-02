/**
 * Valores configurables del control de acceso al suscriptor (ADR-120 D4 y D5, SR-10 y SR-13).
 * `app.config.ts` los valida con los mismos límites; aquí se vuelven a acotar para que un valor
 * fuera de rango (pruebas, configuración sin validar) nunca desactive el control.
 *
 * atajo: valores de partida sin medición; recalibrar con dos semanas de auditoría de acceso.
 */
export const SUBSCRIBER_ACCESS_SETTINGS = {
  /** SR-13: suscriptores distintos por actor y hora antes del aviso. */
  recordAccessPerHour: {
    env: 'CRM_RECORD_ACCESS_ALERT_PER_HOUR',
    min: 20,
    max: 5000,
    fallback: 300,
  },
  /** SR-13: filas servidas del listado por actor y hora antes del aviso. */
  listRowsPerHour: {
    env: 'CRM_LIST_ACCESS_ROWS_ALERT_PER_HOUR',
    min: 100,
    max: 100_000,
    fallback: 2000,
  },
  /** SR-13: búsquedas por identificador por actor y hora antes del aviso (el tope duro es 120). */
  lookupPerHour: { env: 'CRM_LOOKUP_ALERT_PER_HOUR', min: 5, max: 120, fallback: 60 },
  /** SR-10: horas que una OT en `BLOCKED` sigue dando el alcance «asignados». */
  blockedMaxAgeHours: {
    env: 'CRM_ASSIGNED_SCOPE_BLOCKED_MAX_HOURS',
    min: 1,
    max: 720,
    fallback: 72,
  },
  /** SR-10: horas antes del inicio y después del fin de un evento de agenda que dan el alcance. */
  eventWindowHours: {
    env: 'CRM_ASSIGNED_SCOPE_EVENT_WINDOW_HOURS',
    min: 1,
    max: 72,
    fallback: 12,
  },
} as const;

export type SubscriberAccessSetting = keyof typeof SUBSCRIBER_ACCESS_SETTINGS;

/** Entero dentro de `[min, max]`; fuera de rango o ausente, el valor por defecto. */
export function resolveSubscriberAccessSetting(
  setting: SubscriberAccessSetting,
  raw: unknown,
): number {
  const { min, max, fallback } = SUBSCRIBER_ACCESS_SETTINGS[setting];
  const value =
    raw === undefined || raw === null || raw === '' ? Number.NaN : Number(raw as string | number);
  return Number.isInteger(value) && value >= min && value <= max ? value : fallback;
}
