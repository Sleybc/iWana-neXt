import type { ContractResponse } from '@iwana/shared';
import { AccessPermissionKey } from '@iwana/shared';
import { SUBSCRIBER_360_CONTRACT_FIELD_GROUPS } from './subscribers/subscriber-projection';
import type { CoverageCheck } from './expedientes/entities/coverage-check.entity';
import type { ConsentRecord as ConsentRecordV2 } from './expedientes/entities/consent-record-v2.entity';
import type { ContactAttempt } from './expedientes/entities/contact-attempt.entity';
import type { ExpedienteRecord } from './expedientes/entities/expediente-record.entity';
import type { StatusChange } from './expedientes/entities/status-change.entity';

/**
 * ADR-120 ola 5, D-3 (RF-ACC-32, SR-08, SR5-04): grupo de datos personales de cada campo que
 * las respuestas de contratos y expedientes incrustan del titular o del solicitante. Mismos
 * grupos que la ficha del suscriptor (ola 1): `SURFACE` sale con el permiso de la ruta; `EMAIL`
 * se separa de `CONTACT` solo porque el listado le da su propia clave (`contact.email.list`).
 */
export type CrmFieldGroup =
  | 'NONE'
  | 'SURFACE'
  | 'DOCUMENT'
  | 'CONTACT'
  | 'EMAIL'
  | 'ADDRESS'
  | 'PERSONAL'
  /** IP de la autorización: la ve quien puede revocarla y la plataforma (SR5-11, SEC5-02). */
  | 'IP';

/** `list`: listados (claves `.list`). `record`: ficha, subrecursos y respuestas de escritura. */
export type CrmSurfaceMode = 'list' | 'record';

/** Campos que el servicio agrega al expediente al descifrarlo o enriquecerlo (no son columnas). */
type ExpedienteResponseExtra =
  | 'documentNumber'
  | 'phonePrimary'
  | 'emailPrimary'
  | 'altContactPhone'
  | 'siteContactPhone'
  | 'completeness'
  | 'provisioningReadiness'
  | 'privacyMarks'
  | 'privacyRestricted'
  | 'documentNumberRestricted';

/** SR-08: el tipo obliga a clasificar toda columna nueva del expediente. */
export const EXPEDIENTE_FIELD_GROUPS: Readonly<
  Record<keyof ExpedienteRecord | ExpedienteResponseExtra, CrmFieldGroup>
