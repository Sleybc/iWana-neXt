import { isStratumRequired, PersonType } from '@iwana/shared';
import { STRATUM_COMMERCIAL_LABEL } from '@/components/crm/stratum-commercial';
import type { ExpedienteRecord } from '@/lib/api-client';
import {
  CUSTOMER_SEGMENT_OPTIONS,
  DEPARTAMENTO_DEFAULT,
  DEPARTAMENTOS,
  DOCUMENT_TYPE_OPTIONS,
  EVALUATION_SOURCE_OPTIONS,
  TECHNICAL_CONFIDENCE_OPTIONS,
  TECHNICAL_VIABILITY_RESULT_OPTIONS,
  TECHNOLOGY_OPTION_OPTIONS,
  getMunicipiosByDepartamento,
} from '@/components/crm/expedientes/expediente-ui';
import type { DraftValues, SectionId } from './types';

export {
  CUSTOMER_SEGMENT_OPTIONS,
  DEPARTAMENTO_DEFAULT,
  DEPARTAMENTOS,
  DOCUMENT_TYPE_OPTIONS,
  EVALUATION_SOURCE_OPTIONS,
  TECHNICAL_CONFIDENCE_OPTIONS,
  TECHNICAL_VIABILITY_RESULT_OPTIONS,
  TECHNOLOGY_OPTION_OPTIONS,
  getMunicipiosByDepartamento,
};

/** Valor de la opción «0»: el vacío no es seleccionable en la lista. */
export const STRATUM_COMMERCIAL_VALUE = 'none';

/** Error del campo cuando se elige 0 con un cliente residencial (nada se guarda). */
export const STRATUM_COMMERCIAL_CONFLICT_MESSAGE =
  'La opción 0 no aplica a un cliente residencial. Cambia primero el Tipo de cliente en Interés del cliente.';

/**
 * El estrato 1–6 es obligatorio solo con uso residencial (regla compartida con la API, ADR-093).
 * El tipo de persona del expediente llega con variantes: se canoniza antes de preguntar.
 */
export function isExpedienteStratumRequired(
  personType: string | null | undefined,
  customerSegment: string | null | undefined,
): boolean {
  return isStratumRequired(
    canonicalizeExpedientePersonType(personType) === 'PERSONA_JURIDICA'
      ? PersonType.JURIDICA
      : PersonType.NATURAL,
    customerSegment,
  );
}

export { STRATUM_COMMERCIAL_LABEL };

export const EMPTY_VALUE = '';

function normalizePersonType(value: string | null | undefined): string {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '_');
}

export function canonicalizeExpedientePersonType(value: string | null | undefined): string {
  const normalized = normalizePersonType(value);

  if (
    normalized === 'PERSONA_JURIDICA' ||
    normalized === 'JURIDICA' ||
    normalized === 'PERSONAJURIDICA' ||
    normalized === 'TIPO_PERSONA_JURIDICA'
  ) {
    return 'PERSONA_JURIDICA';
  }

  if (
    normalized === 'PERSONA_NATURAL' ||
    normalized === 'NATURAL' ||
    normalized === 'PERSONANATURAL' ||
    normalized === 'TIPO_PERSONA_NATURAL'
  ) {
    return 'PERSONA_NATURAL';
  }

  return normalized;
}

function normalizeFullNameSeed(value: string | null | undefined): string {
  return String(value ?? '')
    .trim()
    .replace(/\s+/g, ' ');
}

const COMMON_GIVEN_NAME_TOKENS = new Set([
  'ALEJANDRA',
  'ALEJANDRO',
  'ANDREA',
  'ANDRES',
  'ANGELA',
  'ANTONIO',
  'CAMILA',
  'CARLOS',
  'CAROLINA',
  'DAVID',
  'DANIEL',
  'DANIELA',
  'EDUARDO',
  'ELIANA',
  'FELIPE',
  'GABRIEL',
  'ISABEL',
  'JAVIER',
  'JOSE',
  'JUAN',
  'JULIAN',
  'LAURA',
  'LUIS',
  'LUISA',
  'LUZ',
  'MANUEL',
  'MARIA',
  'MARIO',
  'MIGUEL',
  'NICOLAS',
  'PAOLA',
  'PATRICIA',
  'SANTIAGO',
  'SEBASTIAN',
  'SOFIA',
  'VALENTINA',
]);

