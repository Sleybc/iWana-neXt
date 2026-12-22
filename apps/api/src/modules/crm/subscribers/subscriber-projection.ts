import {
  AccessPermissionKey,
  PersonType,
  SubscriberListItem,
  type ContractResponse,
  type PortalSearchItem,
  type PrivacyMark,
  type Subscriber360ExpedienteSummary,
  type SubscriberRecord,
} from '@iwana/shared';
import { maskDocumentNumber } from '../../../common/crypto/fiscal-document.util';
import { Subscriber } from './entities/subscriber.entity';
import { hasRealContact } from './subscriber-contact.util';

// La máscara vive en common para que billing la use sin importar crm (SEC-2).
export { maskDocumentNumber };

/** Finalidades declaradas para los campos personales del listado — ADR-067 §2. */
export const SUBSCRIBER_LIST_FIELD_PURPOSE = {
  documentNumber: 'Identificación en atención telefónica y conciliación de cartera',
  phone: 'Contacto directo',
  altContactPhone: 'Contacto directo',
  whatsapp: 'Contacto directo',
  email: 'Notificación y recuperación de acceso',
  address: 'Despacho técnico',
  neighborhood: 'Despacho técnico',
  city: 'Despacho técnico',
  latitude: 'Verificación de cobertura',
  longitude: 'Verificación de cobertura',
  rowLabel: 'Etiqueta de la fila: distinguir al suscriptor en el listado y en el selector',
} as const;

/** Campos personales opcionales del listado, que salen solo con el permiso de su grupo. */
export type SubscriberListField =
  | 'documentNumber'
  | 'nit'
  | 'nitVerificationDigit'
  | 'phone'
  | 'altContactPhone'
  | 'whatsapp'
  | 'email'
  | 'address'
  | 'neighborhood'
  | 'city'
  | 'department';

/**
 * Grupos de campos del suscriptor (PRD-MOD00 §4.3.5, ADR-120 D4). `SURFACE` sale con el permiso
 * de la superficie (`read`, `read_assigned` o `list`): identidad básica, y estrato, etiquetas y
 * tributarios, que siguen con él (SR-05). `NONE` no es dato personal.
 */
export type SubscriberFieldGroup =
  | 'NONE'
  | 'SURFACE'
  | 'DOCUMENT'
  | 'CONTACT'
  | 'ADDRESS'
  | 'PERSONAL';

/**
 * Lo que el lector puede ver del suscriptor. Se arma con los permisos efectivos que el
 * `PermissionsGuard` dejó en el request, nunca con el rol ni con otra lectura (ADR-120 D4, H-4).
 */
export interface SubscriberProjectionAccess {
  /** Permisos efectivos del request; vacío si el guard no los dejó (SR-09: proyección mínima). */
  readonly granted: ReadonlySet<string>;
  /** Puede ver titulares con datos bloqueados (`privacy.read` o `crm.blocked_data.read`). */
  readonly canSeeBlocked: boolean;
  /** El puerto confirmó una OT o visita activa del lector sobre este suscriptor (SR-03, SR-10). */
  readonly assigned?: boolean;
  /**
   * Token de plataforma: ve todos los grupos y el documento completo, como hoy en el alta
   * (excepción de SR-09). Solo llega a las rutas que admiten la audiencia de plataforma.
   */
  readonly platform?: boolean;
  /**
   * Solo plataforma: el documento sale enmascarado. En el guardado por sección se ve completo solo
   * si la misma petición lo escribió (SEC-02).
   */
  readonly platformDocumentMasked?: boolean;
}

const K = AccessPermissionKey;

/** Permisos efectivos del request como acceso de proyección (SR-09: ausentes, ninguno). */
export function subscriberProjectionAccess(
  effectivePermissions: readonly string[] | undefined,
  options: { assigned?: boolean | undefined; platform?: boolean | undefined } = {},
): SubscriberProjectionAccess {
  const granted = new Set(effectivePermissions ?? []);
  return {
    granted,
    canSeeBlocked: granted.has(K.PRIVACY_READ) || granted.has(K.CRM_BLOCKED_DATA_READ),
    ...(options.assigned !== undefined ? { assigned: options.assigned } : {}),
    ...(options.platform ? { platform: true } : {}),
  };
}