> = {
  id: 'NONE',
  tenantId: 'NONE',
  anonymizedAt: 'NONE',
  anonymizedRequestId: 'NONE',
  status: 'NONE',
  previousStatus: 'NONE',
  statusChangedAt: 'NONE',
  discardReason: 'NONE',
  nextContactAt: 'NONE',
  assignedTo: 'NONE',
  currentResponsibleUserId: 'NONE',
  currentResponsibleAssignedAt: 'NONE',
  dataConsentRevoked: 'NONE',
  personType: 'NONE',
  contactPreference: 'NONE',
  bestContactTime: 'NONE',
  zoneType: 'NONE',
  availabilityWindow: 'NONE',
  source: 'NONE',
  customerSegment: 'NONE',
  acquisitionChannel: 'NONE',
  sourceDetail: 'NONE',
  interestedPlanId: 'NONE',
  additionalProductIds: 'NONE',
  additionalServiceIds: 'NONE',
  campaign: 'NONE',
  casePriority: 'NONE',
  estimatedBudget: 'NONE',
  coverageResult: 'NONE',
  availableTechnology: 'NONE',
  estimatedDistanceM: 'NONE',
  feasibility: 'NONE',
  candidateTechnologies: 'NONE',
  technicalConfidence: 'NONE',
  evaluationSource: 'NONE',
  technicalObservations: 'NONE',
  estimatedEquipment: 'NONE',
  identityVerified: 'NONE',
  legalComplianceStatus: 'NONE',
  paymentMethod: 'NONE',
  billingCycle: 'NONE',
  requiredMaterials: 'NONE',
  ticketId: 'NONE',
  workOrderId: 'NONE',
  inventoryAssignmentRef: 'NONE',
  expansionRequestId: 'NONE',
  executionPolicyRef: 'NONE',
  checklistCompleted: 'NONE',
  evidenceMode: 'NONE',
  conformityEvidenceRef: 'NONE',
  lastRescheduleReason: 'NONE',
  lastRescheduleNotes: 'NONE',
  completenessCommercial: 'NONE',
  completenessLegal: 'NONE',
  completenessTechnical: 'NONE',
  completenessOperational: 'NONE',
  createdBy: 'NONE',
  createdAt: 'NONE',
  updatedAt: 'NONE',
  deletedAt: 'NONE',
  contactAttempts: 'NONE',
  consents: 'NONE',
  coverageChecks: 'NONE',
  statusChanges: 'NONE',
  salesAttributions: 'NONE',
  completeness: 'NONE',
  provisioningReadiness: 'NONE',
  privacyMarks: 'NONE',
  privacyRestricted: 'NONE',
  documentNumberRestricted: 'NONE',
  // Identidad básica y tributarios: salen con la superficie (SR-05).
  fullName: 'SURFACE',
  firstName: 'SURFACE',
  lastName: 'SURFACE',
  companyName: 'SURFACE',
  documentType: 'SURFACE',
  primaryContactRole: 'SURFACE',
  stratum: 'SURFACE',
  fiscalName: 'SURFACE',
  rutReference: 'SURFACE',
  // Los soportes los gobierna la clave de su ruta (`supports.read`); el de identidad con
  // `document.read` queda para la decisión P5-3, y el recibo de servicios con `address.read` (SR5-07).
  documentSupports: 'SURFACE',
  documentNumber: 'DOCUMENT',
  documentNumberEncrypted: 'DOCUMENT',
  documentNumberHash: 'DOCUMENT',
  fiscalDocument: 'DOCUMENT',
  fiscalDocumentEncrypted: 'DOCUMENT',
  fiscalDocumentHmac: 'DOCUMENT',
  primaryContactName: 'CONTACT',
  phonePrimary: 'CONTACT',
  phonePrimaryEncrypted: 'CONTACT',
  phoneSecondaryEncrypted: 'CONTACT',
  altContactName: 'CONTACT',
  altContactPhone: 'CONTACT',
  altContactPhoneEncrypted: 'CONTACT',
  siteContactName: 'CONTACT',
  siteContactPhone: 'CONTACT',
  siteContactPhoneEncrypted: 'CONTACT',
  emailPrimary: 'EMAIL',
  emailPrimaryEncrypted: 'EMAIL',
  emailSecondary: 'EMAIL',
  address: 'ADDRESS',
  municipality: 'ADDRESS',
  department: 'ADDRESS',
  postalCode: 'ADDRESS',
  neighborhood: 'ADDRESS',
  latitude: 'ADDRESS',
  longitude: 'ADDRESS',
  coordinatesSource: 'ADDRESS',
  coordinatesConfidence: 'ADDRESS',
  accessReferences: 'ADDRESS',
  installationAddress: 'ADDRESS',
  specialAccessNotes: 'ADDRESS',
  fiscalAddress: 'ADDRESS',
  gender: 'PERSONAL',
  birthDate: 'PERSONAL',
  commercialNotes: 'PERSONAL',
};

export const CONTACT_ATTEMPT_FIELD_GROUPS: Readonly<Record<keyof ContactAttempt, CrmFieldGroup>> = {
  id: 'NONE',
  tenantId: 'NONE',
  expedienteId: 'NONE',
  attemptedAt: 'NONE',
  channel: 'NONE',
  result: 'NONE',
  durationMinutes: 'NONE',
  advisorId: 'NONE',
  actorName: 'NONE',
  createdAt: 'NONE',
  expediente: 'NONE',
  notes: 'PERSONAL',
};

export const CONSENT_FIELD_GROUPS: Readonly<Record<keyof ConsentRecordV2, CrmFieldGroup>> = {
  id: 'NONE',
  tenantId: 'NONE',
  expedienteId: 'NONE',
  legacyProspectId: 'NONE',
  consentType: 'NONE',
  status: 'NONE',
  legacyAccepted: 'NONE',
  channel: 'NONE',
  obtainedAt: 'NONE',
  legalTextVersion: 'NONE',
  evidenceRef: 'NONE',
  revokedAt: 'NONE',
  revokedReason: 'NONE',
  revokedBy: 'NONE',
  createdAt: 'NONE',
  updatedAt: 'NONE',
  deletedAt: 'NONE',
  expediente: 'NONE',
  // La IP la ve solo quien revoca (SR5-11), en el subrecurso y en la ficha que carga `consents`.
  ipAddress: 'IP',
};

export const COVERAGE_CHECK_FIELD_GROUPS: Readonly<Record<keyof CoverageCheck, CrmFieldGroup>> = {
  id: 'NONE',
  tenantId: 'NONE',
  expedienteId: 'NONE',
  checkedAt: 'NONE',
  result: 'NONE',
  technologyAvailable: 'NONE',
  distanceM: 'NONE',
  snapshotJson: 'NONE',
  checkedBy: 'NONE',
  createdAt: 'NONE',
  expediente: 'NONE',
  latitude: 'ADDRESS',
  longitude: 'ADDRESS',
  addressUsed: 'ADDRESS',
};

