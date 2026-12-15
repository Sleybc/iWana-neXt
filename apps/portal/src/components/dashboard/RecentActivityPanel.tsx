'use client';

import Link from 'next/link';
import { formatRelativeTime } from '@iwana/shared';
import {
  Panel,
  ActivityEventRow,
  ActivityEventRowSkeleton,
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  EmptyState,
} from '@iwana/ui';
import { History } from 'lucide-react';
import type { AuditLogEntry } from '@/lib/api-client';
import { toActivityEvent } from '@/lib/audit-activity-event';

/**
 * «Actividad reciente» del Inicio (contrato DS §3.26, bloque del rol). Cuatro filas cortas, sin
 * consultas a datos personales, con «Ver historial» como enlace.
 * C-7: consume datos del padre (fuente `audit`); no dispara fetch propio.
 * C-13 / SEC: solo acción, entidad, actor y hora; nunca oldValue/newValue, ipAddress, userAgent
 * ni requestId.
 */

type ActivityLoadStatus = 'idle' | 'loading' | 'updating' | 'success' | 'error';

export interface RecentActivityPanelProps {
  entries?: AuditLogEntry[] | null;
  status?: ActivityLoadStatus;
  error?: string | null;
  onRetry?: () => void;
  /** Con enlace «Ver historial»; la vista minimizada (C-13 / D-SEC-01) no lo ofrece. */
  dashboardPreview?: boolean;
  /** Sin efecto desde B4 (el vacío es uno solo, §3.26); `DashboardClient` aún lo pasa. */
  minimized?: boolean;
}

export { auditActionLabel, auditEntityTypeLabel } from '@/lib/audit-vocabulary';
export { resolveAuditEntityHref } from '@/lib/audit-activity-event';

const VISIBLE_ROWS = 4;

export function RecentActivityPanel({
  entries = null,
  status = 'idle',
  error = null,
  onRetry,
  dashboardPreview = false,
}: RecentActivityPanelProps) {
  const isLoading = (status === 'loading' || status === 'idle') && !entries;
  const showError = status === 'error';
  const list = (entries ?? []).slice(0, VISIBLE_ROWS);

  return (
    <Panel
      density="compact"
      region={false}
      title="Actividad reciente"
      description="Últimos cambios de tu equipo."
      busy={isLoading}
      actions={
        dashboardPreview && (status === 'success' || status === 'updating') ? (
          <Button asChild variant="link">
            <Link href="/dashboard/actividad">Ver historial</Link>
          </Button>
        ) : null
      }
    >
      {isLoading ? (
        <>
          <p role="status" className="sr-only">
            Cargando actividad reciente…
          </p>
          <ul aria-hidden="true" className="divide-y divide-line-subtle">
            {Array.from({ length: VISIBLE_ROWS }, (_, index) => (
              <ActivityEventRowSkeleton key={index} />
            ))}
          </ul>
        </>
      ) : null}

      {status === 'updating' ? (
        <p role="status" className="sr-only">
          Actualizando actividad reciente…
        </p>
      ) : null}

      {showError ? (
        <Alert variant="error">
          <AlertTitle>No pudimos cargar la actividad</AlertTitle>
          <AlertDescription>
            {error ?? 'No pudimos cargar la actividad. Reintenta en unos minutos.'}
          </AlertDescription>
          {onRetry ? (
            <Button type="button" variant="secondary" size="sm" className="mt-3" onClick={onRetry}>
              Reintentar
            </Button>
          ) : null}
        </Alert>
      ) : null}

      {!isLoading && !showError && list.length === 0 ? (
        <EmptyState
          variant="block"
          icon={<History />}
          title="Sin cambios recientes"
          message="Cuando tu equipo cree o actualice registros, verás los movimientos recientes aquí."
        />
      ) : null}

      {!isLoading && !showError && list.length > 0 ? (
        <ul aria-label="Cambios recientes" className="divide-y divide-line-subtle">
          {list.map((entry) => {
            const { id, ...row } = toActivityEvent(entry, formatRelativeTime(entry.createdAt));
            return <ActivityEventRow key={id} linkComponent={Link} {...row} />;
          })}
        </ul>
      ) : null}
    </Panel>
  );
}