/** Grupo de la ficha con alcance: la clave «todos» o la «asignados» con asignación confirmada. */
function hasScoped(
  access: SubscriberProjectionAccess,
  all: AccessPermissionKey,
  assigned: AccessPermissionKey,
): boolean {
  return access.granted.has(all) || (access.granted.has(assigned) && access.assigned === true);
}

/** Visibilidad de cada grupo en la ficha y la 360°. `DOCUMENT` sale enmascarado sin el permiso. */
export interface RecordGroupAccess {
  surface: boolean;
  documentFull: boolean;
  contact: boolean;
  address: boolean;
  personal: boolean;
}

export function recordGroupAccess(access: SubscriberProjectionAccess): RecordGroupAccess {
  if (access.platform) {
    return {
      surface: true,
      documentFull: access.platformDocumentMasked !== true,
      contact: true,
      address: true,
      personal: true,
    };
  }
  return {
    surface: hasScoped(access, K.CRM_SUBSCRIBERS_READ, K.CRM_SUBSCRIBERS_READ_ASSIGNED),
    documentFull: access.granted.has(K.CRM_SUBSCRIBERS_DOCUMENT_READ),
    contact: hasScoped(
      access,
      K.CRM_SUBSCRIBERS_CONTACT_READ,
      K.CRM_SUBSCRIBERS_CONTACT_READ_ASSIGNED,
    ),
    address: hasScoped(
      access,
      K.CRM_SUBSCRIBERS_ADDRESS_READ,
      K.CRM_SUBSCRIBERS_ADDRESS_READ_ASSIGNED,
    ),
    personal: access.granted.has(K.CRM_SUBSCRIBERS_PERSONAL_READ),
  };
}

/** Pares «todos» / «asignados» de los grupos de la ficha (SR-03). */
export const SUBSCRIBER_ASSIGNED_SCOPE_PAIRS: ReadonlyArray<
  readonly [AccessPermissionKey, AccessPermissionKey]
> = [
  [K.CRM_SUBSCRIBERS_READ, K.CRM_SUBSCRIBERS_READ_ASSIGNED],
  [K.CRM_SUBSCRIBERS_CONTACT_READ, K.CRM_SUBSCRIBERS_CONTACT_READ_ASSIGNED],
  [K.CRM_SUBSCRIBERS_ADDRESS_READ, K.CRM_SUBSCRIBERS_ADDRESS_READ_ASSIGNED],
];

/**
 * SR-08: grupo de cada campo de la ficha y la 360°. El tipo obliga a clasificar todo campo nuevo
 * de `SubscriberRecord`; la proyección se aplica desde este mapa.
 */
export const SUBSCRIBER_RECORD_FIELD_GROUPS: Readonly<
  Record<keyof SubscriberRecord, SubscriberFieldGroup>
> = {
  id: 'NONE',
  tenantId: 'NONE',
  partyId: 'NONE',
  userId: 'NONE',
  privacyRestricted: 'NONE',
  anonymizedAt: 'NONE',
  anonymizedRequestId: 'NONE',
  status: 'NONE',
  personType: 'NONE',
  customerSegment: 'NONE',
  expedienteId: 'NONE',
  convertedAt: 'NONE',
  activatedAt: 'NONE',
  createdAt: 'NONE',
  updatedAt: 'NONE',
  deletedAt: 'NONE',
  createdBy: 'NONE',
  contactPending: 'NONE',
  hasLiveContracts: 'NONE',
  pendingSignature: 'NONE',
  activationRequirements: 'NONE',
  privacyMarks: 'NONE',
  documentNumberRestricted: 'NONE',
  fiscalCompleteness: 'NONE',
  contractAutoCreationIssue: 'NONE',
  firstName: 'SURFACE',
  lastName: 'SURFACE',
  businessName: 'SURFACE',
  commercialName: 'SURFACE',
  documentType: 'SURFACE',
  legalRepresentative: 'SURFACE',
  externalId: 'SURFACE',
  stratum: 'SURFACE',
  tags: 'SURFACE',
  vatTreatment: 'SURFACE',
  taxRegime: 'SURFACE',
  vatResponsibility: 'SURFACE',
  rutResponsibilities: 'SURFACE',
  documentNumber: 'DOCUMENT',
  nit: 'DOCUMENT',
  nitVerificationDigit: 'DOCUMENT',
  email: 'CONTACT',
  phone: 'CONTACT',
  whatsapp: 'CONTACT',
  altContactName: 'CONTACT',
  altContactPhone: 'CONTACT',
  address: 'ADDRESS',
  neighborhood: 'ADDRESS',
  city: 'ADDRESS',
  department: 'ADDRESS',
  postalCode: 'ADDRESS',
  latitude: 'ADDRESS',
  longitude: 'ADDRESS',
  coverageNodeId: 'ADDRESS',
  birthDate: 'PERSONAL',
  manualOverrideReason: 'PERSONAL',
};