export const STATUS_CHANGE_FIELD_GROUPS: Readonly<Record<keyof StatusChange, CrmFieldGroup>> = {
  id: 'NONE',
  tenantId: 'NONE',
  expedienteId: 'NONE',
  fromStatus: 'NONE',
  toStatus: 'NONE',
  changedAt: 'NONE',
  changedBy: 'NONE',
  actorName: 'NONE',
  reason: 'NONE',
  metadataJson: 'NONE',
  createdAt: 'NONE',
  expediente: 'NONE',
};

/** Campos del contrato fuera de `ContractResponse` (cifrado, huella y reloj interno). */
const CONTRACT_EXTRA_FIELD_GROUPS = {
  fiscalDocumentEncrypted: 'DOCUMENT',
  fiscalDocumentHmac: 'DOCUMENT',
  terminatedAt: 'NONE',
  // Lote de la importación de UISP: identificador interno, sin dato personal.
  importBatchId: 'NONE',
} as const satisfies Record<string, CrmFieldGroup>;

/** Líneas de la cronología y del bootstrap que llevan texto libre del asesor sobre el titular. */
const TIMELINE_FIELD_GROUPS = {
  notes: 'PERSONAL',
  // Indicador de la ficha de detalle: revela que el prospecto tiene ubicación (B7).
  hasLocation: 'ADDRESS',
} as const satisfies Record<string, CrmFieldGroup>;

type GroupMap = Readonly<Record<string, CrmFieldGroup>>;

/** Todas las tablas de grupos; la unión por nombre es la que recorre la proyección en profundidad. */
export const CRM_FIELD_GROUP_MAPS: readonly GroupMap[] = [
  EXPEDIENTE_FIELD_GROUPS,
  CONTACT_ATTEMPT_FIELD_GROUPS,
  CONSENT_FIELD_GROUPS,
  COVERAGE_CHECK_FIELD_GROUPS,
  STATUS_CHANGE_FIELD_GROUPS,
  SUBSCRIBER_360_CONTRACT_FIELD_GROUPS as Readonly<Record<keyof ContractResponse, CrmFieldGroup>>,
  CONTRACT_EXTRA_FIELD_GROUPS,
  TIMELINE_FIELD_GROUPS,
];

/** Los nombres repetidos en varias tablas llevan el mismo grupo (lo prueba el cierre de SR-08). */
export const CRM_FIELD_GROUPS: ReadonlyMap<string, CrmFieldGroup> = new Map(
  CRM_FIELD_GROUP_MAPS.flatMap((map) => Object.entries(map)),
);

const K = AccessPermissionKey;

export interface CrmProjectionAccess {
  readonly granted: ReadonlySet<string>;
  /** Token de plataforma: ve todos los grupos, con el documento enmascarado (S-13, SR-09). */
  readonly platform?: boolean;
}

export function crmProjectionAccess(
  effectivePermissions: readonly string[] | undefined,
  platform = false,
): CrmProjectionAccess {
  return { granted: new Set(effectivePermissions ?? []), platform };
}

/**
 * Qué grupos recibe el lector. El listado usa las claves `.list` de cada grupo y la ficha las
 * `.read`; el grupo personal exige `personal.read` en ambos modos. Sin permisos en el
 * request, ni la identidad básica (SR-09). El alcance «asignados» de la ola 1 no se aplica.
 */
export function crmGroupAllowed(
  access: CrmProjectionAccess,
  mode: CrmSurfaceMode,
): (group: CrmFieldGroup) => boolean {
  if (access.platform) return () => true;
  const has = (key: AccessPermissionKey) => access.granted.has(key);
  const list = mode === 'list';
  return (group) => {
    switch (group) {
      case 'NONE':
        return true;
      case 'SURFACE':
        return access.granted.size > 0;
      case 'DOCUMENT':
        // En la ficha el documento sale enmascarado sin `document.read` (S-13), así que basta la superficie.
        return list ? has(K.CRM_SUBSCRIBERS_DOCUMENT_LIST) : access.granted.size > 0;
      case 'CONTACT':
        return has(list ? K.CRM_SUBSCRIBERS_CONTACT_LIST : K.CRM_SUBSCRIBERS_CONTACT_READ);
      case 'EMAIL':
        return list
          ? has(K.CRM_SUBSCRIBERS_CONTACT_EMAIL_LIST) || has(K.CRM_SUBSCRIBERS_CONTACT_LIST)
          : has(K.CRM_SUBSCRIBERS_CONTACT_READ);
      case 'ADDRESS':
        return has(list ? K.CRM_SUBSCRIBERS_ADDRESS_LIST : K.CRM_SUBSCRIBERS_ADDRESS_READ);
      case 'PERSONAL':
        return has(K.CRM_SUBSCRIBERS_PERSONAL_READ);
      case 'IP':
        return has(K.CRM_EXPEDIENTES_CONSENTS_REVOKE);
    }
  };
}