function isLikelyGivenNameToken(value: string | null | undefined): boolean {
  const normalizedValue = normalizePersonType(value).replace(/_/g, ' ');
  return COMMON_GIVEN_NAME_TOKENS.has(normalizedValue);
}

function splitNaturalPersonFullName(fullName: string): {
  firstName: string;
  lastName: string;
} {
  const normalizedFullName = normalizeFullNameSeed(fullName);

  if (!normalizedFullName) {
    return { firstName: EMPTY_VALUE, lastName: EMPTY_VALUE };
  }

  const tokens = normalizedFullName.split(' ');

  if (tokens.length === 1) {
    return { firstName: normalizedFullName, lastName: EMPTY_VALUE };
  }

  if (tokens.length === 2) {
    return {
      firstName: tokens[0] ?? EMPTY_VALUE,
      lastName: tokens[1] ?? EMPTY_VALUE,
    };
  }

  if (tokens.length === 3) {
    // Tres palabras siguen siendo ambiguas; si la segunda parece nombre propio,
    // privilegiamos dos nombres y un apellido. Si no, asumimos un nombre y dos apellidos.
    if (isLikelyGivenNameToken(tokens[1])) {
      return {
        firstName: tokens.slice(0, 2).join(' '),
        lastName: tokens[2] ?? EMPTY_VALUE,
      };
    }

    return {
      firstName: tokens[0] ?? EMPTY_VALUE,
      lastName: tokens.slice(1).join(' '),
    };
  }

  if (tokens.length === 4) {
    return {
      firstName: tokens.slice(0, 2).join(' '),
      lastName: tokens.slice(2).join(' '),
    };
  }

  return {
    firstName: tokens.slice(0, -2).join(' '),
    lastName: tokens.slice(-2).join(' '),
  };
}

// Deriva valores iniciales de identificación sin pisar datos ya persistidos o editados.
export function applyIdentificationDerivedDefaults(values: DraftValues): DraftValues {
  const personType = canonicalizeExpedientePersonType(values.personType);
  const fullName = normalizeFullNameSeed(values.fullName);
  const nextValues = personType === values.personType ? values : { ...values, personType };

  if (!fullName) {
    return nextValues;
  }

  if (personType === 'PERSONA_JURIDICA') {
    if (nextValues.companyName?.trim()) {
      return nextValues;
    }

    return {
      ...nextValues,
      companyName: fullName,
    };
  }

  const shouldDeriveFirstName = !nextValues.firstName?.trim();
  const shouldDeriveLastName = !nextValues.lastName?.trim();

  if (!shouldDeriveFirstName && !shouldDeriveLastName) {
    return nextValues;
  }

  const derivedNames = splitNaturalPersonFullName(fullName);

  return {
    ...nextValues,
    ...(shouldDeriveFirstName ? { firstName: derivedNames.firstName } : {}),
    ...(shouldDeriveLastName ? { lastName: derivedNames.lastName } : {}),
  };
}

export const FIELD_LABELS: Record<string, string> = {
  customerSegment: 'Tipo de cliente',
  personType: 'Tipo de persona',
  documentType: 'Tipo de documento',
  documentNumber: 'Número de documento',
  firstName: 'Nombres',
  lastName: 'Apellidos',
  companyName: 'Razón social',
  primaryContactName: 'Nombre del contacto principal',
  primaryContactRole: 'Cargo del contacto',
  phonePrimary: 'Teléfono principal',
  emailPrimary: 'Correo principal',
  altContactName: 'Contacto alternativo',
  altContactPhone: 'Teléfono alternativo',
  address: 'Dirección',
  municipality: 'Municipio',
  department: 'Departamento',
  postalCode: 'Código postal',
  stratum: 'Estrato',
  neighborhood: 'Sector o barrio',
  interestedPlanId: 'Plan de interés',
  additionalProductIds: 'Productos adicionales',
  additionalServiceIds: 'Servicios adicionales',
  coverageResult: 'Resultado de cobertura',
  feasibility: 'Resultado',
  candidateTechnologies: 'Opciones viables',
  availableTechnology: 'Opción recomendada',
  technicalConfidence: 'Nivel de certeza',
  evaluationSource: 'Fuente de evaluación',
  technicalObservations: 'Justificación técnica',
  identityVerified: 'Identidad',
};

