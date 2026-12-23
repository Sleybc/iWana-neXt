'use client';

import { ShieldCheck } from 'lucide-react';
import { Alert, AlertTitle, Badge, Button } from '@iwana/ui';
import { AsideCard } from './AsideCard';
import { formatCrmDate } from './expediente-ui';
import { PENDING_LEVEL_META, type PendingRow } from './expediente-overview';
import { SectionStatusBadge } from './SectionStatusBadge';
import {
  SUBSCRIBER_CONSENT_PURPOSES,
  findExpedienteConsent,
  type AuthorizationItem,
  type Authorizations,
} from './useExpedienteAuthorizations';

const MUTED = 'text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400';

function grantedAt(authorizations: Authorizations, item: AuthorizationItem): string | undefined {
  const subscriberKey = SUBSCRIBER_CONSENT_PURPOSES.find(
    (candidate) => candidate.purpose === item.purpose,
  )?.key;
  return (
    findExpedienteConsent(authorizations.consents, item.purpose)?.obtainedAt ??
    authorizations.subscriberAuthorizations.find((view) => view.purpose === subscriberKey)
      ?.capturedAt
  );
}

function statusLine(
  authorizations: Authorizations,
  item: AuthorizationItem,
  row: PendingRow | undefined,
): string {
  if (item.status === 'valid') {
    const date = grantedAt(authorizations, item);
    return date ? `Vigente desde el ${formatCrmDate(date)}` : item.statusLabel;
  }
  if (!row) return item.statusLabel;
  const level =
    row.level === 'blocks' ? 'Necesaria para avanzar' : PENDING_LEVEL_META[row.level].label;
  return item.status === 'revoked' ? `${item.statusLabel} · ${level}` : level;
}

/** «Autorizaciones» (spec MOD05 ficha gestión §5): una fila por finalidad y una sola acción. */
export function AuthorizationsCard({
  authorizations,
  pendingRows,
  showStatus,
  canRegister,
  onOpen,
}: {
  authorizations: Authorizations;
  pendingRows: readonly PendingRow[];
  showStatus: boolean;
  /** Puede registrar desde la oportunidad (con suscriptor se registra en su ficha). */
  canRegister: boolean;
  onOpen: () => void;
}) {
  const rows = pendingRows.filter(
    (row) =>
      row.key.startsWith('authorization:') ||
      (row.target.kind === 'section' && row.target.section === 'authorizations'),
  );
  // Para el tratamiento de datos manda la API: si lo declara faltante, no se muestra vigente.
  const declaredMissing = rows.find((row) => row.fields.includes('dataTreatment'));
  const items = authorizations.items.map((item) =>
    declaredMissing && item.purpose === 'DATA_TREATMENT' && item.status === 'valid'
      ? { ...item, status: 'missing' as const, statusLabel: 'Pendiente' }
      : item,
  );
  // Lo que impide dar la tarjeta por completa aunque no frene: filas obligatorias pendientes.
  const pending = rows.filter((row) => row.level !== 'recommended' || row === declaredMissing);

  return (
    <AsideCard
      section="authorizations"
      title="Autorizaciones"
      icon={ShieldCheck}
      status={
        showStatus && authorizations.state === 'ready' ? (
          <SectionStatusBadge rows={rows} missing={pending.length} />
        ) : null
      }
    >
      {authorizations.state === 'restricted' ? (
        <p className={MUTED}>Tu perfil no permite consultarlas.</p>
      ) : authorizations.state === 'loading' ? (
        <p role="status" className={MUTED}>
          Consultando autorizaciones…
        </p>
      ) : authorizations.state === 'error' ? (
        <Alert
          variant="error"
          density="compact"
          action={
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => void authorizations.reload()}
            >
              Reintentar
            </Button>
          }
        >
          <AlertTitle>No pudimos consultarlas.</AlertTitle>
        </Alert>
      ) : (
        <ul aria-label="Autorizaciones por finalidad" className="-my-2 divide-y divide-line-subtle">
          {items.map((item) => {
            const row =
              rows.find((candidate) => candidate.key === `authorization:${item.purpose}`) ??
              (item.purpose === 'DATA_TREATMENT' ? declaredMissing : undefined);
            const valid = item.status === 'valid';
            const action = !valid && canRegister ? 'Registrar' : 'Ver';
            return (
              <li key={item.purpose} className="flex flex-wrap items-center gap-2 py-2">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-iwana-primary dark:text-white/90">
                    {item.label}
                  </p>
                  <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                    {statusLine(authorizations, item, row)}
                  </p>
                </div>
                {valid ? <Badge variant="success">Vigente</Badge> : null}
                <Button
                  type="button"
                  variant={valid ? 'ghost' : row?.level === 'blocks' ? 'primary' : 'secondary'}
                  size="sm"
                  aria-label={`${action} ${item.label.toLocaleLowerCase('es-CO')}`}
                  onClick={onOpen}
                >
                  {action}
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </AsideCard>
  );
}
