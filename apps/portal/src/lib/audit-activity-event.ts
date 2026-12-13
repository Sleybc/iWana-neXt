import type { ActivityEventRowProps, ActivityFeedDay } from '@iwana/ui';
import type { AuditLogEntry } from '@/lib/api-client';
import { auditActivityPresentation } from '@/lib/audit-activity-map';
import { auditEntityTypeLabel, auditFeedSummary } from '@/lib/audit-vocabulary';

/**
 * Del registro de auditoría a la fila de actividad (contrato DS §3.26): solo acción, entidad, actor y
 * hora, nunca valores, IP, agente ni solicitud. Una sola fuente para el Inicio y el historial.
 */

/** Deep link solo a rutas de detalle existentes en el portal (C-12 / D-QW-07); sin ruta segura, `null`. */
export function resolveAuditEntityHref(
  entityType: string,
  entityId: string | null | undefined,
): string | null {
  if (!entityId || entityId.trim().length === 0) return null;
  const builders: Record<string, (id: string) => string> = {
    Expediente: (id) => `/dashboard/crm/expedientes/${encodeURIComponent(id)}`,
    expediente: (id) => `/dashboard/crm/expedientes/${encodeURIComponent(id)}`,
    ExpedienteRecord: (id) => `/dashboard/crm/expedientes/${encodeURIComponent(id)}`,
    expedienterecord: (id) => `/dashboard/crm/expedientes/${encodeURIComponent(id)}`,
    Subscriber: (id) => `/dashboard/crm/subscribers/${encodeURIComponent(id)}`,
    subscriber: (id) => `/dashboard/crm/subscribers/${encodeURIComponent(id)}`,
  };
  const build = builders[entityType.trim()];
  return build ? build(entityId) : null;
}

const PERSONAL_DATA_ACTIONS = new Set(['RECORD_ACCESS', 'LIST_ACCESS']);

export type AuditActivityEvent = ActivityEventRowProps & { id: string };

/** `timeLabel` lo pone quien llama: relativa en el Inicio, hora del día en el historial. */
export function toActivityEvent(entry: AuditLogEntry, timeLabel: string): AuditActivityEvent {
  const href = resolveAuditEntityHref(entry.entityType, entry.entityId);
  return {
    id: entry.id,
    ...auditActivityPresentation(entry.action),
    summary: auditFeedSummary(entry.action, entry.entityType),
    // Sin actor identificado se omite: no se escribe «Desconocido».
    actor: entry.actor?.displayName?.trim() || undefined,
    dateTime: entry.createdAt,
    timeLabel,
    ...(href ? { href, hrefLabel: `ver ${auditEntityTypeLabel(entry.entityType)}` } : {}),
    ...(PERSONAL_DATA_ACTIONS.has(entry.action.trim().toUpperCase()) ? { personalData: true } : {}),
  };
}

const timeOfDay = new Intl.DateTimeFormat('es-CO', { hour: 'numeric', minute: '2-digit' });

function dayKey(date: Date, timeZone: string | undefined): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

/** «miércoles 9 de diciembre»; con el año si el evento no es del año en curso (§3.26, riesgo 105). */
function dayLabel(date: Date, timeZone: string | undefined, currentYear: string): string {
  const parts = new Intl.DateTimeFormat('es-CO', {
    timeZone,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).formatToParts(date);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  const label = `${part('weekday')} ${part('day')} de ${part('month')}`;
  return part('year') === currentYear ? label : `${label} de ${part('year')}`;
}

/**
 * Agrupa por día, del más reciente al más antiguo; un día que continúa en el tramo siguiente es el
 * mismo grupo. // atajo: usa la zona del navegador, no la de la empresa; subir cuando el contexto
 * del portal exponga la zona horaria de la empresa.
 */
export function groupActivityByDay(
  entries: readonly AuditLogEntry[],
  now: Date = new Date(),
  timeZone?: string,
): ActivityFeedDay[] {
  const today = dayKey(now, timeZone);
  const yesterday = dayKey(new Date(now.getTime() - 24 * 60 * 60 * 1000), timeZone);
  const currentYear = today.slice(0, 4);
  const days = new Map<string, ActivityFeedDay & { events: AuditActivityEvent[] }>();
  for (const entry of entries) {
    const date = new Date(entry.createdAt);
    if (Number.isNaN(date.getTime())) continue;
    const key = dayKey(date, timeZone);
    let day = days.get(key);
    if (!day) {
      day = {
        key,
        ...(key === today
          ? { relativeLabel: 'Hoy' }
          : key === yesterday
            ? { relativeLabel: 'Ayer' }
            : {}),
        dateLabel: dayLabel(date, timeZone, currentYear),
        events: [],
      };
      days.set(key, day);
    }
    day.events.push(toActivityEvent(entry, timeOfDay.format(date)));
  }
  return [...days.values()];
}
