'use client';

import Link from 'next/link';
import { Badge, Button, DescriptionItem, DescriptionList } from '@iwana/ui';
import { SUBSCRIBER_STATUS_META } from '@/components/crm/subscribers/subscriber-ui';
import type {
  ExpedienteDetailAttributionSummary,
  ExpedienteSubscriberSummary,
  ResponsibilitySnapshot,
} from '@/lib/api-client';
import { getPortalUserRoleLabel } from '@/lib/user-labels';
import { formatAcquisitionChannel } from './expediente-ui';
import type { Authorizations } from './useExpedienteAuthorizations';

const MUTED = 'text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400';

/** Contenido de «Datos del caso» (spec MOD05 ficha §6). */
export function CaseFacts({
  responsibility,
  attribution,
  acquisitionChannel,
  subscriber,
  canOpenSubscriber,
  authorizations,
  onOpenAuthorizations,
  showAuthorizations = true,
}: {
  responsibility: ResponsibilitySnapshot | null;
  attribution: ExpedienteDetailAttributionSummary | null;
  acquisitionChannel: string;
  subscriber: ExpedienteSubscriberSummary | null;
  canOpenSubscriber: boolean;
  authorizations: Authorizations;
  onOpenAuthorizations: () => void;
  /** En «Gestión» tienen tarjeta propia. */
  showAuthorizations?: boolean;
}) {
  const person = attribution?.actorName?.trim();
  const originDetails = [
    attribution?.actorRole ? getPortalUserRoleLabel(attribution.actorRole) : null,
    // Sin persona el canal ya es el valor principal: no se repite.
    person ? formatAcquisitionChannel(attribution?.acquisitionChannel ?? acquisitionChannel) : null,
  ].filter(Boolean);

  return (
    <div className="sm:col-span-2 lg:col-span-1">
      <DescriptionList columns={1}>
        <DescriptionItem
          label="Responsable"
          secondary={
            responsibility?.currentResponsible?.role
              ? getPortalUserRoleLabel(responsibility.currentResponsible.role)
              : undefined
          }
        >
          {responsibility?.currentResponsibleUserId
            ? (responsibility.currentResponsible?.name ?? 'Usuario asignado')
            : 'Sin asesor asignado'}
        </DescriptionItem>
        <DescriptionItem
          label="Origen"
          secondary={originDetails.length ? originDetails.join(' · ') : undefined}
        >
          {person ||
            formatAcquisitionChannel(attribution?.acquisitionChannel ?? acquisitionChannel)}
        </DescriptionItem>
        <DescriptionItem label="Suscriptor">
          {subscriber ? (
            <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <Badge variant={SUBSCRIBER_STATUS_META[subscriber.status].variant}>
                {SUBSCRIBER_STATUS_META[subscriber.status].label}
              </Badge>
              {canOpenSubscriber ? (
                <Button asChild variant="link" size="sm">
                  <Link href={`/dashboard/crm/subscribers/${subscriber.id}`}>Ir al suscriptor</Link>
                </Button>
              ) : null}
            </span>
          ) : (
            'Aún no se ha creado'
          )}
        </DescriptionItem>
        {showAuthorizations ? (
          <DescriptionItem label="Autorizaciones">
            {authorizations.state === 'restricted' ? (
              <span className={MUTED}>Tu perfil no permite consultarlas.</span>
            ) : authorizations.state === 'loading' ? (
              <span role="status" className={MUTED}>
                Consultando autorizaciones…
              </span>
            ) : authorizations.state === 'error' ? (
              <span className="flex flex-wrap items-center gap-2">
                <span role="alert" className={MUTED}>
                  No pudimos consultarlas.
                </span>
                <Button
                  type="button"
                  variant="link"
                  size="sm"
                  onClick={() => void authorizations.reload()}
                >
                  Reintentar
                </Button>
              </span>
            ) : (
              <>
                {authorizations.items.map((item) => (
                  <span key={item.purpose} className="block font-normal">
                    {item.label}: <span className="font-medium">{item.statusLabel}</span>
                  </span>
                ))}
                <Button type="button" variant="link" size="sm" onClick={onOpenAuthorizations}>
                  Ver autorizaciones
                </Button>
              </>
            )}
          </DescriptionItem>
        ) : null}
      </DescriptionList>
    </div>
  );
}