export const FIELD_PLACEHOLDERS = {
  documentNumber: 'Número del documento',
  firstName: 'Nombres del cliente',
  lastName: 'Apellidos del cliente',
  companyName: 'Nombre de la empresa',
  primaryContactName: 'Nombre del contacto',
  primaryContactRole: 'Gerente, representante...',
  phonePrimary: '3001234567',
  emailPrimary: 'cliente@empresa.co',
  altContactName: 'Nombre de quien puede contactar',
  altContactPhone: '3001234567',
  address: 'Dirección principal',
  postalCode: '252601',
  neighborhood: 'Barrio o vereda',
  coverageResult: 'Describe brevemente la cobertura disponible, si aplica.',
  technicalObservations: 'Explica brevemente la razón de la decisión técnica.',
} as const;

const IDENTIFICATION_FIELDS_BASE = ['personType', 'documentType', 'documentNumber'] as const;
const IDENTIFICATION_FIELDS_NATURAL = [
  ...IDENTIFICATION_FIELDS_BASE,
  'firstName',
  'lastName',
] as const;
const IDENTIFICATION_FIELDS_JURIDICA = [
  ...IDENTIFICATION_FIELDS_BASE,
  'companyName',
  'primaryContactName',
  'primaryContactRole',
] as const;

export function getIdentificationRelevantFields(
  personType: string | null | undefined,
): readonly string[] {
  if (canonicalizeExpedientePersonType(personType) === 'PERSONA_JURIDICA') {
    return IDENTIFICATION_FIELDS_JURIDICA;
  }
  return IDENTIFICATION_FIELDS_NATURAL;
}

const COMMERCIAL_FIELDS = [
  'customerSegment',
  'interestedPlanId',
  'additionalProductIds',
  'additionalServiceIds',
  'acquisitionChannel',
  'sourceDetail',
] as const;

const SECTION_PAYLOAD_FIELDS: Record<SectionId, readonly string[]> = {
  identification: [...IDENTIFICATION_FIELDS_NATURAL, ...IDENTIFICATION_FIELDS_JURIDICA.slice(3)],
  contact: ['phonePrimary', 'emailPrimary', 'altContactName', 'altContactPhone'],
  location: ['department', 'municipality', 'address', 'postalCode', 'stratum', 'neighborhood'],
  commercial_interest: COMMERCIAL_FIELDS,
  technical_feasibility: [
    'coverageResult',
    'feasibility',
    'candidateTechnologies',
    'availableTechnology',
    'technicalConfidence',
    'evaluationSource',
    'technicalObservations',
  ],
};

/** Campos del PATCH de una sección; los de identificación dependen del tipo de persona. */
export function getSectionPayloadFields(
  sectionId: SectionId,
  personType: string | null | undefined,
): readonly string[] {
  return sectionId === 'identification'
    ? getIdentificationRelevantFields(personType)
    : SECTION_PAYLOAD_FIELDS[sectionId];
}

/** Campos que edita una sección (los que cuentan para «cambios sin guardar»). */
export function getSectionEditableFields(sectionId: SectionId): readonly string[] {
  if (sectionId === 'identification') {
    return [...SECTION_PAYLOAD_FIELDS.identification, 'identityVerified'];
  }
  // Las coordenadas viajan con Dirección.
  return sectionId === 'location'
    ? [...SECTION_PAYLOAD_FIELDS.location, 'latitude', 'longitude']
    : SECTION_PAYLOAD_FIELDS[sectionId];
}

/**
 * Valor del estrato para el PATCH: 1–6, `null` para la opción 0 (borra el valor; solo con uso no
 * residencial) o `undefined` para no enviarlo. El 0 y «Comercial» no se envían como número.
 */
export function getStratumPayloadValue(
  value: string | undefined,
  personType: string | null | undefined,
  customerSegment?: string | null,
): string | null | undefined {
  const stratum = value?.trim();
  const valid = stratum && /^[1-6]$/.test(stratum) ? stratum : undefined;
  return isExpedienteStratumRequired(personType, customerSegment) ? valid : (valid ?? null);
}

