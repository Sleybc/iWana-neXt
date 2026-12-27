'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ActivityFeed,
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Card,
  StatusPage,
  PageHeader,
} from '@iwana/ui';
import { CircleCheck, Download, TriangleAlert } from 'lucide-react';
import { AccessPermissionKey } from '@iwana/shared';
import { useAuth } from '@/components/auth/AuthProvider';
import { usePermissions } from '@/components/access-control/permissions-context';
import { auditApi, type AuditLogEntry } from '@/lib/api-client';
import { groupActivityByDay } from '@/lib/audit-activity-event';
import { ACTIVITY_EXPORT_COPY, ActivityExportDialog } from './ActivityExportDialog';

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
  // Exportar exige la clave confirmada: sin ella no hay botón ni petición.
  const canExport = !waiting && hasPermission(AccessPermissionKey.AUDIT_LOGS_EXPORT);
  const [dialog, setDialog] = useState<{ open: boolean; key: number }>({ open: false, key: 0 });
  const [exported, setExported] = useState<'complete' | 'truncated' | null>(null);
  const closeDialog = () => setDialog((current) => ({ ...current, open: false }));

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
        description="Quién hizo qué y cuándo en tu empresa. Los eventos no se pueden ocultar, editar ni borrar."
        actions={
          canExport ? (
            <Button
              type="button"
              variant="secondary"
              size="lg"
              onClick={() => {
                setExported(null);
                setDialog((current) => ({ open: true, key: current.key + 1 }));
              }}
            >
              <Download aria-hidden="true" />
              {ACTIVITY_EXPORT_COPY.action}
            </Button>
          ) : undefined
        }
      />
      {canExport ? (
        <div role="status" className="empty:hidden">
          {exported === 'complete' ? (
            <Alert variant="success" density="compact" live="off" icon={<CircleCheck />}>
              <AlertTitle>{ACTIVITY_EXPORT_COPY.done}</AlertTitle>
            </Alert>
          ) : null}
          {exported === 'truncated' ? (
            <Alert variant="warning" live="off" icon={<TriangleAlert />}>
              <AlertTitle>{ACTIVITY_EXPORT_COPY.truncatedTitle}</AlertTitle>
              <AlertDescription>{ACTIVITY_EXPORT_COPY.truncated}</AlertDescription>
            </Alert>
          ) : null}
        </div>
      ) : null}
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
      {canExport && dialog.key > 0 ? (
        <ActivityExportDialog
          key={dialog.key}
          open={dialog.open}
          onClose={closeDialog}
          onExported={(truncated) => {
            closeDialog();
            setExported(truncated ? 'truncated' : 'complete');
          }}
        />
      ) : null}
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
