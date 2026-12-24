'use client';

import Link from 'next/link';
import { useEffect, useRef, type ReactNode } from 'react';
import { Badge, Button, DescriptionItem, DescriptionList } from '@iwana/ui';
import { SUBSCRIBER_STATUS_META } from '@/components/crm/subscribers/subscriber-ui';
import type {
  ExpedienteDetailAttributionSummary,
  ExpedienteSubscriberSummary,
  ResponsibilitySnapshot,
} from '@/lib/api-client';
import { getPortalUserRoleLabel } from '@/lib/user-labels';
import { CaseAssignmentEditor, type CaseAssignment } from './CaseAssignmentEditor';
import { formatAcquisitionChannel } from './expediente-ui';
import { useInterestLabels, type InterestIds } from './useInterestLabels';
import type { Authorizations } from './useExpedienteAuthorizations';

const MUTED = 'text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400';

/** Lo que «Seguimiento» suma al panel: plan de interés, antigüedad y edición en el sitio. */
export interface CaseFollowUp {
  expedienteId: string;
  tenantScope: string;
  interest: InterestIds;
  /** «5 de agosto», en la zona de la empresa. */
  responsibleSince: string | null;
  canManageResponsibility: boolean;
  canManageAttribution: boolean;
  editing: CaseAssignment | null;
  /** Otra edición abierta en la ficha. */
  editDisabled: boolean;
  onEdit: (kind: CaseAssignment) => void;
  onClose: () => void;
  onDirtyChange: (dirty: boolean) => void;
  onSaved: (message: string) => void;
}

function AssignmentValue({
  kind,
  children,
  followUp,
  attribution,
  acquisitionChannel,
}: {
  kind: CaseAssignment;
  children: ReactNode;
  followUp: CaseFollowUp;
  attribution: ExpedienteDetailAttributionSummary | null;
  acquisitionChannel: string;
}) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const editing = followUp.editing === kind;
  const wasEditing = useRef(editing);
  useEffect(() => {
    if (wasEditing.current && !editing) buttonRef.current?.focus();
    wasEditing.current = editing;
  }, [editing]);

  const allowed =
    kind === 'responsible' ? followUp.canManageResponsibility : followUp.canManageAttribution;

  return (
    <>
      <span className="flex items-start gap-2">
        <span className="min-w-0 flex-1">{children}</span>
        {allowed ? (
          <Button
            ref={buttonRef}
            type="button"
            variant="link"
            size="sm"
            hidden={editing}
            disabled={followUp.editing !== null || followUp.editDisabled}
            aria-label={kind === 'responsible' ? 'Cambiar responsable' : 'Cambiar origen'}
            onClick={() => followUp.onEdit(kind)}
          >
            Cambiar
          </Button>
        ) : null}
      </span>
      {editing ? (
        <CaseAssignmentEditor
          kind={kind}
          expedienteId={followUp.expedienteId}
          hasAttribution={Boolean(attribution)}
          acquisitionChannel={attribution?.acquisitionChannel ?? acquisitionChannel}
          onClose={followUp.onClose}
          onDirtyChange={followUp.onDirtyChange}
          onSaved={followUp.onSaved}
        />
      ) : null}
    </>
  );
}

function InterestFacts({ followUp }: { followUp: CaseFollowUp }) {
  const labels = useInterestLabels(followUp.tenantScope, followUp.interest);
  return (
    <>
      <DescriptionItem label="Plan de interés" empty={!labels.plan}>
        {labels.plan}
      </DescriptionItem>
      {labels.products.length > 0 ? (
        <DescriptionItem label="Productos adicionales">
          {labels.products.join(', ')}
        </DescriptionItem>
      ) : null}
      {labels.services.length > 0 ? (
        <DescriptionItem label="Servicios adicionales">
          {labels.services.join(', ')}
        </DescriptionItem>
      ) : null}
    </>
  );
}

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
  followUp,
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
  /** Solo en «Seguimiento». */
  followUp?: CaseFollowUp | undefined;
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
        {(
          [
            {
              kind: 'responsible',
              label: 'Responsable',
              value: responsibility?.currentResponsibleUserId
                ? (responsibility.currentResponsible?.name ?? 'Usuario asignado')
                : 'Sin asesor asignado',
              secondary: [
                responsibility?.currentResponsible?.role
                  ? getPortalUserRoleLabel(responsibility.currentResponsible.role)
                  : null,
                followUp?.responsibleSince ? `desde el ${followUp.responsibleSince}` : null,
              ]
                .filter(Boolean)
                .join(' · '),
            },
            {
              kind: 'origin',
              label: 'Origen',
              value:
                person ||
                formatAcquisitionChannel(attribution?.acquisitionChannel ?? acquisitionChannel),
              secondary: originDetails.join(' · '),
            },
          ] as const
        ).map((row) => (
          <DescriptionItem
            key={row.kind}
            label={row.label}
            {...(followUp || !row.secondary ? {} : { secondary: row.secondary })}
          >
            {followUp ? (
              <AssignmentValue
                kind={row.kind}
                followUp={followUp}
                attribution={attribution}
                acquisitionChannel={acquisitionChannel}
              >
                {row.value}
                {row.secondary ? (
                  <span className="block text-xs font-normal text-iwana-neutral-700 dark:text-iwana-neutral-400">
                    {row.secondary}
                  </span>
                ) : null}
              </AssignmentValue>
            ) : (
              row.value
            )}
          </DescriptionItem>
        ))}
        {followUp ? <InterestFacts followUp={followUp} /> : null}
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