/** SR-08: resumen del expediente en la 360°. */
export const SUBSCRIBER_360_EXPEDIENTE_FIELD_GROUPS: Readonly<
  Record<keyof Subscriber360ExpedienteSummary, SubscriberFieldGroup>
> = {
  id: 'NONE',
  status: 'NONE',
  source: 'NONE',
  createdAt: 'NONE',
  statusChangedAt: 'NONE',
  paymentMethod: 'NONE',
  billingCycle: 'NONE',
  interestedPlanId: 'NONE',
  additionalProductIds: 'NONE',
  additionalServiceIds: 'NONE',
  fullName: 'SURFACE',
  fiscalName: 'SURFACE',
  commercialNotes: 'PERSONAL',
};

/**
 * SR-08: contratos incrustados en la 360°. `fiscalDocument` ya sale enmascarado sin
 * `document.read` (`maskContractFiscalDocument`); `alias` es la etiqueta del servicio.
 */
export const SUBSCRIBER_360_CONTRACT_FIELD_GROUPS: Readonly<
  Record<keyof ContractResponse, SubscriberFieldGroup>
> = {
  id: 'NONE',
  tenantId: 'NONE',
  quoteId: 'NONE',
  subscriberId: 'NONE',
  planId: 'NONE',
  planSnapshotJson: 'NONE',
  status: 'NONE',
  statusReasonCode: 'NONE',
  statusChangedAt: 'NONE',
  customerSegment: 'NONE',
  serviceUsage: 'NONE',
  installationStratum: 'NONE',
  // SECD3-02: apunta a un recibo con la dirección del predio.
  stratumEvidenceMediaId: 'ADDRESS',
  hasStratumEvidence: 'NONE',
  vatSnapshot: 'NONE',
  additionalProductIds: 'NONE',
  additionalServiceIds: 'NONE',
  paymentMethod: 'NONE',
  installationFee: 'NONE',
  installationVatSnapshot: 'NONE',
  additionalVatSnapshot: 'NONE',
  billingCycleDay: 'NONE',
  billingCycleMissing: 'NONE',
  sourceExpedienteId: 'NONE',
  billingCycle: 'NONE',
  startDate: 'NONE',
  endDate: 'NONE',
  titularAnonymizedAt: 'NONE',
  createdAt: 'NONE',
  updatedAt: 'NONE',
  deletedAt: 'NONE',
  alias: 'SURFACE',
  fiscalName: 'SURFACE',
  fiscalDocument: 'DOCUMENT',
  installationAddress: 'ADDRESS',
  installationCity: 'ADDRESS',
  installationDepartment: 'ADDRESS',
  installationPostalCode: 'ADDRESS',
  installationNotes: 'ADDRESS',
  fiscalAddress: 'ADDRESS',
};

