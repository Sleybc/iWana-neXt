import { PersonType, type SubscriberListItem } from '@iwana/shared';
import { cn } from '@iwana/ui';
import { DOCUMENT_RESTRICTED_LABEL, showsRestrictedDocument } from './subscriber-document-access';
import { useSubscriberFieldAccess } from './subscriber-field-access';
import {
  CUSTOMER_SEGMENT_META,
  DOCUMENT_TYPE_OPTIONS,
  documentTail,
  PERSON_TYPE_META,
} from './subscriber-ui';

/**
 * Línea de identidad del listado (tabla y tarjeta). Nunca pinta el documento completo: cuatro
 * puntos fijos, para no revelar la longitud, y los últimos cuatro caracteres.
 */
export function SubscriberListIdentity({
  subscriber,
  className,
}: {
  subscriber: SubscriberListItem;
  className?: string;
}) {
  const { documentList } = useSubscriberFieldAccess();
  if (subscriber.privacyRestricted || subscriber.anonymizedAt) return null;

  // El NIT de persona jurídica no es parte del grupo Documento: no se restringe.
  const juridica = subscriber.personType === PersonType.JURIDICA;
  const number = (juridica ? subscriber.nit : subscriber.documentNumber)?.trim();
  const typeLabel = juridica
    ? 'NIT'
    : DOCUMENT_TYPE_OPTIONS.find((item) => item.value === subscriber.documentType)?.label;
  const tail = documentTail(number);
  const restrictedNote = showsRestrictedDocument(subscriber)
    ? ` (${DOCUMENT_RESTRICTED_LABEL.toLowerCase()})`
    : '';

  return (
    <span className={cn('text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400', className)}>
      {number ? (
        <>
          {typeLabel ? `${typeLabel} ` : ''}
          <span aria-hidden="true">••••{tail}</span>
          <span className="sr-only">{tail ? `terminado en ${tail}` : 'oculto'}</span>
          {`${restrictedNote} · `}
        </>
      ) : !juridica && !documentList ? (
        `Documento ${DOCUMENT_RESTRICTED_LABEL.toLowerCase()} · `
      ) : null}
      {`${PERSON_TYPE_META[subscriber.personType].label} · ${CUSTOMER_SEGMENT_META[subscriber.customerSegment].label}`}
    </span>
  );
}
