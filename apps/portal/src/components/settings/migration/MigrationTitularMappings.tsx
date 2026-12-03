'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@iwana/ui';
import {
  AccessPermissionKey,
  type MigrationBatchCounts,
  type MigrationPendingValue,
} from '@iwana/shared';
import { usePermissions } from '@/components/access-control/permissions-context';
import { PortalAlert, portalInlineTextLinkClassName } from '@/components/shared/portal-ui';
import { migrationApi, subscribersApi, type SubscriberRecord } from '@/lib/api-client';
import { formatBillingDate } from '@/components/crm/subscribers/billing-cycle-ui';
import { formatMaskedDocument } from '@/components/crm/subscribers/SubscriberIdentityCard';
import {
  SUBSCRIBER_STATUS_META,
  formatSubscriberName,
} from '@/components/crm/subscribers/subscriber-ui';
import {
  TITULAR_LOOKUP_DENIED_MESSAGE,
  TITULAR_WITHHELD_MESSAGES,
  externalClientLabel,
  titularErrorMessage,
} from './migration-labels';

type CandidateState =
  | { status: 'loading' }
  | { status: 'error' }
  // Sin `crm.subscribers.read` no se consulta la ficha: solo queda la referencia.
  | { status: 'restricted'; candidateRef: string }
  | { status: 'ready'; subscriber: SubscriberRecord };

