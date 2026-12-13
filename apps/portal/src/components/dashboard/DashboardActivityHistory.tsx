'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { ActivityFeed, Card, StatusPage } from '@iwana/ui';
import { AccessPermissionKey } from '@iwana/shared';
import { useAuth } from '@/components/auth/AuthProvider';
import { usePermissions } from '@/components/access-control/permissions-context';
import { PageHeader } from '@/components/layout/PageHeader';
import { auditApi, type AuditLogEntry } from '@/lib/api-client';
import { groupActivityByDay } from '@/lib/audit-activity-event';

const PAGE_SIZE = 20;

const noop = () => undefined;

/**
 * Historial de actividad de la empresa (contrato DS §3.26): línea de tiempo por día con «Ver más» por
 * cursor. Sin filtros todavía (persona, acción, fecha y «Mostrar consultas a datos personales»).
 */
export function DashboardActivityHistory() {
  const { user, isLoading } = useAuth();
  const { status, effectivePermissions, hasPermission } = usePermissions();
  // Ver el historial sale de `audit.logs.read`. Solo sin ningún conjunto confirmado (degradado de
  // origen) se deja que el API decida: ocultarlo sería inventar un rol que la UI ya no usa.
  const noConfirmedSet = status === 'degraded' && effectivePermissions.size === 0;
  const canRead = noConfirmedSet || hasPermission(AccessPermissionKey.AUDIT_LOGS_READ);
  const waiting = isLoading || status === 'loading';

  if (!waiting && !(user && canRead)) {
    return (
      <StatusPage
        kind="forbidden"
        title="No tienes permiso para ver el historial de actividad"
        homeHref="/dashboard"
        linkComponent={Link}
      />
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Historial de actividad"
        subtitle="Quién hizo qué y cuándo en tu empresa. Los eventos no se pueden ocultar, editar ni borrar."
      />
      <Card padding="none" busy={waiting}>
        {waiting || !user ? (
          <ActivityFeed
            days={[]}
            status="loading"
            onRetry={noop}
            hasMore={false}
            loadingMore={false}
            loadMoreFailed={false}
            onLoadMore={noop}
          />
        ) : (
          <ActivityPages key={user.id} />
        )}
      </Card>
    </div>
  );
}

function ActivityPages() {
  const [entries, setEntries] = useState<AuditLogEntry[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [more, setMore] = useState<'idle' | 'loading' | 'failed'>('idle');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setStatus('loading');
    void auditApi.listPage({ limit: PAGE_SIZE }).then(
      (result) => {
        if (cancelled) return;
        setEntries(result.data);
        setNextCursor(result.nextCursor);
        setStatus('ready');
      },
      () => {
        if (!cancelled) setStatus('error');
      },
    );
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  const loadMore = () => {
    if (!nextCursor || more === 'loading') return;
    setMore('loading');
    void auditApi.listPage({ limit: PAGE_SIZE, cursor: nextCursor }).then(
      (result) => {
        setEntries((current) => [...current, ...result.data]);
        setNextCursor(result.nextCursor);
        setMore('idle');
      },
      () => setMore('failed'),
    );
  };

  // Un día que continúa en el tramo siguiente queda en el mismo grupo: se agrupa todo lo cargado.
  const days = useMemo(() => groupActivityByDay(entries), [entries]);

  return (
    <ActivityFeed
      days={days}
      status={status}
      onRetry={() => setAttempt((current) => current + 1)}
      hasMore={nextCursor !== null}
      loadingMore={more === 'loading'}
      loadMoreFailed={more === 'failed'}
      onLoadMore={loadMore}
      linkComponent={Link}
    />
  );
}
