import type { ExpedienteRecord } from '@/lib/api-client';
import {
  getTechnicalFeasibilityMissingFields,
  applyIdentificationDerivedDefaults,
  buildDraftValues,
  FIELD_LABELS,
  FIELD_PLACEHOLDERS,
  canonicalizeExpedientePersonType,
  getStratumPayloadValue,
  isExpedienteStratumRequired,
  STRATUM_COMMERCIAL_VALUE,
} from './constants';

describe('sections constants', () => {
  it('canonicaliza aliases legacy de personType a valores PERSONA_*', () => {
    expect(canonicalizeExpedientePersonType('NATURAL')).toBe('PERSONA_NATURAL');
    expect(canonicalizeExpedientePersonType('JURIDICA')).toBe('PERSONA_JURIDICA');
    expect(canonicalizeExpedientePersonType('persona juridica')).toBe('PERSONA_JURIDICA');
    expect(canonicalizeExpedientePersonType('')).toBe('');
  });

  it('normaliza personType al construir draft values del expediente', () => {
    const draft = buildDraftValues({ personType: 'NATURAL' } as ExpedienteRecord);

    expect(draft.personType).toBe('PERSONA_NATURAL');
  });

  it('mantiene vacío el plan cuando el expediente no tiene plan persistido', () => {
    const draft = buildDraftValues({
      interestedPlanId: null,
      acquisitionChannel: 'OTRO',
    } as ExpedienteRecord);

    expect(draft.interestedPlanId).toBe('');
  });

  it('deriva nombres y apellidos desde fullName cuando identificación está vacía', () => {
    const draft = buildDraftValues({
      fullName: 'Ana Maria Perez',
      personType: '',
    } as ExpedienteRecord);

    expect(draft.firstName).toBe('Ana Maria');
    expect(draft.lastName).toBe('Perez');
  });

  it('separa dos palabras como un nombre y un apellido', () => {
    const draft = buildDraftValues({
      fullName: 'Ana Perez',
      personType: 'PERSONA_NATURAL',
    } as ExpedienteRecord);

    expect(draft.firstName).toBe('Ana');
    expect(draft.lastName).toBe('Perez');
  });

  it('para tres palabras puede resolver un nombre y dos apellidos', () => {
    const draft = buildDraftValues({
      fullName: 'Juan Perez Gomez',
      personType: 'PERSONA_NATURAL',
    } as ExpedienteRecord);

    expect(draft.firstName).toBe('Juan');
    expect(draft.lastName).toBe('Perez Gomez');
  });

  it('separa cuatro palabras como dos nombres y dos apellidos', () => {
    const draft = buildDraftValues({
      fullName: 'Juan David Perez Gomez',
      personType: 'PERSONA_NATURAL',
    } as ExpedienteRecord);

    expect(draft.firstName).toBe('Juan David');
    expect(draft.lastName).toBe('Perez Gomez');
  });

  it('deriva razón social desde fullName para persona jurídica sin companyName persistido', () => {
    const draft = buildDraftValues({
      fullName: 'Empresa Demo SAS',
      personType: 'PERSONA_JURIDICA',
    } as ExpedienteRecord);

    expect(draft.companyName).toBe('Empresa Demo SAS');
  });

  it('no sobreescribe valores de identificación ya persistidos', () => {
    const draft = buildDraftValues({
      fullName: 'Empresa Demo SAS',
      personType: 'PERSONA_JURIDICA',
      companyName: 'Comercial Demo SAS',
    } as ExpedienteRecord);

    expect(draft.companyName).toBe('Comercial Demo SAS');
  });

  it('reutiliza la derivación cuando el usuario cambia el tipo de persona en el draft', () => {
    const naturalDraft = applyIdentificationDerivedDefaults({
      fullName: 'Carlos Andres Diaz',
      personType: 'PERSONA_NATURAL',
      firstName: '',
      lastName: '',
      companyName: '',
    });
    const legalDraft = applyIdentificationDerivedDefaults({
      fullName: 'Empresa Demo SAS',
      personType: 'PERSONA_JURIDICA',
      firstName: '',
      lastName: '',
      companyName: '',
    });

    expect(naturalDraft.firstName).toBe('Carlos Andres');
    expect(naturalDraft.lastName).toBe('Diaz');
    expect(legalDraft.companyName).toBe('Empresa Demo SAS');
  });

  it('el estrato es requerido solo con uso residencial', () => {
    expect(isExpedienteStratumRequired('PERSONA_JURIDICA', 'RESIDENTIAL')).toBe(false);
    expect(isExpedienteStratumRequired('JURIDICA', null)).toBe(false);
    expect(isExpedienteStratumRequired('PERSONA_NATURAL', '')).toBe(true);
    expect(isExpedienteStratumRequired('NATURAL', 'PYME')).toBe(false);
    expect(isExpedienteStratumRequired('Persona natural', 'SOHO')).toBe(false);
  });

  it('un estrato 0 histórico se lee como 0', () => {
    expect(buildDraftValues({ stratum: 0 } as ExpedienteRecord).stratum).toBe('0');
  });

  it('la identidad se lee como VERIFIED o NOT_VERIFIED exactos', () => {
    const read = (identityVerified: string | null) =>
      buildDraftValues({ identityVerified } as ExpedienteRecord).identityVerified;
    expect(read(null)).toBe('');
    expect(read('verified')).toBe('VERIFIED');
    expect(read('PENDING')).toBe('NOT_VERIFIED');
  });

  it('al guardar, el uso no residencial envía null para Comercial y el residencial omite el vacío, el 0 y Comercial', () => {
    expect(getStratumPayloadValue('', 'PERSONA_JURIDICA')).toBeNull();
    expect(getStratumPayloadValue('0', 'PERSONA_JURIDICA')).toBeNull();
    expect(getStratumPayloadValue(STRATUM_COMMERCIAL_VALUE, 'PERSONA_JURIDICA')).toBeNull();
    expect(getStratumPayloadValue('4', 'PERSONA_JURIDICA')).toBe('4');
    expect(getStratumPayloadValue('', 'PERSONA_NATURAL', 'PYME')).toBeNull();
    expect(getStratumPayloadValue('2', 'PERSONA_NATURAL', 'PYME')).toBe('2');
    expect(getStratumPayloadValue('', 'PERSONA_NATURAL')).toBeUndefined();
    expect(getStratumPayloadValue('', 'PERSONA_NATURAL', 'RESIDENTIAL')).toBeUndefined();
    expect(getStratumPayloadValue('0', 'PERSONA_NATURAL')).toBeUndefined();
    expect(getStratumPayloadValue(STRATUM_COMMERCIAL_VALUE, 'PERSONA_NATURAL')).toBeUndefined();
    expect(getStratumPayloadValue('2', 'PERSONA_NATURAL')).toBe('2');
  });

  it('usa copy claro para cobertura y justificación técnica', () => {
    expect(FIELD_LABELS.coverageResult).toBe('Resultado de cobertura');
    expect(FIELD_LABELS.technicalObservations).toBe('Justificación técnica');
    expect(FIELD_PLACEHOLDERS.coverageResult).toBe(
      'Describe brevemente la cobertura disponible, si aplica.',
    );
    expect(FIELD_PLACEHOLDERS.technicalObservations).toBe(
      'Explica brevemente la razón de la decisión técnica.',
    );
  });
});

describe('viabilidad técnica: campos faltantes', () => {
  it('Viable pide opciones, principal, certeza y fuente', () => {
    expect(getTechnicalFeasibilityMissingFields({ feasibility: 'VIABLE' })).toEqual([
      'candidateTechnologies',
      'availableTechnology',
      'technicalConfidence',
      'evaluationSource',
    ]);
  });

  it('Validación técnica requerida nombra solo lo que falta', () => {
    const values = {
      feasibility: 'VALIDATION_REQUIRED',
      candidateTechnologies: 'FIBER',
      technicalConfidence: 'HIGH',
      evaluationSource: 'DESK',
    };
    expect(getTechnicalFeasibilityMissingFields(values)).toEqual(['technicalObservations']);
  });

  it('sin faltantes o sin resultado devuelve vacío', () => {
    const complete = {
      feasibility: 'NOT_VIABLE',
      evaluationSource: 'DESK',
      technicalObservations: ' Sin red ',
    };
    expect(getTechnicalFeasibilityMissingFields(complete)).toEqual([]);
    expect(getTechnicalFeasibilityMissingFields({})).toEqual([]);
  });
});
