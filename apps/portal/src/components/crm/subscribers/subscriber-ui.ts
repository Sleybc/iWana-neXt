import type { ContractStatus } from '@/lib/api-client';
import { formatCivilDay, isCivilDayKey } from '@/lib/agenda-time';
import {
  CustomerSegment,
  DocumentType,
  formatFullName,
  PersonType,
  type SubscriberListItem,
  SubscriberStatus,
  VatTreatment,
} from '@iwana/shared';
import { portalActiveBadgeVariant } from '@/lib/portal-status-badge-rules';
import { DEPARTAMENTOS } from '@/components/crm/expedientes/expediente-ui';
import {
  isRestrictedValue,
  RESTRICTED_BY_PERMISSIONS_LABEL,
} from '@/components/scheduling/visit-request-field-access';
import { getCommercialActivationDetailLabel } from '@/components/network/network-provisioning-labels';
import { DOCUMENT_RESTRICTED_LABEL, showsRestrictedDocument } from './subscriber-document-access';

const LOCATION_CONNECTORS = new Set(['de', 'del', 'la', 'las', 'los', 'y', 'e', 'o', 'u']);

const CATALOG_LOCATION_LABELS = (() => {
  const labels = new Map<string, string>();

  for (const departamento of DEPARTAMENTOS) {
    labels.set(departamento.value, departamento.label);
    labels.set(departamento.label.toLowerCase(), departamento.label);

    for (const municipio of departamento.municipios) {
      labels.set(municipio.value, municipio.label);
      labels.set(municipio.label.toLowerCase(), municipio.label);
    }
  }

  return labels;
})();

function toSentenceCaseLocation(value: string): string {
  const normalized = value.trim().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').toLowerCase();

  if (!normalized) {
    return '';
  }

  return normalized
    .split(' ')
    .map((token, index) => {
      if (index > 0 && LOCATION_CONNECTORS.has(token)) {
        return token;
      }

      return token.charAt(0).toUpperCase() + token.slice(1);
    })
    .join(' ');
}