/** Texto de sistema del resumen sin parámetros para una atribución sin motivo de revocación. */
export const ATTRIBUTION_DEFAULT_REASON = 'Atribución comercial registrada';

/** Nota de sistema de la asignación inicial; no la escribe el usuario. */
export const INITIAL_RESPONSIBILITY_NOTE = 'Asignación inicial al creador del expediente';

/** Actividades del resumen cuyo `reason` copia texto libre, con el texto de sistema que se conserva. */
const SUMMARY_FREE_TEXT: ReadonlyArray<readonly [string, string]> = [
  ['attribution:', ATTRIBUTION_DEFAULT_REASON],
  ['responsibility:', INITIAL_RESPONSIBILITY_NOTE],
];

/**
 * El motivo de revocar una atribución y la nota del responsable son texto libre. En la cronología
 * paginada el motivo va por `kind` (y en el historial de atribuciones, por `attributionRole`); en el
 * resumen el servicio copia ambos en `reason`. El `revokedReason` de las autorizaciones y el
 * `reason` de etapas y de sistema no cambian.
 */
function isRestrictedFreeText(key: string, owner: Record<string, unknown>): boolean {
  if (key === 'revokedReason') return owner['kind'] === 'attribution' || 'attributionRole' in owner;
  if (key !== 'reason') return false;
  if (owner['kind'] === 'attribution_revoked') return true;
  return SUMMARY_FREE_TEXT.some(
    ([prefix, systemText]) =>
      String(owner['id']).startsWith(prefix) && owner['reason'] !== systemText,
  );
}

/**
 * Grupo de un campo. `reason` de una actividad de intento de contacto es el texto libre del
 * asesor (SEC5-03): en la cronología resumida el servicio lo copia de `notes`, y en las demás
 * líneas es un motivo de sistema sin grupo.
 */
function groupOf(key: string, owner: Record<string, unknown>): CrmFieldGroup {
  if (key === 'reason' && owner['type'] === 'CONTACT_ATTEMPT') return 'PERSONAL';
  if (isRestrictedFreeText(key, owner)) return 'PERSONAL';
  return CRM_FIELD_GROUPS.get(key) ?? 'NONE';
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    !(value instanceof Date) &&
    !Buffer.isBuffer(value)
  );
}

/**
 * Recorre la respuesta a cualquier profundidad y deja en null (o `[]` en las listas) todo campo
 * cuyo grupo no se concede. Un objeto con `toJSON` se serializa antes, así el reloj interno del
 * contrato nunca sale. Un nombre sin grupo pasa: el cierre de SR-08 prueba que no hay ninguno.
 */
export function projectCrmPersonalData(
  value: unknown,
  allowed: (group: CrmFieldGroup) => boolean,
): unknown {
  if (Array.isArray(value)) return value.map((item) => projectCrmPersonalData(item, allowed));
  if (!isPlainRecord(value)) return value;
  const source =
    typeof (value as { toJSON?: unknown }).toJSON === 'function'
      ? ((value as { toJSON: () => unknown }).toJSON() as Record<string, unknown>)
      : value;
  const projected: Record<string, unknown> = {};
  for (const [key, nested] of Object.entries(source)) {
    const group = groupOf(key, source);
    projected[key] = allowed(group)
      ? projectCrmPersonalData(nested, allowed)
      : Array.isArray(nested)
        ? []
        : null;
  }
  return projected;
}

/**
 * SEC5-04: quita del cuerpo de una escritura, a cualquier profundidad, los campos de un grupo que
 * el usuario no puede leer. El portal reenvía el formulario completo con esos campos en `null`
 * (la ficha se los entregó así), y guardarlos borraría el valor que hay. Se muta el cuerpo en
 * su sitio: el pipe de validación lo lee después. El documento no pasa por aquí (lo rechaza S-13).
 */
export function stripDeniedWriteFields(
  body: unknown,
  allowed: (group: CrmFieldGroup) => boolean,
): void {
  if (Array.isArray(body)) {
    for (const item of body) stripDeniedWriteFields(item, allowed);
    return;
  }
  if (!isPlainRecord(body)) return;
  for (const key of Object.keys(body)) {
    const group = groupOf(key, body);
    if (group !== 'DOCUMENT' && !allowed(group)) delete body[key];
    else stripDeniedWriteFields(body[key], allowed);
  }
}
