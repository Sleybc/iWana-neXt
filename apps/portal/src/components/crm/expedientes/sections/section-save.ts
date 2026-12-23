import {
  STRATUM_COMMERCIAL_CONFLICT_MESSAGE,
  STRATUM_COMMERCIAL_VALUE,
  canonicalizeExpedientePersonType,
  getCandidateTechnologiesFromDraft,
  getIdentificationRelevantFields,
  getSectionEditableFields,
  getSectionPayloadFields,
  getStratumPayloadValue,
  getTechnicalFeasibilityMissingFields,
  isExpedienteStratumRequired,
} from './constants';
import type { DraftValues, SectionId } from './types';

/** Reglas de una sección de «Gestión»: qué falta para guardarla y qué se envía. */

export interface SaveContext {
  /** Tipo de persona y de cliente ya guardados: con ellos evalúa la API, no con el borrador. */
  savedPersonType: string | null;
  savedCustomerSegment: string | null;
  canReadContact: boolean;
  canReadAddress: boolean;
  /** El documento llega enmascarado: nunca se reenvía. */
  documentRestricted: boolean;
}

/** Errores por campo del borrador, en el orden del formulario (el primero recibe el foco). */
export type FieldErrors = Record<string, string>;

export const CANNOT_BE_EMPTIED_MESSAGE = 'Este dato no se puede dejar vacío. Corrígelo o cancela.';
export const COORDINATES_MESSAGE =
  'La latitud debe estar entre -90 y 90 y la longitud entre -180 y 180.';

/** La API ignora un vacío en estos campos: borrarlos no hace nada. */
const EMPTY_IS_IGNORED: Partial<Record<SectionId, readonly string[]>> = {
  identification: [
    'firstName',
    'lastName',
    'companyName',
    'primaryContactName',
    'primaryContactRole',
    'documentType',
    'documentNumber',
  ],
  contact: ['phonePrimary', 'emailPrimary'],
  location: ['address', 'neighborhood', 'municipality'],
};

/** Campos que un rol sin lectura de ese grupo no recibe (claves `.read` de la API). */
export const CONTACT_FIELDS = [
  'primaryContactName',
  'phonePrimary',
  'emailPrimary',
  'altContactName',
  'altContactPhone',
] as const;
export const ADDRESS_FIELDS = [
  'address',
  'neighborhood',
  'municipality',
  'department',
  'postalCode',
  'latitude',
  'longitude',
] as const;

/** Lo que el usuario no ve no se valida ni se envía: la API lo descarta o borraría lo guardado. */
export function isFieldRestricted(field: string, context: SaveContext): boolean {
  return (
    (!context.canReadContact && (CONTACT_FIELDS as readonly string[]).includes(field)) ||
    (!context.canReadAddress && (ADDRESS_FIELDS as readonly string[]).includes(field)) ||
    (context.documentRestricted && field === 'documentNumber')
  );
}

const PHONE_PATTERN = /^\d{10}$/;
const EMAIL_PATTERN = /^\S+@\S+\.\S+$/;

/** `null` si falta una de las dos o está fuera de rango. */
export function parseCoordinates(
  latitude: string | number | null | undefined,
  longitude: string | number | null | undefined,
): [number, number] | null {
  const values = [latitude, longitude].map((value) => String(value ?? '').trim());
  const [lat, lng] = values.map(Number) as [number, number];
  if (values.some((value) => !value) || !(Math.abs(lat) <= 90) || !(Math.abs(lng) <= 180)) {
    return null;
  }
  return [lat, lng];
}

export function isSectionDirty(section: SectionId, draft: DraftValues, base: DraftValues): boolean {
  return getSectionEditableFields(section).some(
    (field) => (draft[field] ?? '') !== (base[field] ?? ''),
  );
}

