'use client';

import { useId, useState } from 'react';
import { Panel, Avatar, Button, FieldList, FieldRow } from '@iwana/ui';
import { getCountryPhonePrefix, PersonType } from '@iwana/shared';
import type { SubscriberRecord } from '@/lib/api-client';
import { privacyDisplayValue } from '@/components/privacy/privacy-display';
import { maskDocument } from '@/components/privacy/privacy-labels';
import { SubscriberContactActions } from './SubscriberContactActions';
import { SubscriberDerivedBadges } from './SubscriberDerivedBadges';
import { DOCUMENT_RESTRICTED_LABEL, showsRestrictedDocument } from './subscriber-document-access';
import type { SubscriberDerivedBadge } from './subscriber-badges';
import { RestrictedByRole, useSubscriberFieldAccess } from './subscriber-field-access';
import {
  CUSTOMER_SEGMENT_META,
  DOCUMENT_TYPE_OPTIONS,
  PERSON_TYPE_META,
  formatSubscriberDate,
  formatSubscriberLocation,
  formatSubscriberName,
} from './subscriber-ui';

interface SubscriberIdentityCardProps {
  subscriber: SubscriberRecord;
  badges: SubscriberDerivedBadge[];
  /** La ficha llegó desde una oportunidad comercial. */
  hasOrigin: boolean;
  onOpenData: () => void;
}

/**
 * Documento enmascarado (CA-4): nunca el número completo en la Vista general. Si la API
 * ya lo envió enmascarado por falta de permiso, se muestra tal cual llega.
 */
export function formatMaskedDocument(
  subscriber: Pick<
    SubscriberRecord,
    'personType' | 'documentType' | 'documentNumber' | 'documentNumberRestricted' | 'nit'
  >,
): string | null {
  if (subscriber.personType === PersonType.JURIDICA) {
    const nit = subscriber.nit?.trim();
    return nit ? `NIT ${maskDocument(nit)}` : null;
  }
  const number = subscriber.documentNumber?.trim();
  if (!number) return null;
  const typeLabel = DOCUMENT_TYPE_OPTIONS.find(
    (item) => item.value === subscriber.documentType,
  )?.label;
  const masked = showsRestrictedDocument(subscriber) ? number : maskDocument(number);
  return typeLabel ? `${typeLabel} ${masked}` : masked;
}

/** ID visible: el externo cuando existe (p. ej. importado); si no, el prefijo del interno. */
function visibleId(subscriber: Pick<SubscriberRecord, 'id' | 'externalId'>): string {
  return subscriber.externalId?.trim() || subscriber.id.slice(0, 8).toUpperCase();
}

