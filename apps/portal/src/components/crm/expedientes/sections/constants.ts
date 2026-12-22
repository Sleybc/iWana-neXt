import { BriefcaseBusiness, MapPin, Phone, ShieldCheck, UserRound, Wrench } from 'lucide-react';
import { isStratumRequired, PersonType } from '@iwana/shared';
import { STRATUM_COMMERCIAL_LABEL } from '@/components/crm/stratum-commercial';
import type {
  CompletenessResult,
  ExpedienteRecord,
  SectionCompletenessItem,
} from '@/lib/api-client';
import {
  ACQUISITION_CHANNEL_OPTIONS,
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
import type { CompletenessDimension, DraftValues, SectionConfig, SectionId } from './types';

export {
  ACQUISITION_CHANNEL_OPTIONS,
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

const IDENTIFICATION_REQUIRED_FIELDS_BASE = [
  'personType',
  'documentType',
  'documentNumber',
] as const;
const IDENTIFICATION_REQUIRED_FIELDS_NATURAL = ['firstName', 'lastName'] as const;
const IDENTIFICATION_REQUIRED_FIELDS_JURIDICA = [
  'companyName',
  'primaryContactName',
  'primaryContactRole',
] as const;

export const BACKEND_SECTION_KEY_BY_UI_SECTION: Record<SectionId | 'document_support', string> = {
  identification: 'identification',
  contact: 'contact',
  location: 'address',
  commercial_interest: 'customerInterest',
  technical_feasibility: 'technicalFeasibility',
  legal_consent: 'legalCompliance',
  document_support: 'documentSupport',
};

const NATURAL_PERSON_DOCUMENT_KEYS = ['identity_document', 'utility_bill'] as const;
const LEGAL_ENTITY_DOCUMENT_KEYS = [
  'chamber_of_commerce',
  'rut',
  'legal_representative_id',
] as const;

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

function isLegalEntityPersonType(value: string | null | undefined): boolean {
  return canonicalizeExpedientePersonType(value) === 'PERSONA_JURIDICA';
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

function getRequiredDocumentKeysByPersonType(
  personType: string | null | undefined,
): readonly string[] {
  return isLegalEntityPersonType(personType)
    ? LEGAL_ENTITY_DOCUMENT_KEYS
    : NATURAL_PERSON_DOCUMENT_KEYS;
}

export function calculateDocumentSupportCompletion(
  personType: string | null | undefined,
  documentSupports: ExpedienteRecord['documentSupports'],
): number {
  const requiredDocumentKeys = getRequiredDocumentKeysByPersonType(personType);

  if (requiredDocumentKeys.length === 0) {
    return 0;
  }

  const supports = documentSupports && typeof documentSupports === 'object' ? documentSupports : {};

  const uploadedCount = requiredDocumentKeys.filter((key) => {
    const item = supports[key];
    return (
      item &&
      typeof item === 'object' &&
      Array.isArray((item as { versions?: unknown[] }).versions) &&
      ((item as { versions?: unknown[] }).versions?.length ?? 0) > 0
    );
  }).length;

  return Math.round((uploadedCount / requiredDocumentKeys.length) * 100);
}

export function getBackendSectionCompletion(
  sectionCompleteness: SectionCompletenessItem[] | null | undefined,
  sectionId: SectionId | 'document_support',
): number | null {
  const backendKey = BACKEND_SECTION_KEY_BY_UI_SECTION[sectionId];
  const match = sectionCompleteness?.find((section) => section.key === backendKey);
  return typeof match?.percentage === 'number' ? match.percentage : null;
}

export const FIELD_LABELS: Record<string, string> = {
  fullName: 'Nombre completo',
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
  altContactName: 'Nombre contacto alternativo',
  altContactPhone: 'Teléfono contacto alternativo',
  address: 'Dirección',
  municipality: 'Municipio',
  department: 'Departamento',
  postalCode: 'Código postal',
  stratum: 'Estrato',
  neighborhood: 'Sector / Barrio',
  latitude: 'Latitud',
  longitude: 'Longitud',
  interestedPlanId: 'Plan de interés',
  additionalProductIds: 'Productos adicionales',
  additionalServiceIds: 'Servicios adicionales',
  acquisitionChannel: 'Canal de captación',
  sourceDetail: 'Detalle de origen',
  coverageResult: 'Resultado de cobertura',
  feasibility: 'Resultado de viabilidad',
  candidateTechnologies: 'Opciones viables',
  availableTechnology: 'Opción principal recomendada',
  technicalConfidence: 'Nivel de certeza',
  evaluationSource: 'Fuente de evaluación',
  technicalObservations: 'Justificación técnica',
  identityVerified: 'Identidad verificada',
  legalComplianceStatus: 'Tratamiento de datos personales',
};

export const FIELD_PLACEHOLDERS: Record<string, string> = {
  fullName: 'Nombre o razón social',
  personType: 'Persona natural o jurídica',
  documentType: 'CC, NIT, CE...',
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
  municipality: 'Selecciona el municipio',
  department: 'Cundinamarca',
  postalCode: '252601',
  stratum: 'Estrato 1 a 6',
  neighborhood: 'Barrio o vereda',
  latitude: '4.7110',
  longitude: '-74.0721',
  interestedPlanId: 'Plan o referencia comercial',
  additionalProductIds: 'Productos adicionales',
  additionalServiceIds: 'Servicios adicionales',
  acquisitionChannel: 'Canal de adquisición',
  sourceDetail: 'Detalle de campaña u observación',
  coverageResult: 'Describe brevemente la cobertura disponible, si aplica.',
  feasibility: 'Selecciona el resultado técnico',
  technicalObservations: 'Explica brevemente la razón de la decisión técnica.',
  identityVerified: 'Verificado / Sin verificar',
  legalComplianceStatus: 'Autoriza / No autoriza',
};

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

export function hasPersistedIdentificationData(values: DraftValues): boolean {
  const relevantFields = getIdentificationRelevantFields(values.personType);
  return relevantFields.some((field) => values[field]?.trim());
}

export function getIdentificationValidationMessage(values: DraftValues): string | null {
  const personType = canonicalizeExpedientePersonType(values.personType);

  if (!personType) {
    return `${FIELD_LABELS.personType} es requerido.`;
  }

  if (personType !== 'PERSONA_NATURAL' && personType !== 'PERSONA_JURIDICA') {
    return `${FIELD_LABELS.personType} no es válido.`;
  }

  const missingBaseField = IDENTIFICATION_REQUIRED_FIELDS_BASE.find(
    (field) => !values[field]?.trim(),
  );

  if (missingBaseField) {
    return `${FIELD_LABELS[missingBaseField]} es requerido.`;
  }

  const specificRequiredFields =
    personType === 'PERSONA_JURIDICA'
      ? IDENTIFICATION_REQUIRED_FIELDS_JURIDICA
      : IDENTIFICATION_REQUIRED_FIELDS_NATURAL;

  const missingSpecificField = specificRequiredFields.find((field) => !values[field]?.trim());

  if (missingSpecificField) {
    return `${FIELD_LABELS[missingSpecificField]} es requerido.`;
  }

  return null;
}

/**
 * Campos que edita una sección (los que pinta, envía o cuentan para su avance). Viabilidad técnica
 * también edita latitud y longitud, que se guardan en Dirección.
 */
export function getSectionEditableFields(sectionId: SectionId): string[] {
  const section = SECTIONS.find((candidate) => candidate.id === sectionId);
  if (!section) return [];
  return [
    ...new Set([...section.renderFields, ...section.payloadFields, ...section.completionFields]),
  ];
}

/** Secciones con cambios sin guardar: algún campo difiere de lo que trajo el servidor. */
export function getDirtySections(draft: DraftValues, saved: DraftValues): Set<SectionId> {
  const dirty = new Set<SectionId>();
  for (const section of SECTIONS) {
    const changed = getSectionEditableFields(section.id).some(
      (field) => (draft[field] ?? '') !== (saved[field] ?? ''),
    );
    if (changed) dirty.add(section.id);
  }
  return dirty;
}

export const SECTIONS: SectionConfig[] = [
  {
    id: 'identification',
    label: 'Identificación',
    description: 'Datos base del cliente o razón social.',
    icon: UserRound,
    renderFields: [...IDENTIFICATION_FIELDS_NATURAL, ...IDENTIFICATION_FIELDS_JURIDICA.slice(3)],
    payloadFields: [...IDENTIFICATION_FIELDS_NATURAL, ...IDENTIFICATION_FIELDS_JURIDICA.slice(3)],
    completionFields: [
      ...IDENTIFICATION_FIELDS_NATURAL,
      ...IDENTIFICATION_FIELDS_JURIDICA.slice(3),
    ],
  },
  {
    id: 'contact',
    label: 'Contacto',
    description: 'Canales directos para seguimiento comercial.',
    icon: Phone,
    renderFields: ['phonePrimary', 'emailPrimary', 'altContactName', 'altContactPhone'],
    payloadFields: ['phonePrimary', 'emailPrimary', 'altContactName', 'altContactPhone'],
    completionFields: ['phonePrimary', 'emailPrimary', 'altContactName', 'altContactPhone'],
  },
  {
    id: 'location',
    label: 'Dirección',
    description: 'Dirección del cliente.',
    icon: MapPin,
    renderFields: [
      'department',
      'municipality',
      'address',
      'postalCode',
      'stratum',
      'neighborhood',
    ],
    payloadFields: [
      'department',
      'municipality',
      'address',
      'postalCode',
      'stratum',
      'neighborhood',
    ],
    completionFields: [
      'department',
      'municipality',
      'address',
      'postalCode',
      'stratum',
      'neighborhood',
    ],
  },
  {
    id: 'commercial_interest',
    label: 'Interés del cliente',
    description: 'Plan deseado y origen de la oportunidad.',
    icon: BriefcaseBusiness,
    renderFields: [
      'customerSegment',
      'interestedPlanId',
      'additionalProductIds',
      'additionalServiceIds',
      'acquisitionChannel',
      'sourceDetail',
    ],
    payloadFields: [
      'customerSegment',
      'interestedPlanId',
      'additionalProductIds',
      'additionalServiceIds',
      'acquisitionChannel',
      'sourceDetail',
    ],
    completionFields: ['interestedPlanId', 'acquisitionChannel'],
  },
  {
    id: 'technical_feasibility',
    label: 'Viabilidad técnica',
    description: 'Define la viabilidad, las alternativas de conexión y la opción recomendada.',
    icon: Wrench,
    renderFields: [
      'coverageResult',
      'feasibility',
      'candidateTechnologies',
      'availableTechnology',
      'technicalConfidence',
      'evaluationSource',
      'technicalObservations',
    ],
    payloadFields: [
      'coverageResult',
      'feasibility',
      'candidateTechnologies',
      'availableTechnology',
      'technicalConfidence',
      'evaluationSource',
      'technicalObservations',
    ],
    completionFields: [
      'feasibility',
      'candidateTechnologies',
      'evaluationSource',
      'technicalConfidence',
      'latitude',
      'longitude',
    ],
  },
  {
    id: 'legal_consent',
    label: 'Cumplimiento legal',
    description: 'Confirma verificación de identidad y autorización de tratamiento de datos.',
    icon: ShieldCheck,
    renderFields: ['identityVerified', 'legalComplianceStatus'],
    payloadFields: ['identityVerified', 'legalComplianceStatus'],
    completionFields: ['identityVerified', 'legalComplianceStatus'],
  },
];

export const DIMENSION_SECTION_GROUPS: Record<CompletenessDimension, readonly SectionId[]> = {
  commercial: ['identification', 'contact', 'commercial_interest'],
  legal: ['legal_consent'],
  technical: ['location', 'technical_feasibility'],
  operational: [],
};

export function getSectionRenderFields(
  sectionId: SectionId,
  personType: string | null | undefined,
): readonly string[] {
  if (sectionId === 'identification') {
    return getIdentificationRelevantFields(personType);
  }

  const section = SECTIONS.find((current) => current.id === sectionId);
  return section?.renderFields ?? [];
}

export function getSectionPayloadFields(
  sectionId: SectionId,
  personType: string | null | undefined,
): readonly string[] {
  if (sectionId === 'identification') {
    return getIdentificationRelevantFields(personType);
  }

  const section = SECTIONS.find((current) => current.id === sectionId);
  return section?.payloadFields ?? [];
}

export function getSectionCompletionFields(
  sectionId: SectionId,
  personType: string | null | undefined,
  customerSegment?: string | null,
): readonly string[] {
  if (sectionId === 'identification') {
    return getIdentificationRelevantFields(personType);
  }

  const section = SECTIONS.find((current) => current.id === sectionId);
  const fields = section?.completionFields ?? [];
  // El estrato es opcional con uso no residencial: no deja incompleta la sección.
  return sectionId === 'location' && !isExpedienteStratumRequired(personType, customerSegment)
    ? fields.filter((field) => field !== 'stratum')
    : fields;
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
    identityVerified: expediente.identityVerified ?? EMPTY_VALUE,
    legalComplianceStatus: expediente.legalComplianceStatus ?? EMPTY_VALUE,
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

/** «Para guardar como X falta: A y B.»; null si no falta nada. */
export function getTechnicalFeasibilityMissingMessage(values: DraftValues): string | null {
  const missing = getTechnicalFeasibilityMissingFields(values).map(
    (field) => FIELD_LABELS[field] ?? field,
  );
  if (missing.length === 0) return null;
  const result = TECHNICAL_VIABILITY_RESULT_OPTIONS.find(
    (option) => option.value === values.feasibility?.trim(),
  )?.label;
  const list =
    missing.length === 1 ? missing[0] : `${missing.slice(0, -1).join(', ')} y ${missing.at(-1)}`;
  return `Para guardar como ${result} ${missing.length === 1 ? 'falta' : 'faltan'}: ${list}.`;
}

export function calculateSectionCompletion(fields: readonly string[], values: DraftValues): number {
  if (fields.length === 0) {
    return 0;
  }

  // Un estrato 0 histórico y la opción «0» no son un estrato 1–6: no cuentan como dato completo.
  const completedFields = fields.filter(
    (field) =>
      values[field]?.trim() &&
      !(field === 'stratum' && [STRATUM_COMMERCIAL_VALUE, '0'].includes(values[field])),
  ).length;
  return Math.round((completedFields / fields.length) * 100);
}

export function calculateDimensionCompletion(
  sectionIds: readonly SectionId[],
  sectionCompletionById: Record<string, number>,
): number {
  if (sectionIds.length === 0) {
    return 0;
  }

  return Math.round(
    sectionIds.reduce((sum, sectionId) => sum + (sectionCompletionById[sectionId] ?? 0), 0) /
      sectionIds.length,
  );
}

export function getProtectedFieldHelper(
  expediente: ExpedienteRecord,
  field: string,
): string | undefined {
  if (field === 'phonePrimary' && expediente.phonePrimaryEncrypted) {
    return 'Teléfono protegido ya registrado. Si lo editas, el valor actual se reemplazará.';
  }

  if (field === 'emailPrimary' && expediente.emailPrimaryEncrypted) {
    return 'Correo protegido ya registrado. Si lo editas, el valor actual se reemplazará.';
  }

  if (field === 'altContactPhone' && expediente.altContactPhoneEncrypted) {
    return 'Teléfono protegido ya registrado. Si lo editas, el valor actual se reemplazará.';
  }

  return undefined;
}

export const DEFAULT_PRODUCTS = [
  { id: 'default-tvbox', name: 'TvBox', category: 'ENTERTAINMENT' },
  { id: 'default-decoder', name: 'Decodificador adicional', category: 'ENTERTAINMENT' },
  { id: 'default-camaras', name: 'Cámaras de seguridad', category: 'SECURITY' },
  { id: 'default-dvr', name: 'DVR / NVR', category: 'SECURITY' },
  { id: 'default-alarma', name: 'Alarma residencial', category: 'SECURITY' },
  { id: 'default-router', name: 'Router WiFi mesh', category: 'CONNECTIVITY' },
  { id: 'default-extensor', name: 'Extensor de cobertura', category: 'CONNECTIVITY' },
  { id: 'default-ip', name: 'IP estática', category: 'CONNECTIVITY' },
  { id: 'default-soporte', name: 'Soporte prioritario', category: 'BUSINESS' },
  { id: 'default-linea', name: 'Línea telefónica adicional', category: 'BUSINESS' },
] as const;