/**
 * SR-08: listado y búsqueda. En el listado el grupo personal sale por su clave `.list` (P-3):
 * documento con `document.list` (completo solo con `document.read`), teléfonos con
 * `contact.list`, correo con `contact.email.list` y dirección con `address.list`. Coordenadas,
 * código postal, nodo y contacto alterno no salen en el listado (SR-04).
 *
 * `primaryService.city` y `alias` van con la superficie: hoy los ven todas las categorías con
 * listado; llevarlos a Dirección se los quitaría a NOC, SALES y ACCOUNTANT (decisión abierta).
 */
export const SUBSCRIBER_LIST_FIELD_GROUPS: Readonly<
  Record<keyof SubscriberListItem, SubscriberFieldGroup>
> = {
  id: 'NONE',
  tenantId: 'NONE',
  partyId: 'NONE',
  userId: 'NONE',
  privacyRestricted: 'NONE',
  anonymizedAt: 'NONE',
  anonymizedRequestId: 'NONE',
  status: 'NONE',
  personType: 'NONE',
  customerSegment: 'NONE',
  expedienteId: 'NONE',
  convertedAt: 'NONE',
  activatedAt: 'NONE',
  createdAt: 'NONE',
  updatedAt: 'NONE',
  contactPending: 'NONE',
  hasLiveContracts: 'NONE',
  otherLiveServicesCount: 'NONE',
  pendingSignature: 'NONE',
  activationRequirements: 'NONE',
  privacyMarks: 'NONE',
  documentNumberRestricted: 'NONE',
  stratum: 'SURFACE',
  vatTreatment: 'SURFACE',
  taxRegime: 'SURFACE',
  vatResponsibility: 'SURFACE',
  rutResponsibilities: 'SURFACE',
  legalRepresentative: 'SURFACE',
  documentType: 'SURFACE',
  firstName: 'SURFACE',
  lastName: 'SURFACE',
  businessName: 'SURFACE',
  commercialName: 'SURFACE',
  primaryService: 'SURFACE',
  tags: 'SURFACE',
  documentNumber: 'DOCUMENT',
  nit: 'DOCUMENT',
  nitVerificationDigit: 'DOCUMENT',
  phone: 'CONTACT',
  altContactPhone: 'CONTACT',
  whatsapp: 'CONTACT',
  email: 'CONTACT',
  address: 'ADDRESS',
  neighborhood: 'ADDRESS',
  city: 'ADDRESS',
  department: 'ADDRESS',
  latitude: 'ADDRESS',
  longitude: 'ADDRESS',
};

/**
 * SR-08: ítem de suscriptor de la búsqueda del portal. `municipality` y `maskedDocument` van con
 * la superficie por la misma equivalencia que `primaryService.city`: hoy los ven todas las
 * categorías con listado, y `maskedDocument` llega siempre enmascarado (ADR-119 §2.1).
 */
export const SUBSCRIBER_PORTAL_SEARCH_FIELD_GROUPS: Readonly<
  Record<keyof Extract<PortalSearchItem, { type: 'subscriber' }>, SubscriberFieldGroup>
> = {
  type: 'NONE',
  id: 'NONE',
  privacy: 'NONE',
  status: 'NONE',
  personType: 'NONE',
  matchedBy: 'NONE',
  title: 'SURFACE',
  municipality: 'SURFACE',
  maskedDocument: 'SURFACE',
};

/** Campos del listado que el lector recibe por sus claves `.list`; null sin `crm.subscribers.list`. */
export function subscriberListFieldsFor(
  granted: ReadonlySet<string>,
): SubscriberListField[] | null {
  if (!granted.has(K.CRM_SUBSCRIBERS_LIST)) return null;
  return [
    ...(granted.has(K.CRM_SUBSCRIBERS_DOCUMENT_LIST)
      ? (['documentNumber', 'nit', 'nitVerificationDigit'] as const)
      : []),
    ...(granted.has(K.CRM_SUBSCRIBERS_CONTACT_LIST)
      ? (['phone', 'altContactPhone', 'whatsapp'] as const)
      : []),
    ...(granted.has(K.CRM_SUBSCRIBERS_CONTACT_EMAIL_LIST) ? (['email'] as const) : []),
    ...(granted.has(K.CRM_SUBSCRIBERS_ADDRESS_LIST)
      ? (['address', 'neighborhood', 'city', 'department'] as const)
      : []),
  ];
}