function useCandidate(candidateRef: string | undefined, canRead: boolean): CandidateState | null {
  const [state, setState] = useState<CandidateState | null>(
    candidateRef
      ? canRead
        ? { status: 'loading' }
        : { status: 'restricted', candidateRef }
      : null,
  );
  useEffect(() => {
    if (!candidateRef) return;
    if (!canRead) {
      setState({ status: 'restricted', candidateRef });
      return;
    }
    let active = true;
    setState({ status: 'loading' });
    subscribersApi.getById(candidateRef).then(
      (subscriber) => active && setState({ status: 'ready', subscriber }),
      () => active && setState({ status: 'error' }),
    );
    return () => {
      active = false;
    };
  }, [candidateRef, canRead]);
  return state;
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

function RestrictedCandidate({ candidateRef }: { candidateRef: string }) {
  return (
    <div className="space-y-1 text-sm">
      <p className="text-gray-600 dark:text-gray-300">
        Tu usuario no puede ver los datos de este suscriptor.
      </p>
      <dl className="grid gap-1 sm:grid-cols-[auto_minmax(0,1fr)] sm:gap-x-3">
        <dt className="text-gray-500 dark:text-gray-400">Referencia del suscriptor en iWana</dt>
        <dd className="break-all text-gray-900 dark:text-white">{candidateRef}</dd>
      </dl>
    </div>
  );
}

function CandidateSummary({ subscriber }: { subscriber: SubscriberRecord }) {
  // Mismo criterio que la ficha: sin nombre ni documento si está anonimizado o bloqueado.
  const visible = !subscriber.anonymizedAt && !subscriber.privacyRestricted;
  const name = visible ? formatSubscriberName(subscriber) : 'Datos protegidos';
  const document = visible ? formatMaskedDocument(subscriber) : null;
  const since = subscriber.convertedAt ?? subscriber.activatedAt ?? subscriber.createdAt;
  const status = SUBSCRIBER_STATUS_META[subscriber.status];
  return (
    <dl className="grid gap-1 text-sm sm:grid-cols-[auto_minmax(0,1fr)] sm:gap-x-3">
      <dt className="text-gray-500 dark:text-gray-400">Suscriptor en iWana</dt>
      <dd className="font-medium text-gray-900 dark:text-white">
        <Link
          href={`/dashboard/crm/subscribers/${encodeURIComponent(subscriber.id)}`}
          className={portalInlineTextLinkClassName}
        >
          {name}
        </Link>
      </dd>
      {document ? (
        <>
          <dt className="text-gray-500 dark:text-gray-400">Documento</dt>
          <dd className="text-gray-900 dark:text-white">{document}</dd>
        </>
      ) : null}
      <dt className="text-gray-500 dark:text-gray-400">En iWana desde</dt>
      <dd className="text-gray-900 dark:text-white">{formatBillingDate(since)}</dd>
      {status ? (
        <>
          <dt className="text-gray-500 dark:text-gray-400">Estado</dt>
          <dd>
            <Badge variant={status.variant}>{status.label}</Badge>
          </dd>
        </>
      ) : null}
    </dl>
  );
}

interface TitularCardProps {
  value: MigrationPendingValue;
  counts: MigrationBatchCounts | undefined;
  onSaved: (saved: MigrationPendingValue) => void;
}

function TitularCard({ value, counts, onSaved }: TitularCardProps) {
  const { hasPermission } = usePermissions();
  const candidate = useCandidate(
    value.candidateRef,
    hasPermission(AccessPermissionKey.CRM_SUBSCRIBERS_READ),
  );
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const clientLabel = externalClientLabel(value.externalValue);
  // Conteos de este titular (D4); los informes previos sin resumen caen a los del lote.
  const summary = value.titularSummary;
  const crossed = summary?.cruces ?? counts?.observaciones.CRUCE_CON_FACTURACION_IWANA ?? 0;
  const entities = counts?.entidades;
  const ready =
    (candidate?.status === 'ready' || candidate?.status === 'restricted') && value.candidateRef;

  async function confirm() {
    if (!value.candidateRef || saving) return;
    setSaving(true);
    setError(null);
    try {
      await migrationApi.createMapping({
        kind: 'TITULAR',
        externalValue: value.externalValue,
        externalLabel: null,
        action: 'EQUIVALE',
        targetRef: value.candidateRef,
      });
      setOpen(false);
      onSaved(value);
    } catch (saveError) {
      setError(titularErrorMessage(saveError, 'No pudimos complementar el titular.'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <li className="space-y-3 rounded-lg border border-gray-200 p-4 dark:border-dark-border">
      <p className="text-sm font-medium text-gray-900 dark:text-white">{clientLabel}</p>
      {candidate === null ? (
        <p className="text-sm text-gray-600 dark:text-gray-300">
          {value.candidateWithheld
            ? TITULAR_WITHHELD_MESSAGES[value.candidateWithheld]
            : hasPermission(AccessPermissionKey.CRM_SUBSCRIBERS_LOOKUP)
              ? 'No encontramos el suscriptor de iWana que le corresponde.'
              : TITULAR_LOOKUP_DENIED_MESSAGE}
        </p>
      ) : candidate.status === 'loading' ? (
        <p role="status" className="text-sm text-gray-600 dark:text-gray-300">
          Cargando el suscriptor de iWana…
        </p>
      ) : candidate.status === 'restricted' ? (
        <RestrictedCandidate candidateRef={candidate.candidateRef} />
      ) : candidate.status === 'error' ? (
        <PortalAlert
          variant="error"
          title="No pudimos cargar el suscriptor de iWana"
          description="Recarga la página para intentarlo de nuevo."
        />
      ) : (
        <CandidateSummary subscriber={candidate.subscriber} />
      )}
      <Button
        type="button"
        className="min-h-11"
        disabled={!ready}
        aria-label={`Complementar este titular: ${clientLabel}`}
        onClick={() => {
          setError(null);
          setOpen(true);
        }}
      >
        Complementar este titular
      </Button>
      {error && !open ? <PortalAlert variant="error" live="assertive" title={error} /> : null}

      <Dialog open={open} onOpenChange={(next) => !saving && setOpen(next)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Complementar este titular</DialogTitle>
            <DialogDescription>
              El {clientLabel.charAt(0).toLowerCase() + clientLabel.slice(1)} se une al suscriptor
              que ya existe en iWana.
            </DialogDescription>
          </DialogHeader>
          <ul className="ml-4 list-disc space-y-1 text-sm text-gray-700 dark:text-gray-200">
            <li>Se enlaza el cliente de UISP con este suscriptor.</li>
            <li>
              Sus servicios de UISP entran como contratos terminados; el servicio actual de iWana no
              cambia.
            </li>
            <li>
              Se importa todo su historial: facturas, pagos, tickets y soportes.
              {summary ? (
                <>
                  {' '}
                  De este cliente vienen {plural(summary.servicios, 'servicio', 'servicios')},{' '}
                  {plural(summary.facturas, 'factura', 'facturas')},{' '}
                  {plural(summary.pagos, 'pago', 'pagos')} y{' '}
                  {plural(summary.tickets, 'ticket', 'tickets')}.
                </>
              ) : entities ? (
                <>
                  {' '}
                  En este lote vienen{' '}
                  {plural(entities.CONTRATO?.leidos ?? 0, 'contrato', 'contratos')},{' '}
                  {plural(entities.DOCUMENTO_COBRO?.leidos ?? 0, 'factura', 'facturas')} y{' '}
                  {plural(entities.PAGO?.leidos ?? 0, 'pago', 'pagos')}.
                </>
              ) : null}
            </li>
            <li>Solo se completan los datos que están vacíos en iWana; ninguno se reemplaza.</li>
          </ul>
          {crossed > 0 ? (
            <PortalAlert
              variant="warning"
              title={`${plural(crossed, 'factura se cruza', 'facturas se cruzan')} con la facturación de iWana`}
              description="Revisa esos periodos antes de promover para no cobrar dos veces."
            />
          ) : null}
          {error ? <PortalAlert variant="error" live="assertive" title={error} /> : null}
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              className="min-h-11"
              disabled={saving}
              onClick={() => setOpen(false)}
            >
              Cancelar
            </Button>
            <Button
              type="button"
              className="min-h-11"
              loading={saving}
              onClick={() => void confirm()}
            >
              Complementar
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </li>
  );
}

interface MigrationTitularMappingsProps {
  pending: MigrationPendingValue[];
  counts: MigrationBatchCounts | undefined;
  onSaved: (saved: MigrationPendingValue) => void;
}

/** Grupo «Titulares existentes»: clientes de UISP que ya son suscriptores en iWana (§2.7). */
export function MigrationTitularMappings({
  pending,
  counts,
  onSaved,
}: MigrationTitularMappingsProps) {
  if (pending.length === 0) return null;
  return (
    <section aria-labelledby="migration-titulares-existentes" className="space-y-3">
      <h3
        id="migration-titulares-existentes"
        className="text-sm font-semibold text-gray-900 dark:text-white"
      >
        Titulares existentes
      </h3>
      <ul aria-label="Titulares existentes" className="space-y-3">
        {pending.map((value) => (
          <TitularCard key={value.externalValue} value={value} counts={counts} onSaved={onSaved} />
        ))}
      </ul>
    </section>
  );
}