export function buildDraftValues(
  expediente: ExpedienteRecord,
  previous: DraftValues = {},
): DraftValues {
  const nextDraft = {
    ...previous,
    fullName: expediente.fullName ?? EMPTY_VALUE,
    personType: canonicalizeExpedientePersonType(expediente.personType),
    documentType: expediente.documentType ?? EMPTY_VALUE,
    documentNumber: expediente.documentNumber ?? previous.documentNumber ?? EMPTY_VALUE,
    firstName: expediente.firstName ?? EMPTY_VALUE,
    lastName: expediente.lastName ?? EMPTY_VALUE,
    companyName: expediente.companyName ?? EMPTY_VALUE,
    primaryContactName: expediente.primaryContactName ?? EMPTY_VALUE,
    primaryContactRole: expediente.primaryContactRole ?? EMPTY_VALUE,
    phonePrimary: expediente.phonePrimary ?? previous.phonePrimary ?? EMPTY_VALUE,
    emailPrimary: expediente.emailPrimary ?? previous.emailPrimary ?? EMPTY_VALUE,
    altContactName: expediente.altContactName ?? EMPTY_VALUE,
    altContactPhone: expediente.altContactPhone ?? previous.altContactPhone ?? EMPTY_VALUE,
    address: expediente.address ?? EMPTY_VALUE,
    municipality: expediente.municipality ?? EMPTY_VALUE,
    department: expediente.department ?? DEPARTAMENTO_DEFAULT,
    postalCode: expediente.postalCode ?? EMPTY_VALUE,
    stratum: expediente.stratum != null ? String(expediente.stratum) : EMPTY_VALUE,
    neighborhood: expediente.neighborhood ?? EMPTY_VALUE,
    latitude: expediente.latitude != null ? String(expediente.latitude) : EMPTY_VALUE,
    longitude: expediente.longitude != null ? String(expediente.longitude) : EMPTY_VALUE,
    interestedPlanId: expediente.interestedPlanId ?? EMPTY_VALUE,
    customerSegment: expediente.customerSegment ?? EMPTY_VALUE,
    additionalProductIds: expediente.additionalProductIds
      ? JSON.stringify(expediente.additionalProductIds)
      : '[]',
    additionalServiceIds: expediente.additionalServiceIds
      ? JSON.stringify(expediente.additionalServiceIds)
      : '[]',
    acquisitionChannel: expediente.acquisitionChannel ?? 'OTRO',
    sourceDetail: expediente.sourceDetail ?? EMPTY_VALUE,
    coverageResult: expediente.coverageResult ?? EMPTY_VALUE,
    feasibility: expediente.feasibility ?? EMPTY_VALUE,
    candidateTechnologies: expediente.candidateTechnologies?.join(',') ?? EMPTY_VALUE,
    availableTechnology: expediente.availableTechnology ?? EMPTY_VALUE,
    technicalConfidence: expediente.technicalConfidence ?? EMPTY_VALUE,
    evaluationSource: expediente.evaluationSource ?? EMPTY_VALUE,
    technicalObservations: expediente.technicalObservations ?? EMPTY_VALUE,
    // La API solo admite `VERIFIED` o `NOT_VERIFIED` exactos; un valor antiguo se lee sin reescribirlo.
    identityVerified: !expediente.identityVerified
      ? EMPTY_VALUE
      : expediente.identityVerified.toUpperCase() === 'VERIFIED'
        ? 'VERIFIED'
        : 'NOT_VERIFIED',
  };

  return applyIdentificationDerivedDefaults(nextDraft);
}

export function getCandidateTechnologiesFromDraft(values: DraftValues): string[] {
  const rawValue = values.candidateTechnologies ?? EMPTY_VALUE;
  return rawValue
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

const TECHNICAL_REQUIRED_FIELDS: Record<string, readonly string[]> = {
  VIABLE: [
    'candidateTechnologies',
    'availableTechnology',
    'technicalConfidence',
    'evaluationSource',
  ],
  VALIDATION_REQUIRED: [
    'candidateTechnologies',
    'technicalConfidence',
    'evaluationSource',
    'technicalObservations',
  ],
  NOT_VIABLE: ['evaluationSource', 'technicalObservations'],
};

/** Campos de viabilidad técnica que el resultado elegido exige y siguen vacíos. */
export function getTechnicalFeasibilityMissingFields(values: DraftValues): string[] {
  const required = TECHNICAL_REQUIRED_FIELDS[values.feasibility?.trim() ?? ''] ?? [];
  return required.filter((field) =>
    field === 'candidateTechnologies'
      ? getCandidateTechnologiesFromDraft(values).length === 0
      : !values[field]?.trim(),
  );
}
