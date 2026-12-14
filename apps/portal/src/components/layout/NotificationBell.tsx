'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { AccessPermissionKey, formatRelativeTime } from '@iwana/shared';
import { ActivityBell, type ActivityBellEvent } from '@iwana/ui';
import { useAuth } from '@/components/auth/AuthProvider';
import { usePermissions } from '@/components/access-control/permissions-context';
import { resolveAuditEntityHref } from '@/components/dashboard/RecentActivityPanel';
import {
  AUDIT_FEED_FORBIDDEN_MESSAGE,
  loadAuditFeed,
  subscribeAuditFeed,
  type AuditFeedSnapshot,
} from '@/lib/audit-feed-cache';
import { auditActivityPresentation } from '@/lib/audit-activity-map';
import { auditEntityTypeLabel, auditFeedSummary } from '@/lib/audit-vocabulary';
import type { AuditLogEntry } from '@/lib/api-client';

function toBellEvent(entry: AuditLogEntry): ActivityBellEvent {
  const href = resolveAuditEntityHref(entry.entityType, entry.entityId);
  const entityLabel = auditEntityTypeLabel(entry.entityType);
  return {
    id: entry.id,
    ...auditActivityPresentation(entry.action),
    summary: auditFeedSummary(entry.action, entry.entityType),
    // Sin actor identificado se omite: no se escribe «Desconocido».
    actor: entry.actor?.displayName?.trim() || undefined,
    dateTime: entry.createdAt,
    timeLabel: formatRelativeTime(entry.createdAt),
    ...(href ? { href, hrefLabel: `ver ${entityLabel}` } : {}),
  };
}

/**
 * Campana «Actividad reciente» del portal (§3.26, §3.38): datos, permiso y vocabulario del portal sobre
 * `ActivityBell`. Comparte con el Inicio una sola lectura del historial (`audit-feed-cache`).
 * `open`/`onOpenChange` los cablea el shell para que abrirla cierre la búsqueda.
 */
export function NotificationBell({
  open,
  onOpenChange,
}: {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const { user } = useAuth();
  const { status: permissionsStatus, effectivePermissions, hasPermission } = usePermissions();
  const [snapshot, setSnapshot] = useState<AuditFeedSnapshot | null>(null);
  // Misma regla que `DashboardActivityHistory` (riesgo 98): decide el API. Solo con los permisos
  // sin ningún conjunto confirmado (degradado de origen) se deja que responda; con 403 no se dibuja.
  const noConfirmedSet = permissionsStatus === 'degraded' && effectivePermissions.size === 0;
  const canRead =
    Boolean(user) && (noConfirmedSet || hasPermission(AccessPermissionKey.AUDIT_LOGS_READ));

  useEffect(() => {
    if (!canRead) {
      setSnapshot(null);
      return;
    }

    const unsubscribe = subscribeAuditFeed(setSnapshot);
    void loadAuditFeed().catch(() => undefined);
    const intervalId = window.setInterval(() => {
      void loadAuditFeed({ force: true }).catch(() => undefined);
    }, 60_000);
    return () => {
      unsubscribe();
      window.clearInterval(intervalId);
    };
    // Otra persona o empresa con la campana montada: el feed se vació y se vuelve a pedir.
  }, [canRead, user?.id, user?.tenantId]);

  if (!canRead || snapshot?.error === AUDIT_FEED_FORBIDDEN_MESSAGE) {
    return null;
  }

  // La lectura compartida ya llega sin consultas a datos personales (§3.26, `excludeAccessEvents`).
  const events = (snapshot?.entries ?? []).map(toBellEvent);
  const status = snapshot === null ? 'loading' : snapshot.error ? 'error' : 'ready';

  return (
    <ActivityBell
      events={events}
      status={status}
      onRetry={() => void loadAuditFeed({ force: true }).catch(() => undefined)}
      open={open}
      onOpenChange={onOpenChange}
      viewAllHref="/dashboard/actividad"
      viewAllDestination="Historial de actividad"
      emptyDescription="Cuando existan cambios en la empresa aparecerán aquí."
      linkComponent={Link}
    />
  );
}