/** Alias de servicio legible: sin guiones bajos y con cada palabra en mayúscula inicial. */
export function formatContractAlias(value: string | null | undefined): string {
  return (value ?? '')
    .replace(/_+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map(
      (word) =>
        word.charAt(0).toLocaleUpperCase('es-CO') + word.slice(1).toLocaleLowerCase('es-CO'),
    )
    .join(' ');
}

export function formatLocationLabel(value: string | null | undefined): string {
  const normalized = value?.trim() ?? '';
  if (!normalized) {
    return '';
  }

  const catalogLabel = CATALOG_LOCATION_LABELS.get(normalized);
  if (catalogLabel) {
    return catalogLabel;
  }

  const catalogLabelByLowercase = CATALOG_LOCATION_LABELS.get(normalized.toLowerCase());
  if (catalogLabelByLowercase) {
    return catalogLabelByLowercase;
  }

  return toSentenceCaseLocation(normalized);
}

export function formatSubscriberLocation(
  city: string | null | undefined,
  department: string | null | undefined,
): string {
  const cityLabel = formatLocationLabel(city);
  if (cityLabel) {
    return cityLabel;
  }

  const departmentLabel = formatLocationLabel(department);
  return departmentLabel || 'Sin ubicación';
}

export type SubscriberBadgeVariant =
  | 'success'
  | 'warning'
  | 'error'
  | 'info'
  | 'neutral'
  | 'primary'
  | 'lime';

export const SUBSCRIBER_STATUS_META: Record<
  SubscriberStatus,
  { label: string; variant: SubscriberBadgeVariant }
> = {
  LEAD: { label: 'Contacto inicial', variant: 'neutral' },
  PROSPECT: { label: 'Prospecto', variant: 'info' },
  ACTIVE: { label: 'Activo', variant: portalActiveBadgeVariant },
  SUSPENDED: { label: 'Suspendido', variant: 'warning' },
  CANCELLED: { label: 'Cancelado', variant: 'error' },
};

export const CONTRACT_STATUS_META: Record<
  ContractStatus,
  { label: string; variant: SubscriberBadgeVariant }
> = {
  DRAFT: { label: 'Borrador', variant: 'neutral' },
  ACTIVE: { label: 'Activo', variant: portalActiveBadgeVariant },
  SUSPENDED: { label: 'Suspendido', variant: 'warning' },
  TERMINATED: { label: 'Terminado', variant: 'error' },
  ARCHIVED: { label: 'Archivado', variant: 'neutral' },
};

export const PERSON_TYPE_META: Record<
  PersonType,
  { label: string; variant: SubscriberBadgeVariant }
> = {
  NATURAL: { label: 'Persona natural', variant: 'info' },
  JURIDICA: { label: 'Persona jurídica', variant: 'primary' },
};

export const CUSTOMER_SEGMENT_META: Record<CustomerSegment, { label: string }> = {
  RESIDENTIAL: { label: 'Residencial' },
  SOHO: { label: 'Micronegocio' },
  PYME: { label: 'PyME' },
  CORPORATE: { label: 'Corporativo' },
  GOVERNMENT: { label: 'Gobierno' },
  WHOLESALE: { label: 'Mayorista' },
};

export const VAT_TREATMENT_META: Record<VatTreatment, { label: string; description: string }> = {
  EXEMPT: {
    label: 'Exento',
    description: 'Tarifa 0% por tratamiento exento.',
  },
  EXCLUDED: {
    label: 'Excluido',
    description: 'Operación excluida del IVA.',
  },
  STANDARD: {
    label: 'Estándar',
    description: 'Tarifa general vigente.',
  },
};

export const DOCUMENT_TYPE_OPTIONS = [
  { value: DocumentType.CC, label: 'Cédula de ciudadanía' },
  { value: DocumentType.CE, label: 'Cédula de extranjería' },
  { value: DocumentType.PASAPORTE, label: 'Pasaporte' },
  { value: DocumentType.PEP, label: 'PEP' },
  { value: DocumentType.PTP, label: 'PTP' },
  { value: DocumentType.NIT_PERSONA, label: 'NIT persona' },
] as const;

export const PERSON_TYPE_OPTIONS = [
  { value: PersonType.NATURAL, label: PERSON_TYPE_META[PersonType.NATURAL].label },
  { value: PersonType.JURIDICA, label: PERSON_TYPE_META[PersonType.JURIDICA].label },
] as const;

export const CUSTOMER_SEGMENT_OPTIONS = Object.values(CustomerSegment).map((value) => ({
  value,
  label: CUSTOMER_SEGMENT_META[value].label,
}));

export const SUBSCRIBER_STATUS_OPTIONS = Object.values(SubscriberStatus).map((value) => ({
  value,
  label: SUBSCRIBER_STATUS_META[value].label,
}));

export const STRATUM_OPTIONS = [1, 2, 3, 4, 5, 6].map((value) => ({
  value: String(value),
  label: `Estrato ${value}`,
}));

/** Valor del formulario para la opción «0»: `stratum = null` en la API; el 0 del recibo no se guarda. */
export const STRATUM_COMMERCIAL_VALUE = 'comercial';

export const ALLOWED_TRANSITIONS: Record<SubscriberStatus, SubscriberStatus[]> = {
  LEAD: [SubscriberStatus.PROSPECT],
  PROSPECT: [],
  ACTIVE: [],
  SUSPENDED: [],
  CANCELLED: [],
};

export function formatSubscriberName(
  subscriber: Pick<SubscriberListItem, 'personType' | 'firstName' | 'lastName' | 'businessName'>,
): string {
  if (subscriber.personType === PersonType.JURIDICA) {
    return subscriber.businessName?.trim() || 'Sin razón social';
  }

  const fullName = formatFullName(subscriber.firstName, subscriber.lastName).trim();
  return fullName || 'Sin nombre';
}

export function formatDocumentDisplay(
  subscriber: Pick<
    SubscriberListItem,
    'personType' | 'documentType' | 'documentNumber' | 'nit' | 'nitVerificationDigit'
  >,
): string {
  if (subscriber.personType === PersonType.JURIDICA) {
    const nit = subscriber.nit?.trim();
    if (!nit) return 'Sin NIT';
    return subscriber.nitVerificationDigit ? `${nit}-${subscriber.nitVerificationDigit}` : nit;
  }

  const typeLabel = DOCUMENT_TYPE_OPTIONS.find(
    (item) => item.value === subscriber.documentType,
  )?.label;
  if (!subscriber.documentNumber) return typeLabel ? `${typeLabel} pendiente` : 'Sin documento';
  return typeLabel ? `${typeLabel}: ${subscriber.documentNumber}` : subscriber.documentNumber;
}

export function formatSubscriberListIdentityDetails(
  subscriber: SubscriberListItem,
  /** `documentRestricted`: el rol no tiene `document.list`; el número no llega y se avisa. */
  options: { documentRestricted?: boolean } = {},
): string {
  if (subscriber.privacyRestricted || subscriber.anonymizedAt) return '';

  const documentAvailable =
    subscriber.personType === PersonType.JURIDICA
      ? Boolean(subscriber.nit?.trim())
      : Boolean(subscriber.documentNumber?.trim());

  // Sin el permiso el número llega enmascarado: se muestra tal cual y se aclara por qué.
  const documentDisplay = showsRestrictedDocument(subscriber)
    ? `${formatDocumentDisplay(subscriber)} (${DOCUMENT_RESTRICTED_LABEL.toLowerCase()})`
    : formatDocumentDisplay(subscriber);
  // El NIT de persona jurídica no es parte del grupo Documento: no se restringe.
  const documentRestrictedByRole =
    options.documentRestricted === true &&
    subscriber.personType !== PersonType.JURIDICA &&
    !documentAvailable;

  return [
    ...(documentAvailable ? [documentDisplay] : []),
    ...(documentRestrictedByRole ? [`Documento ${DOCUMENT_RESTRICTED_LABEL.toLowerCase()}`] : []),
    PERSON_TYPE_META[subscriber.personType].label,
    CUSTOMER_SEGMENT_META[subscriber.customerSegment].label,
  ].join(' · ');
}

export interface MunicipalityAccess {
  privacyRestricted?: boolean;
  anonymizedAt?: string | null;
  /** `useSubscriberFieldAccess().address`; con permisos sin resolver llega true. */
  addressAllowed?: boolean;
}

/**
 * Municipio o departamento de un servicio (F-14). `null` puede ser restringido (anonimizado, datos
 * bloqueados o sin permiso de dirección) o simplemente vacío: solo el segundo se muestra como vacío.
 */
export function formatRestrictableLocation(
  value: string | null | undefined,
  { privacyRestricted = false, anonymizedAt = null, addressAllowed = true }: MunicipalityAccess,
): string {
  const label = formatLocationLabel(value);
  if (label) return label;
  if (anonymizedAt) return 'Anonimizado';
  if (privacyRestricted) return 'Datos bloqueados';
  return isRestrictedValue(value, addressAllowed) ? RESTRICTED_BY_PERMISSIONS_LABEL : '';
}

/** Qué falta para activar (cola «Por activar»); null si la fila no trae los requisitos. */
export function formatSubscriberActivationPending(subscriber: SubscriberListItem): string | null {
  const requirements = subscriber.activationRequirements;
  if (!requirements) return null;
  const missing = [
    requirements.fiscalMissing.length > 0
      ? getCommercialActivationDetailLabel('FISCAL_INCOMPLETE')
      : null,
    requirements.contactMissing ? getCommercialActivationDetailLabel('CONTACT_REQUIRED') : null,
  ].filter((label): label is string => label !== null);
  return missing.length > 0 ? missing.join(' · ') : 'Sin datos pendientes';
}

export function formatSubscriberPrimaryService(subscriber: SubscriberListItem): {
  title: string;
  details: string;
} {
  const service = subscriber.primaryService;
  if (!service) {
    return { title: 'Sin servicio principal', details: 'Sin servicios vigentes' };
  }

  const location =
    formatRestrictableLocation(service.city, {
      privacyRestricted: subscriber.privacyRestricted,
      anonymizedAt: subscriber.anonymizedAt,
    }) || 'Sin ubicación';
  const details =
    service.status === 'DRAFT'
      ? [...(location ? [location] : []), 'Borrador', 'Sin servicios vigentes'].join(' · ')
      : [
          ...(location ? [location] : []),
          ...(subscriber.otherLiveServicesCount > 0
            ? [
                `+${subscriber.otherLiveServicesCount} ${subscriber.otherLiveServicesCount === 1 ? 'servicio' : 'servicios'}`,
              ]
            : []),
        ].join(' · ');

  return { title: service.planName || 'Plan no disponible', details };
}

export function formatVatTreatmentLabel(vatTreatment: VatTreatment | undefined): string {
  return vatTreatment ? (VAT_TREATMENT_META[vatTreatment]?.label ?? vatTreatment) : '';
}

export function formatSubscriberDate(value: string): string {
  // Una fecha sin hora (fecha de un documento) no pasa por la zona: en UTC se vería un día antes.
  if (isCivilDayKey(value)) return formatCivilDay(value, { dateStyle: 'medium' });
  return new Intl.DateTimeFormat('es-CO', { dateStyle: 'medium' }).format(new Date(value));
}