export function validateSection(
  section: SectionId,
  draft: DraftValues,
  base: DraftValues,
  context: SaveContext,
  /** Lo guardado al abrir: la base lleva además los nombres derivados del nombre completo. */
  stored: DraftValues = base,
): FieldErrors {
  const errors: FieldErrors = {};
  const text = (field: string) => draft[field]?.trim() ?? '';
  const changed = (field: string) => text(field) !== (base[field]?.trim() ?? '');

  if (section === 'identification') {
    const juridica = canonicalizeExpedientePersonType(draft.personType) === 'PERSONA_JURIDICA';
    if (juridica) {
      if (!text('companyName')) errors.companyName = 'Escribe la razón social.';
    } else if (!text('firstName') && !text('lastName')) {
      errors.firstName = 'Escribe los nombres o los apellidos.';
    }
  }

  // El orden de estas listas es el de los campos en pantalla. Al cambiar el tipo de persona, lo
  // del otro tipo queda oculto y no se valida.
  const visible =
    section === 'identification' ? getIdentificationRelevantFields(draft.personType) : null;
  for (const field of EMPTY_IS_IGNORED[section] ?? []) {
    if (isFieldRestricted(field, context) || (visible && !visible.includes(field))) continue;
    if (!errors[field] && !text(field) && changed(field) && stored[field]?.trim()) {
      errors[field] = CANNOT_BE_EMPTIED_MESSAGE;
    }
  }

  if (section === 'identification' && !text('personType')) {
    errors.personType = 'Selecciona una opción.';
  }

  if (section === 'contact') {
    for (const [field, pattern, message] of [
      ['phonePrimary', PHONE_PATTERN, 'Escribe los 10 dígitos.'],
      ['emailPrimary', EMAIL_PATTERN, 'Escribe un correo válido.'],
      ['altContactPhone', PHONE_PATTERN, 'Escribe los 10 dígitos.'],
    ] as const) {
      if (text(field) && changed(field) && !pattern.test(text(field))) errors[field] = message;
    }
  }

  if (section === 'location') {
    if (
      draft.stratum === STRATUM_COMMERCIAL_VALUE &&
      isExpedienteStratumRequired(context.savedPersonType, context.savedCustomerSegment)
    ) {
      errors.stratum = STRATUM_COMMERCIAL_CONFLICT_MESSAGE;
    }
    const written = text('latitude') || text('longitude');
    if (
      written &&
      (changed('latitude') || changed('longitude')) &&
      !parseCoordinates(draft.latitude, draft.longitude)
    ) {
      errors.coordinates = COORDINATES_MESSAGE;
    }
  }

  if (section === 'technical_feasibility') {
    // Un valor antiguo puede recomendar una opción que no está marcada.
    const recommended = text('availableTechnology');
    if (recommended && !getCandidateTechnologiesFromDraft(draft).includes(recommended)) {
      errors.availableTechnology = 'Elige una de las opciones marcadas.';
    }
    for (const field of getTechnicalFeasibilityMissingFields(draft)) {
      errors[field] =
        field === 'candidateTechnologies'
          ? 'Marca al menos una opción.'
          : field === 'technicalObservations'
            ? 'Escribe la justificación.'
            : 'Selecciona una opción.';
    }
  }

  return errors;
}

function parseIds(value: string): unknown[] {
  try {
    const parsed: unknown = JSON.parse(value || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/**
 * Solo lo que cambió respecto a la base de esta edición (para no pisar lo que otra persona guardó),
 * lo que la base añade a lo guardado (nombres derivados, valores por defecto) y lo que va junto.
 */
export function buildSectionPayload(
  section: SectionId,
  draft: DraftValues,
  base: DraftValues,
  context: SaveContext,
  stored: DraftValues = base,
): Record<string, unknown> {
  const text = (field: string) => draft[field]?.trim() ?? '';
  const trimmed = (values: DraftValues, field: string) => values[field]?.trim() ?? '';
  const changed = (field: string) =>
    text(field) !== trimmed(base, field) || trimmed(base, field) !== trimmed(stored, field);
  const send = (field: string) => !isFieldRestricted(field, context) && changed(field);
  const payload: Record<string, unknown> = {};

  if (section === 'technical_feasibility') {
    for (const field of getSectionEditableFields(section).filter(send)) {
      payload[field] =
        field === 'candidateTechnologies'
          ? getCandidateTechnologiesFromDraft(draft)
          : text(field) || null;
    }
    return payload;
  }

  for (const field of getSectionPayloadFields(section, draft.personType)) {
    // La API exige el tipo de persona en cada guardado de identificación.
    if (field !== 'personType' && !send(field)) continue;
    const value = text(field);
    if (field === 'additionalProductIds' || field === 'additionalServiceIds') {
      payload[field] = parseIds(value);
    } else if (field === 'stratum') {
      const stratum = getStratumPayloadValue(
        value,
        context.savedPersonType,
        context.savedCustomerSegment,
      );
      if (stratum !== undefined) payload[field] = stratum;
    } else if (
      // La API acepta borrar estos: un vacío viaja como nulo.
      ['altContactName', 'altContactPhone', 'postalCode', 'interestedPlanId'].includes(field) ||
      field === 'customerSegment'
    ) {
      payload[field] = value || null;
    } else if (value) {
      payload[field] = value;
    }
  }

  if (section === 'identification') {
    // Solo si se cambió: un valor antiguo no se reescribe.
    if (text('identityVerified') && draft.identityVerified !== base.identityVerified) {
      payload.identityVerified = text('identityVerified');
    }
  }

  // La API recalcula la fuente con los dos: uno solo pisaría al otro.
  if (
    section === 'commercial_interest' &&
    (changed('acquisitionChannel') || changed('sourceDetail'))
  ) {
    if (text('acquisitionChannel')) payload.acquisitionChannel = text('acquisitionChannel');
    payload.sourceDetail = text('sourceDetail') || null;
  }

  if (section === 'location') {
    // Las coordenadas van siempre en pareja.
    if (send('latitude') || send('longitude')) {
      payload.latitude = text('latitude') || null;
      payload.longitude = text('longitude') || null;
    }
    // El departamento acompaña al municipio.
    if (payload.municipality && text('department')) payload.department = text('department');
  }

  return payload;
}