/** Tarjeta de identidad de la Vista general; conserva el encabezado «Contacto» (CA-1). */
export function SubscriberIdentityCard({
  subscriber,
  badges,
  hasOrigin,
  onOpenData,
}: SubscriberIdentityCardProps) {
  const nameId = useId();
  const moreId = useId();
  const [expanded, setExpanded] = useState(false);
  const fieldAccess = useSubscriberFieldAccess();
  const anonymizedAt = subscriber.anonymizedAt;
  // El dato personal se ve con el mismo criterio que la pestaña Datos.
  const personalVisible = !anonymizedAt && !subscriber.privacyRestricted;
  const anonymizedValue = privacyDisplayValue(null, { anonymizedAt });
  const name = personalVisible ? formatSubscriberName(subscriber) : anonymizedValue;
  const document = personalVisible ? formatMaskedDocument(subscriber) : null;
  const documentRestricted = Boolean(document) && showsRestrictedDocument(subscriber);

  const textRow = (label: string, value: string | null | undefined, mono = false) =>
    personalVisible ? (
      <FieldRow label={label} empty={!value?.trim()} mono={mono}>
        {value}
      </FieldRow>
    ) : (
      <FieldRow label={label}>{anonymizedValue}</FieldRow>
    );

  // Grupo sin permiso: una fila que lo dice, en lugar de filas vacías que parecen datos sin registrar.
  const restrictedRow = (label: string) => (
    <FieldRow label={label}>
      <RestrictedByRole className="text-sm" />
    </FieldRow>
  );

  return (
    <Panel
      title="Contacto"
      density="compact"
      actions={
        <Button type="button" variant="ghost" size="sm" onClick={onOpenData}>
          Ver datos
        </Button>
      }
    >
      <div className="flex items-start gap-3 pb-2">
        <Avatar name={personalVisible ? name : ''} size="md" labelledById={nameId} />
        <div className="min-w-0 space-y-1.5">
          <p
            id={nameId}
            className="break-words text-base font-semibold text-iwana-primary dark:text-white/90"
          >
            {name}
          </p>
          <SubscriberDerivedBadges badges={badges} />
        </div>
      </div>
      <FieldList>
        <FieldRow label="ID" mono>
          {visibleId(subscriber)}
        </FieldRow>
        {personalVisible ? (
          <FieldRow label="Documento" mono empty={!document}>
            {document}
            {documentRestricted ? (
              <span className="block font-sans text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                {DOCUMENT_RESTRICTED_LABEL}
              </span>
            ) : null}
          </FieldRow>
        ) : (
          <FieldRow label="Documento">{anonymizedValue}</FieldRow>
        )}
        {personalVisible && !fieldAccess.contact ? (
          restrictedRow('Correo y teléfonos')
        ) : (
          <>
            {textRow('Correo', subscriber.email)}
            {textRow('Teléfono', subscriber.phone)}
            {personalVisible && subscriber.altContactPhone?.trim()
              ? textRow('Teléfono alternativo', subscriber.altContactPhone)
              : null}
            {personalVisible && subscriber.whatsapp?.trim()
              ? textRow('WhatsApp', subscriber.whatsapp)
              : null}
          </>
        )}
        {personalVisible && !fieldAccess.address ? (
          restrictedRow('Ubicación')
        ) : (
          <FieldRow label="Ubicación">
            {personalVisible
              ? formatSubscriberLocation(subscriber.city, subscriber.department)
              : anonymizedValue}
          </FieldRow>
        )}
      </FieldList>
      {/* Llamar y WhatsApp comparten fila con «Mostrar más»: una fila menos en la primera pantalla (CA-7). */}
      <div className="flex flex-wrap items-center gap-2 pt-2">
        {personalVisible && fieldAccess.contact ? (
          <SubscriberContactActions
            name={name}
            phone={subscriber.phone}
            altContactPhone={subscriber.altContactPhone}
            whatsapp={subscriber.whatsapp}
            countryPrefix={getCountryPhonePrefix()}
          />
        ) : null}
        <div className="ml-auto">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-expanded={expanded}
            aria-controls={expanded ? moreId : undefined}
            onClick={() => setExpanded((value) => !value)}
          >
            {expanded ? 'Mostrar menos' : 'Mostrar más'}
          </Button>
        </div>
      </div>
      {expanded ? (
        <div id={moreId}>
          <div className="border-t border-line-subtle">
            <FieldList>
              {personalVisible && !fieldAccess.address
                ? restrictedRow('Dirección')
                : textRow('Dirección', subscriber.address)}
              <FieldRow label="Tipo de persona">
                {PERSON_TYPE_META[subscriber.personType].label}
              </FieldRow>
              <FieldRow label="Segmento">
                {CUSTOMER_SEGMENT_META[subscriber.customerSegment].label}
              </FieldRow>
              <FieldRow label="Fecha de alta">
                {formatSubscriberDate(subscriber.createdAt)}
              </FieldRow>
              <FieldRow label="Origen">
                {hasOrigin ? 'Oportunidad comercial' : 'Registro directo'}
              </FieldRow>
            </FieldList>
          </div>
        </div>
      ) : null}
    </Panel>
  );
}