type SubscriberWithDecryptedFields = Subscriber & {
  documentNumber?: string | null;
  email?: string | null;
  phone?: string | null;
  altContactPhone?: string | null;
  privacyMarks?: PrivacyMark[];
  hasLiveContracts?: boolean;
  anonymizedAt?: Date | null;
  anonymizedRequestId?: string | null;
  primaryService?: SubscriberListItem['primaryService'];
  otherLiveServicesCount?: number;
};

function toIsoOrNull(value: Date | string | null | undefined): string | null {
  if (value == null) return null;
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

/**
 * NIT y dígito con la regla de `crm.subscribers.document.read` (S-13): en persona natural
 * el NIT es la cédula, así que sin el permiso se enmascara igual que `documentNumber`.
 * El de persona jurídica identifica a la empresa (dato público del RUES, fuera de la Ley
 * 1581) y viaja completo, como ya asume el portal al mostrarlo y editarlo.
 */
export function projectSubscriberNit(
  subscriber: Pick<Subscriber, 'personType' | 'nit' | 'nitVerificationDigit'>,
  canReadDocument: boolean,
): Pick<Subscriber, 'nit' | 'nitVerificationDigit'> {
  if (canReadDocument || subscriber.personType === PersonType.JURIDICA) {
    return { nit: subscriber.nit, nitVerificationDigit: subscriber.nitVerificationDigit };
  }
  return {
    nit: maskDocumentNumber(subscriber.nit),
    nitVerificationDigit: maskDocumentNumber(subscriber.nitVerificationDigit),
  };
}

/** Pone en null los campos de `target` cuyo grupo no se concede. */
export function nullDeniedFields<T extends object>(
  target: T,
  groups: Readonly<Partial<Record<keyof T, SubscriberFieldGroup>>>,
  allowed: (group: SubscriberFieldGroup) => boolean,
): T {
  for (const [field, group] of Object.entries(groups) as Array<[string, SubscriberFieldGroup]>) {
    if (!(field in target) || allowed(group)) continue;
    // Las listas del contrato no admiten null: quedan vacías.
    const value: unknown = (target as Record<string, unknown>)[field];
    Object.assign(target, { [field]: Array.isArray(value) ? [] : null });
  }
  return target;
}

/** Predicado de grupos de la ficha. `DOCUMENT` se decide aparte: enmascarado con la superficie. */
export function recordGroupAllowed(
  groups: RecordGroupAccess,
): (group: SubscriberFieldGroup) => boolean {
  return (group) => {
    switch (group) {
      case 'NONE':
        return true;
      case 'SURFACE':
      case 'DOCUMENT':
        return groups.surface || (group === 'DOCUMENT' && groups.documentFull);
      case 'CONTACT':
        return groups.contact;
      case 'ADDRESS':
        return groups.address;
      case 'PERSONAL':
        return groups.personal;
    }
  };
}

/** Lista cerrada del listado; sin las claves de grupo solo salen los campos base. */
export function projectSubscriberForList(
  subscriber: SubscriberWithDecryptedFields,
  access: SubscriberProjectionAccess,
): SubscriberListItem {
  const canSeeBlocked = access.canSeeBlocked;
  const canReadDocument = access.granted.has(K.CRM_SUBSCRIBERS_DOCUMENT_READ);
  const anonymizedAt = toIsoOrNull(subscriber.anonymizedAt);
  const privacyRestricted =
    anonymizedAt === null &&
    (subscriber.privacyMarks ?? []).includes('DATOS_BLOQUEADOS') &&
    !canSeeBlocked;
  const redactServiceLocation = privacyRestricted || anonymizedAt !== null;
  const primaryService = subscriber.primaryService
    ? {
        ...subscriber.primaryService,
        city: redactServiceLocation ? null : subscriber.primaryService.city,
        alias: redactServiceLocation ? null : subscriber.primaryService.alias,
      }
    : null;
  const output: Record<string, unknown> = {
    id: subscriber.id,
    tenantId: subscriber.tenantId,
    partyId: subscriber.partyId,
    userId: subscriber.userId ?? null,
    privacyRestricted,
    anonymizedAt,
    anonymizedRequestId: subscriber.anonymizedRequestId ?? null,
    status: subscriber.status,
    personType: subscriber.personType,
    customerSegment: subscriber.customerSegment,
    stratum: subscriber.stratum,
    vatTreatment: subscriber.vatTreatment,
    vatResponsibility: subscriber.vatResponsibility ?? null,
    rutResponsibilities: subscriber.rutResponsibilities ?? [],
    legalRepresentative:
      subscriber.legalRepresentativePartyId && subscriber.legalRepresentativeDisplayName
        ? {
            partyId: subscriber.legalRepresentativePartyId,
            displayName: subscriber.legalRepresentativeDisplayName,
          }
        : null,
    taxRegime: subscriber.taxRegime ?? null,
    expedienteId: subscriber.expedienteId ?? null,
    convertedAt: toIsoOrNull(subscriber.convertedAt),
    activatedAt: toIsoOrNull(subscriber.activatedAt),
    documentType: subscriber.documentType,
    firstName: subscriber.firstName,
    lastName: subscriber.lastName,
    businessName: subscriber.businessName,
    commercialName: subscriber.commercialName,
    createdAt: subscriber.createdAt.toISOString(),
    updatedAt: toIsoOrNull(subscriber.updatedAt) ?? subscriber.createdAt.toISOString(),
    contactPending: !hasRealContact(subscriber),
    hasLiveContracts: subscriber.hasLiveContracts === true,
    primaryService,
    otherLiveServicesCount: subscriber.otherLiveServicesCount ?? 0,
    privacyMarks: subscriber.privacyMarks ?? [],
    documentNumberRestricted: !canReadDocument,
  };

  if (privacyRestricted || anonymizedAt !== null) {
    Object.assign(output, {
      stratum: null,
      firstName: null,
      lastName: null,
      businessName: null,
      commercialName: null,
      legalRepresentative: null,
      documentNumber: null,
      nit: null,
      nitVerificationDigit: null,
      phone: null,
      altContactPhone: null,
      whatsapp: null,
      email: null,
      address: null,
      neighborhood: null,
      city: null,
      department: null,
      latitude: null,
      longitude: null,
      contactPending: false,
    });
    return output as unknown as SubscriberListItem;
  }

  // SR-09: sin `crm.subscribers.list` en el request, ni la identidad básica.
  const surface = access.granted.has(K.CRM_SUBSCRIBERS_LIST);
  nullDeniedFields(output, SUBSCRIBER_LIST_FIELD_GROUPS, (group) => group === 'NONE' || surface);

  const allowedFields = subscriberListFieldsFor(access.granted) ?? [];
  const fieldValues: Record<SubscriberListField, unknown> = {
    documentNumber: canReadDocument
      ? subscriber.documentNumber
      : maskDocumentNumber(subscriber.documentNumber),
    ...projectSubscriberNit(subscriber, canReadDocument),
    phone: subscriber.phone,
    altContactPhone: subscriber.altContactPhone,
    whatsapp: subscriber.whatsapp,
    email: subscriber.email,
    address: subscriber.address,
    neighborhood: subscriber.neighborhood,
    city: subscriber.city,
    department: subscriber.department,
  };

  for (const field of allowedFields) {
    const value = fieldValues[field];
    if (value !== null && value !== undefined) output[field] = value;
  }

  return output as unknown as SubscriberListItem;
}

/** Nombre visible del titular: razón social en persona jurídica, nombre y apellido en natural. */
export function subscriberDisplayName(
  subscriber: Pick<Subscriber, 'personType' | 'firstName' | 'lastName' | 'businessName'>,
): string | null {
  const name =
    subscriber.personType === PersonType.JURIDICA
      ? subscriber.businessName
      : [subscriber.firstName, subscriber.lastName].filter(Boolean).join(' ');
  return name?.trim() || null;
}
