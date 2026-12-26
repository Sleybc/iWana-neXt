'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { formatRelativeTime } from '@iwana/shared';
import { ActivityBell, type ActivityBellEvent, type ActivityBellStatus } from '@iwana/ui';
import { ApiError, platformAuditApi, type PlatformAuditLogEntry } from '@/lib/api-client';
import { auditHistoryHref } from '@/lib/audit-date';
import { platformActivityPresentation } from '@/lib/platform-activity-map';
import { describePlatformFeedSummary, isSafeVisibleName } from '@/lib/platform-audit-vocabulary';

function toBellEvent(entry: PlatformAuditLogEntry): ActivityBellEvent {
  const actor = entry.actor?.displayName?.trim();
  const isTenant = entry.entityType.toLowerCase() === 'tenant' && entry.entityId;
  // Solo se pasan resumen, actor, hora y ficha: nunca IP, valores ni agente de usuario (riesgo 97).
  return {
    id: entry.id,
    ...platformActivityPresentation(entry.action),
    summary: describePlatformFeedSummary(entry.action, entry.entityType),
    // Sin actor identificado, o con un correo por nombre, se omite: no se escribe «Desconocido».
    actor: actor && isSafeVisibleName(actor) ? actor : undefined,
    dateTime: entry.createdAt,
    timeLabel: formatRelativeTime(entry.createdAt),
    ...(isTenant
      ? {
          href: `/tenants/${encodeURIComponent(entry.entityId!)}/settings`,
          hrefLabel: 'ver empresa',
        }
      : {}),
  };
}

/**
 * Campana «Actividad reciente» de la consola (§3.26, §3.38): los últimos 5 cambios del registro de
 * actividad de la plataforma, sin consultas de acceso, sobre `ActivityBell`. Sin permiso (403) no se
 * dibuja. `open`/`onOpenChange` los cablea el shell para que abrirla cierre la búsqueda.
 */
export function NotificationBell({
  open,
  onOpenChange,
}: {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const [events, setEvents] = useState<ActivityBellEvent[]>([]);
  const [status, setStatus] = useState<ActivityBellStatus>('loading');
  const [forbidden, setForbidden] = useState(false);

  const load = useCallback(async () => {
    try {
      const page = await platformAuditApi.list({ limit: 5, excludeAccessEvents: true });
      setEvents(page.data.map(toBellEvent));
      setStatus('ready');
    } catch (error) {
      if (error instanceof ApiError && error.status === 403) {
        setForbidden(true);
        return;
      }
      setStatus('error');
    }
  }, []);

  useEffect(() => {
    void load();
    const intervalId = window.setInterval(() => void load(), 60_000);
    return () => window.clearInterval(intervalId);
  }, [load]);

  if (forbidden) return null;

  return (
    <ActivityBell
      events={events}
      status={status}
      onRetry={() => void load()}
      open={open}
      onOpenChange={onOpenChange}
      viewAllHref={auditHistoryHref(events.map((event) => event.dateTime))}
      viewAllDestination="Registro de actividad"
      emptyDescription="Cuando el equipo de la plataforma haga cambios, aparecerán aquí."
      linkComponent={Link}
    />
  );
}
